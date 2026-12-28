package transcript

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
	"time"
)

const (
	TTLCalibrationMaxAgeMs   int64 = 14 * 24 * 3600 * 1000
	TTLWarmSampleMinSec            = 180
	TTLSampleMaxSec                = 14400
	TTL1hSec                       = 3600
	TTLImplicitMaxCapSec           = 3600
	empiricalTTLTriggerRatio       = 1.1
)

type TTLSample struct {
	GapSec int
	AtMs   int64
	Conv   string
}

type TTLCalibrationHistory struct {
	Warm        []TTLSample
	Cold        []TTLSample
	Seen1hWrite bool
	UpdatedTs   int64
}

type TTLObservation struct {
	ProfileID    string
	ColdFloorSec int
	Warm         *TTLSample
	Cold         *TTLSample
	Seen1hWrite  bool
}

func isExtended1hProfile(profile ModelProfile) bool {
	return strings.HasPrefix(strings.ToLower(profile.ID), "claude") ||
		profile.CacheWrite1hMultiplier > profile.CacheWriteMultiplier
}

func roundTo60(sec int) int {
	return max(60, int(math.Round(float64(sec)/60.0))*60)
}

func ceilTo60(sec int) int {
	return max(60, int(math.Ceil(float64(sec)/60.0))*60)
}

func floorTo60(sec int) int {
	return max(60, int(math.Floor(float64(sec)/60.0))*60)
}

func filterFreshSamples(in []TTLSample, minSec int, nowMs int64) []TTLSample {
	out := make([]TTLSample, 0, len(in))
	for _, s := range in {
		if s.GapSec < minSec || s.GapSec > TTLSampleMaxSec {
			continue
		}
		if s.AtMs > 0 && nowMs-s.AtMs > TTLCalibrationMaxAgeMs {
			continue
		}
		out = append(out, s)
	}
	return out
}

func warmLowerBound(samples []TTLSample) (int, bool) {
	n := len(samples)
	if n == 0 {
		return 0, false
	}
	gaps := make([]int, n)
	for i, s := range samples {
		gaps[i] = s.GapSec
	}
	sort.Ints(gaps)
	if n == 1 {
		return gaps[0], true
	}
	if gaps[n-2]*10 >= gaps[n-1]*9 || n <= 4 {
		return gaps[n-1], true
	}
	return gaps[min(n-1, int(0.9*float64(n-1)))], true
}

func coldUpperBound(samples []TTLSample) (int, bool) {
	n := len(samples)
	if n == 0 {
		return 0, false
	}
	gaps := make([]int, n)
	for i, s := range samples {
		gaps[i] = s.GapSec
	}
	sort.Ints(gaps)
	if n >= 5 {
		return gaps[int(0.2*float64(n-1))], true
	}
	return gaps[0], true
}

// EstimateCalibratedTTL resolves the effective prompt-cache TTL in seconds and
// its source ("explicit", "empirical", or "profile").
func EstimateCalibratedTTL(profile ModelProfile, explicitTTLSec int, hist *TTLCalibrationHistory, nowMs int64) (int, string) {
	profileTTL := profile.TTLSec
	if profileTTL <= 0 {
		profileTTL = DefaultCacheTTLSec
	}
	if explicitTTLSec > 0 {
		return explicitTTLSec, "explicit"
	}
	if hist == nil {
		return profileTTL, "profile"
	}
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}
	if hist.UpdatedTs > 0 && nowMs-hist.UpdatedTs > TTLCalibrationMaxAgeMs {
		return profileTTL, "profile"
	}

	warm := filterFreshSamples(hist.Warm, TTLWarmSampleMinSec, nowMs)
	cold := filterFreshSamples(hist.Cold, profileTTL, nowMs)
	ext1h := isExtended1hProfile(profile)

	if hist.Seen1hWrite && ext1h {
		est := TTL1hSec
		for _, w := range warm {
			if w.GapSec > TTL1hSec {
				est = max(est, ceilTo60(w.GapSec))
			}
		}
		return max(profileTTL, est), "empirical"
	}

	low, ok := warmLowerBound(warm)
	if !ok || float64(low) <= float64(profileTTL)*empiricalTTLTriggerRatio {
		return profileTTL, "profile"
	}

	// Align cold samples to the warm ring's time range so older pre-ring
	// replica misses do not suppress fresh warm hits.
	var minWarmAtMs int64
	for _, w := range warm {
		if w.AtMs > 0 && (minWarmAtMs == 0 || w.AtMs < minWarmAtMs) {
			minWarmAtMs = w.AtMs
		}
	}
	alignedCold := make([]TTLSample, 0, len(cold))
	for _, c := range cold {
		if c.AtMs <= 0 || minWarmAtMs <= 0 || c.AtMs >= minWarmAtMs {
			alignedCold = append(alignedCold, c)
		}
	}

	if high, hasHigh := coldUpperBound(alignedCold); hasHigh {
		if low < high {
			floorL := max(profileTTL, roundTo60(low))
			est := roundTo60(low + int(math.Round(0.35*float64(high-low))))
			est = max(floorL, min(max(floorL, high-60), est))
			if !ext1h {
				est = min(TTLImplicitMaxCapSec, est)
			}
			return est, "empirical"
		}
		upper := min(high-60, ceilTo60(low))
		if !ext1h {
			upper = min(upper, TTLImplicitMaxCapSec)
		}
		if upper > profileTTL {
			return max(profileTTL, floorTo60(upper)), "empirical"
		}
		return profileTTL, "profile"
	}

	est := ceilTo60(low)
	if ext1h && low <= TTL1hSec {
		est = TTL1hSec
	} else if !ext1h {
		est = min(TTLImplicitMaxCapSec, est)
	}
	return max(profileTTL, est), "empirical"
}

