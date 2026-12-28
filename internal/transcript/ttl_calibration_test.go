package transcript

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"agy-dart/internal/pathutil"
)

func TestResolveContextPolicyNeonDeepSeekAndOverrides(t *testing.T) {
	t.Run("neon_boundaries", func(t *testing.T) {
		cases := []struct {
			ctx int
			pct int
			wm  string
		}{
			{160000, 31, "ok"},
			{186000, 36, "ok"},
			{254000, 50, "ok"},
			{332799, 65, "ok"},
			{332800, 65, "warn"},
			{409599, 80, "warn"},
			{409600, 80, "critical"},
		}
		for _, tc := range cases {
			got := ResolveContextPolicy(ContextPolicyInput{
				Model:         "gemini-4-neon-xhigh",
				ContextTokens: tc.ctx,
			})
			if got.WindowTokens != 512000 || got.WarnTokens != 332800 || got.CriticalTokens != 409600 {
				t.Fatalf("ctx=%d: unexpected profile policy %+v", tc.ctx, got)
			}
			if got.ContextPct != tc.pct || got.Watermark != tc.wm {
				t.Fatalf("ctx=%d: got pct=%d wm=%q, want pct=%d wm=%q", tc.ctx, got.ContextPct, got.Watermark, tc.pct, tc.wm)
			}
		}
	})

	t.Run("deepseek_1m_reserved_output_and_ttl", func(t *testing.T) {
		got := ResolveContextPolicy(ContextPolicyInput{
			Model:         "deepseek-chat-1m",
			ContextTokens: 500000,
		})
		if got.WindowTokens != 1000000 || got.Profile.EffectiveInputWindow != 744000 || got.Profile.TTLSec != 600 {
			t.Fatalf("unexpected deepseek 1m policy: %+v", got)
		}
		if got.WarnTokens != 483600 || got.CriticalTokens != 595200 || got.ContextPct != 50 || got.Watermark != "warn" {
			t.Fatalf("unexpected deepseek 1m thresholds/wm: %+v", got)
		}
	})

	t.Run("config_overrides_and_unknown_fallback", func(t *testing.T) {
		over := ResolveContextPolicy(ContextPolicyInput{
			Model:                "gemini-4-neon-xhigh",
			ContextTokens:        160000,
			ConfigWindowTokens:   320000,
			ConfigWarnTokens:     100000,
			ConfigCriticalTokens: 150000,
		})
		if over.WindowTokens != 320000 || over.ContextPct != 50 || over.Watermark != "critical" {
			t.Fatalf("unexpected override result: %+v", over)
		}

		fb := ResolveContextPolicy(ContextPolicyInput{
			Model:                "",
			ContextTokens:        64000,
			FallbackWindowTokens: 128000,
		})
		if fb.WindowTokens != 128000 || fb.ContextPct != 50 || fb.Watermark != "ok" {
			t.Fatalf("unexpected unknown fallback result: %+v", fb)
		}
	})
}