// ExtractLatestTTLObservation inspects the latest consecutive primary planner
// steps in an already-loaded tail and returns at most one qualifying warm/cold
// or 1h-write observation.
func ExtractLatestTTLObservation(steps []json.RawMessage, convID string) (TTLObservation, bool) {
	type plannerStep struct {
		model string
		usage StepUsage
		at    time.Time
	}

	var cur, prev *plannerStep
	for i := len(steps) - 1; i >= 0; i-- {
		var m map[string]any
		if json.Unmarshal(steps[i], &m) != nil || m == nil || IsContextWorker(m) {
			continue
		}
		tUpper := normalizeStepType(strField(m, "type"))
		rLower := strings.ToLower(strField(m, "role"))
		if isAssistantStep(tUpper, rLower) {
			model := firstNonEmptyStr(strField(m, "model"), strField(m, "model_name"), strField(mapField(m, "message"), "model"))
			u := extractStepUsageMap(m, model)
			if u.ContextTokens == 0 && u.OutputTokens == 0 {
				continue
			}
			var at time.Time
			if ts := extractStepCreatedAt(m); ts != "" {
				at, _ = time.Parse(time.RFC3339Nano, ts)
			}
			st := &plannerStep{model: model, usage: u, at: at}
			if cur == nil {
				cur = st
				continue
			}
			prev = st
			break
		}
		if cur != nil {
			if detectExplicitCompactionStep(m) {
				break
			}
			if tUpper == "USER_INPUT" || rLower == "user" {
				if IsSlashCompactText(extractTrailingStepText(m)) {
					break
				}
			}
		}
	}

	if cur == nil || strings.TrimSpace(cur.model) == "" {
		return TTLObservation{}, false
	}
	curProf := ResolveModelProfile(cur.model)
	seen1h := cur.usage.CacheCreation1hTokens > 0
	obs := TTLObservation{
		ProfileID:    curProf.ID,
		ColdFloorSec: curProf.TTLSec,
		Seen1hWrite:  seen1h,
	}

	if prev != nil && strings.EqualFold(strings.TrimSpace(prev.model), strings.TrimSpace(cur.model)) &&
		!cur.at.IsZero() && !prev.at.IsZero() && cur.at.After(prev.at) &&
		prev.usage.ContextTokens >= curProf.MinCacheableTokens &&
		cur.usage.CacheReadReported {
		gapSec := int(math.Round(cur.at.Sub(prev.at).Seconds()))
		if gapSec <= TTLSampleMaxSec {
			s := &TTLSample{GapSec: gapSec, AtMs: cur.at.UnixMilli(), Conv: strings.TrimSpace(convID)}
			if cur.usage.CacheReadTokens > 0 && gapSec >= TTLWarmSampleMinSec {
				obs.Warm = s
			} else if cur.usage.CacheReadTokens == 0 && gapSec >= curProf.TTLSec &&
				cur.usage.ContextTokens*10 >= prev.usage.ContextTokens*7 {
				obs.Cold = s
			}
		}
	}

	if obs.Warm == nil && obs.Cold == nil && !obs.Seen1hWrite {
		return TTLObservation{}, false
	}
	return obs, true
}