func TestEstimateCalibratedTTL(t *testing.T) {
	nowMs := time.Date(2026, 12, 28, 9, 0, 0, 0, time.UTC).UnixMilli()
	neon := ResolveModelProfile("gemini-4-neon-xhigh")
	claude := ResolveModelProfile("claude-sonnet-4")
	deepseek := ResolveModelProfile("deepseek-chat-1m")

	t.Run("live_neon_drift_aligns_cold_to_warm_window", func(t *testing.T) {
		hist := &TTLCalibrationHistory{
			Warm: []TTLSample{
				{GapSec: 600, AtMs: nowMs - 3*3600*1000, Conv: "c1"},
				{GapSec: 1521, AtMs: nowMs - 2*3600*1000, Conv: "c2"},
				{GapSec: 2665, AtMs: nowMs - 3600*1000, Conv: "c1"},
				{GapSec: 2700, AtMs: nowMs - 1800*1000, Conv: "c2"},
			},
			Cold: []TTLSample{
				// Older pre-warm replica misses must not poison the fresh warm ring.
				{GapSec: 579, AtMs: nowMs - 48*3600*1000, Conv: "old1"},
				{GapSec: 1318, AtMs: nowMs - 24*3600*1000, Conv: "old2"},
				{GapSec: 1475, AtMs: nowMs - 20*3600*1000, Conv: "old3"},
				// In-window cold miss.
				{GapSec: 9088, AtMs: nowMs - 1200*1000, Conv: "c3"},
			},
			UpdatedTs: nowMs - 1000*1000,
		}
		sec, src := EstimateCalibratedTTL(neon, 0, hist, nowMs)
		if sec != 3600 || src != "empirical" {
			t.Fatalf("got (%d, %q), want (3600, empirical)", sec, src)
		}
	})

	t.Run("contradictory_same_window_converges_downward", func(t *testing.T) {
		hist := &TTLCalibrationHistory{
			Warm:      []TTLSample{{GapSec: 840, AtMs: nowMs - 2000*1000, Conv: "c1"}},
			Cold:      []TTLSample{{GapSec: 540, AtMs: nowMs - 1000*1000, Conv: "c2"}},
			UpdatedTs: nowMs - 1000*1000,
		}
		sec, src := EstimateCalibratedTTL(neon, 0, hist, nowMs)
		if sec != 480 || src != "empirical" {
			t.Fatalf("got (%d, %q), want (480, empirical)", sec, src)
		}
	})

	t.Run("contradictory_below_floor_falls_back_to_profile", func(t *testing.T) {
		hist := &TTLCalibrationHistory{
			Warm:      []TTLSample{{GapSec: 360, AtMs: nowMs - 2000*1000, Conv: "c1"}},
			Cold:      []TTLSample{{GapSec: 340, AtMs: nowMs - 1000*1000, Conv: "c2"}},
			UpdatedTs: nowMs - 1000*1000,
		}
		sec, src := EstimateCalibratedTTL(neon, 0, hist, nowMs)
		if sec != 300 || src != "profile" {
			t.Fatalf("got (%d, %q), want (300, profile)", sec, src)
		}
	})

	t.Run("explicit_override_and_expiry_and_1h_tier", func(t *testing.T) {
		if sec, src := EstimateCalibratedTTL(neon, 120, nil, nowMs); sec != 120 || src != "explicit" {
			t.Fatalf("explicit short override: got (%d, %q), want (120, explicit)", sec, src)
		}
		expired := &TTLCalibrationHistory{
			Warm:      []TTLSample{{GapSec: 2400, AtMs: nowMs - TTLCalibrationMaxAgeMs - 1000, Conv: "old"}},
			UpdatedTs: nowMs - TTLCalibrationMaxAgeMs - 1000,
		}
		if sec, src := EstimateCalibratedTTL(neon, 0, expired, nowMs); sec != 300 || src != "profile" {
			t.Fatalf("expired history: got (%d, %q), want (300, profile)", sec, src)
		}
		h1 := &TTLCalibrationHistory{Seen1hWrite: true, UpdatedTs: nowMs - 1000}
		if sec, src := EstimateCalibratedTTL(claude, 0, h1, nowMs); sec != 3600 || src != "empirical" {
			t.Fatalf("claude 1h write: got (%d, %q), want (3600, empirical)", sec, src)
		}
		if sec, src := EstimateCalibratedTTL(neon, 0, h1, nowMs); sec != 300 || src != "profile" {
			t.Fatalf("non-1h profile with seen1hWrite should stay profile: got (%d, %q)", sec, src)
		}
		if sec, src := EstimateCalibratedTTL(deepseek, 0, nil, nowMs); sec != 600 || src != "profile" {
			t.Fatalf("deepseek default: got (%d, %q), want (600, profile)", sec, src)
		}
	})
}

func TestReadTailPrimaryFieldsAndExtractLatestTTLObservation(t *testing.T) {
	tmp := t.TempDir()
	tx := filepath.Join(tmp, "transcript.jsonl")
	base := time.Date(2026, 12, 28, 9, 0, 0, 0, time.UTC)

	writeRows := func(rows []map[string]any) []json.RawMessage {
		t.Helper()
		var out []json.RawMessage
		f, err := os.Create(tx)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		for _, r := range rows {
			b, _ := json.Marshal(r)
			_, _ = f.Write(append(b, '\n'))
			out = append(out, b)
		}
		return out
	}

	// Primary output-only planner + positive worker: Primary fields stay primary, legacy Tail fields keep worker fallback.
	writeRows([]map[string]any{
		{"type": "PLANNER_RESPONSE", "model": "gemini-4-neon-xhigh", "created_at": base.Format(time.RFC3339Nano), "output_tokens": 12},
		{"type": "PLANNER_RESPONSE", "source": "SUBAGENT", "model": "claude-sonnet-4-5", "input_tokens": 50000, "output_tokens": 20},
	})
	tail, err := ReadTail(pathutil.Abs(tx), 0)
	if err != nil {
		t.Fatalf("ReadTail: %v", err)
	}
	if tail.PrimaryModel != "gemini-4-neon-xhigh" || tail.PrimaryUsage.ContextTokens != 0 {
		t.Fatalf("primary fields contaminated by worker: model=%q ctx=%d", tail.PrimaryModel, tail.PrimaryUsage.ContextTokens)
	}
	if !tail.PrimaryPlannerAt.Equal(base) {
		t.Fatalf("PrimaryPlannerAt=%v, want %v", tail.PrimaryPlannerAt, base)
	}
	if tail.Model != "claude-sonnet-4-5" || tail.Usage.ContextTokens != 50000 {
		t.Fatalf("standalone worker tail contract regressed: model=%q ctx=%d", tail.Model, tail.Usage.ContextTokens)
	}

	// Warm observation across 500s gap.
	warmSteps := writeRows([]map[string]any{
		{"type": "PLANNER_RESPONSE", "model": "gemini-4-neon-xhigh", "created_at": base.Format(time.RFC3339Nano), "input_tokens": 12000, "cache_read_tokens": 0, "output_tokens": 20},
		{"type": "PLANNER_RESPONSE", "source": "SUBAGENT", "model": "claude-sonnet-4", "created_at": base.Add(100 * time.Second).Format(time.RFC3339Nano), "input_tokens": 90000, "cache_read_tokens": 0, "output_tokens": 20},
		{"type": "PLANNER_RESPONSE", "model": "gemini-4-neon-xhigh", "created_at": base.Add(500 * time.Second).Format(time.RFC3339Nano), "input_tokens": 2000, "cache_read_tokens": 12000, "output_tokens": 20},
	})
	obs, ok := ExtractLatestTTLObservation(warmSteps, "conv-warm")
	if !ok || obs.ProfileID != "gemini-4-512k" || obs.Warm == nil || obs.Warm.GapSec != 500 || obs.Cold != nil {
		t.Fatalf("unexpected warm observation: ok=%v obs=%+v", ok, obs)
	}

	// Intervening compaction must suppress observation.
	compactSteps := writeRows([]map[string]any{
		{"type": "PLANNER_RESPONSE", "model": "gemini-4-neon-xhigh", "created_at": base.Format(time.RFC3339Nano), "input_tokens": 50000, "cache_read_tokens": 0, "output_tokens": 20},
		{"type": "CHECKPOINT", "content": "Compacted"},
		{"type": "PLANNER_RESPONSE", "model": "gemini-4-neon-xhigh", "created_at": base.Add(600 * time.Second).Format(time.RFC3339Nano), "input_tokens": 50000, "cache_read_tokens": 0, "output_tokens": 20},
	})
	if obs, ok := ExtractLatestTTLObservation(compactSteps, "conv-compact"); ok {
		t.Fatalf("expected no observation across compaction, got %+v", obs)
	}
}
