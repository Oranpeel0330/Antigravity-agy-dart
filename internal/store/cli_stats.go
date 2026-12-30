package store

import (
	"database/sql"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"agy-dart/internal/identity"
)

const (
	DefaultCLIStatsDays = 14
	MaxCLIStatsDays     = 365
)

type CLIStatsOptions struct {
	SessionID identity.SessionID
	Scope     string
	SinceTs   int64
	Days      int
	NowMs     int64
}

type CLIRuleStats struct {
	Rule              string  `json:"rule"`
	Calls             int64   `json:"calls"`
	RawBytes          int64   `json:"rawBytes"`
	OutputBytes       int64   `json:"outputBytes"`
	NetSavedBytes     int64   `json:"netSavedBytes"`
	SavingsPercent    float64 `json:"savingsPercent"`
	EstTokensSaved    int64   `json:"estTokensSaved"`
	IndexedSources    int64   `json:"indexedSources"`
	RecalledSources   int64   `json:"recalledSources"`
	RecallRatePercent float64 `json:"recallRatePercent"`
	RecallCalls       int64   `json:"recallCalls"`
	RecallOutputBytes int64   `json:"recallOutputBytes"`
}

type CLIDayStats struct {
	Day            string  `json:"day"`
	Calls          int64   `json:"calls"`
	RawBytes       int64   `json:"rawBytes"`
	OutputBytes    int64   `json:"outputBytes"`
	NetSavedBytes  int64   `json:"netSavedBytes"`
	SavingsPercent float64 `json:"savingsPercent"`
	EstTokensSaved int64   `json:"estTokensSaved"`
}

type CLIStatsReport struct {
	Scope                string         `json:"scope"`
	SessionID            string         `json:"sessionId"`
	Days                 int            `json:"days"`
	Calls                int64          `json:"calls"`
	RawBytes             int64          `json:"rawBytes"`
	OutputBytes          int64          `json:"outputBytes"`
	NetSavedBytes        int64          `json:"netSavedBytes"`
	SavingsPercent       float64        `json:"savingsPercent"`
	EstTokensSaved       int64          `json:"estTokensSaved"`
	TokenEstimate        string         `json:"tokenEstimate"`
	LegacyCalls          int64          `json:"legacyCalls"`
	IncompleteCalls      int64          `json:"incompleteCalls"`
	IndexedSources       int64          `json:"indexedSources"`
	RecalledSources      int64          `json:"recalledSources"`
	RecallRatePercent    float64        `json:"recallRatePercent"`
	RecallCalls          int64          `json:"recallCalls"`
	RecallOutputBytes    int64          `json:"recallOutputBytes"`
	SharedDedupSources   int64          `json:"sharedDedupSources"`
	LegacyIndexedSources int64          `json:"legacyIndexedSources"`
	ByRule               []CLIRuleStats `json:"byRule"`
	ByDay                []CLIDayStats  `json:"byDay"`
}

func normalizeCLIStatsDays(days int) int {
	if days <= 0 {
		return DefaultCLIStatsDays
	}
	if days > MaxCLIStatsDays {
		return MaxCLIStatsDays
	}
	return days
}

func normalizeCLIStatsScope(rawScope string, sess identity.SessionID) (string, string, error) {
	s := strings.ToLower(strings.TrimSpace(rawScope))
	rawSess := strings.TrimSpace(string(sess))
	sessLow := strings.ToLower(rawSess)

	switch s {
	case "all", "lifetime":
		return "all", "all", nil
	case "app", "session":
		return "app", "app", nil
	case "conversation":
		if rawSess == "" || sessLow == "all" || sessLow == "lifetime" || sessLow == "app" || sessLow == "session" {
			return "conversation", "default", nil
		}
		return "conversation", rawSess, nil
	case "":
		switch sessLow {
		case "", "all", "lifetime":
			return "all", "all", nil
		case "app", "session":
			return "app", "app", nil
		default:
			return "conversation", rawSess, nil
		}
	default:
		return "", "", fmt.Errorf("invalid cli stats scope %q (want all|app|conversation)", rawScope)
	}
}

func EmptyCLIStatsReport(opts CLIStatsOptions) CLIStatsReport {
	scope, sid, err := normalizeCLIStatsScope(opts.Scope, opts.SessionID)
	if err != nil {
		scope, sid = "all", "all"
	}
	return CLIStatsReport{
		Scope:         scope,
		SessionID:     sid,
		Days:          normalizeCLIStatsDays(opts.Days),
		TokenEstimate: tokenEstimateLabel,
		ByRule:        make([]CLIRuleStats, 0),
		ByDay:         make([]CLIDayStats, 0),
	}
}

func computeSignedSavingsPct(raw, output, net int64) float64 {
	if raw <= 0 {
		return 0
	}
	pct := math.Round((1000.0*float64(net))/float64(raw)) / 10.0
	if output > 0 && pct > 99.9 {
		pct = 99.9
	}
	return pct
}

func computeRecallRatePct(recalled, indexed int64) float64 {
	if indexed <= 0 || recalled <= 0 {
		return 0
	}
	if recalled >= indexed {
		return 100.0
	}
	return math.Round((1000.0*float64(recalled))/float64(indexed)) / 10.0
}

func eventBefore(aTs time.Time, aSeq int64, bTs time.Time, bSeq int64) bool {
	if !aTs.Equal(bTs) {
		return aTs.Before(bTs)
	}
	return aSeq < bSeq
}

type cliSourceKey struct {
	sessionID string
	worktree  string
	sourceID  string
}

type trackedCLISource struct {
	firstRule         string
	shared            bool
	earliestTs        time.Time
	earliestSeq       int64
	recalled          bool
	recallCalls       int64
	recallOutputBytes int64
}

func inspectEventsCLIColumns(q Q) (hasTable, hasOutputBytes, hasSourceID bool, err error) {
	rows, err := q.qe.Query("PRAGMA table_info(events)")
	if err != nil {
		return false, false, false, err
	}
	defer rows.Close()

	for rows.Next() {
		var cid, notnull, pk int
		var name, colType string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notnull, &dflt, &pk); err != nil {
			return false, false, false, err
		}
		hasTable = true
		switch name {
		case "output_bytes":
			hasOutputBytes = true
		case "source_id":
			hasSourceID = true
		}
	}
	return hasTable, hasOutputBytes, hasSourceID, rows.Err()
}

func signedTokensFromBytes(netBytes int64) int64 {
	return int64(math.Round(float64(netBytes) / 4.0))
}

// CLIStats computes a signed net-savings ledger from existing events(kind='cli_filter') rows
// and correlates unique indexed CLI sources with subsequent explicit ctx_search recalls.
// Negative net savings (bloat) are preserved as negative values; legacy rows lacking output_bytes
// and incomplete captures (bytes > 0 && sandbox_bytes == 0) are isolated into separate counters.
func (q Q) CLIStats(opts CLIStatsOptions) (CLIStatsReport, error) {
	scope, sid, err := normalizeCLIStatsScope(opts.Scope, opts.SessionID)
	if err != nil {
		return CLIStatsReport{}, err
	}
	days := normalizeCLIStatsDays(opts.Days)
	rep := CLIStatsReport{
		Scope:         scope,
		SessionID:     sid,
		Days:          days,
		TokenEstimate: tokenEstimateLabel,
		ByRule:        make([]CLIRuleStats, 0),
		ByDay:         make([]CLIDayStats, 0),
	}
	if q.qe == nil {
		return rep, nil
	}

	nowMs := opts.NowMs
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}
	windowStartMs := nowMs - int64(days)*24*60*60*1000
	effectiveSinceMs := windowStartMs

	if scope == "app" {
		appSince := opts.SinceTs
		if appSince <= 0 {
			if storedTs, ok, metaErr := GetMeta(q, KeyAppStartTs()); metaErr == nil && ok && storedTs > 0 {
				appSince = storedTs
			}
		}
		if appSince <= 0 {
			return rep, nil
		}
		if appSince > effectiveSinceMs {
			effectiveSinceMs = appSince
		}
	}

	sinceSeq, hasSinceSeq, metaErr := GetMeta(q, KeyCLIRecallTrackingSinceSeq())
	if metaErr != nil || sinceSeq <= 0 {
		hasSinceSeq = false
	}

	// Inspect events columns so read-only audits against pre-migration DBs never
	// fail on missing tables/columns and still isolate legacy rows accurately.
	hasEventsTable, hasOutputBytes, hasSourceID, colErr := inspectEventsCLIColumns(q)
	if colErr != nil {
		return CLIStatsReport{}, colErr
	}
	if !hasEventsTable {
		return rep, nil
	}

	floorISO := sinceFloorISO(effectiveSinceMs)
	byRule := make(map[string]*CLIRuleStats)
	byDay := make(map[string]*CLIDayStats)
	trackedSources := make(map[cliSourceKey]*trackedCLISource)
	legacySources := make(map[cliSourceKey]struct{})

	outColExpr := "NULL"
	if hasOutputBytes {
		outColExpr = "output_bytes"
	}
	srcColExpr := "NULL"
	if hasSourceID {
		srcColExpr = "source_id"
	}

	// Pass 1: scan cli_filter events and close cursor before running any follow-up query
	// (the SQLite pool is single-connection).
	if err := func() error {
		var rows *sql.Rows
		var qErr error
		if scope == "conversation" {
			rows, qErr = q.qe.Query(fmt.Sprintf(`
				SELECT seq, session_id, worktree, key, bytes, sandbox_bytes, %s, %s, created_at
				FROM events
				WHERE kind = 'cli_filter' AND session_id = ? AND created_at >= ?
			`, outColExpr, srcColExpr), sid, floorISO)
		} else {
			rows, qErr = q.qe.Query(fmt.Sprintf(`
				SELECT seq, session_id, worktree, key, bytes, sandbox_bytes, %s, %s, created_at
				FROM events
				WHERE kind = 'cli_filter' AND created_at >= ?
			`, outColExpr, srcColExpr), floorISO)
		}
		if qErr != nil {
			return qErr
		}
		defer rows.Close()

		for rows.Next() {
			var seq int64
			var rowSess, rowWorktree string
			var key, sourceID sql.NullString
			var emittedBytes, sandboxBytes int64
			var outBytes sql.NullInt64
			var createdAt string
			if err := rows.Scan(&seq, &rowSess, &rowWorktree, &key, &emittedBytes, &sandboxBytes, &outBytes, &sourceID, &createdAt); err != nil {
				return err
			}
			ts, ok := parseCreatedAt(createdAt)
			if !ok || ts.UnixMilli() < effectiveSinceMs {
				continue
			}

			srcID := strings.TrimSpace(sourceID.String)
			var skey cliSourceKey
			if srcID != "" {
				skey = cliSourceKey{
					sessionID: rowSess,
					worktree:  normalizeWorktreeForMatch(rowWorktree),
					sourceID:  srcID,
				}
			}

			if !outBytes.Valid {
				if srcID != "" {
					legacySources[skey] = struct{}{}
				}
				rep.LegacyCalls++
				continue
			}
			if emittedBytes > 0 && sandboxBytes == 0 {
				if srcID != "" {
					legacySources[skey] = struct{}{}
				}
				rep.IncompleteCalls++
				continue
			}

			rule := strings.TrimSpace(key.String)
			if rule == "" {
				rule = "generic"
			}
			raw := sandboxBytes
			out := outBytes.Int64
			net := raw - out

			rep.Calls++
			rep.RawBytes += raw
			rep.OutputBytes += out
			rep.NetSavedBytes += net

			rb := byRule[rule]
			if rb == nil {
				rb = &CLIRuleStats{Rule: rule}
				byRule[rule] = rb
			}
			rb.Calls++
			rb.RawBytes += raw
			rb.OutputBytes += out
			rb.NetSavedBytes += net

			day := ts.UTC().Format("2006-01-02")
			dbBucket := byDay[day]
			if dbBucket == nil {
				dbBucket = &CLIDayStats{Day: day}
				byDay[day] = dbBucket
			}
			dbBucket.Calls++
			dbBucket.RawBytes += raw
			dbBucket.OutputBytes += out
			dbBucket.NetSavedBytes += net

			if srcID != "" {
				if !hasSinceSeq || seq < sinceSeq {
					legacySources[skey] = struct{}{}
				} else if cur := trackedSources[skey]; cur == nil {
					trackedSources[skey] = &trackedCLISource{
						firstRule:   rule,
						earliestTs:  ts,
						earliestSeq: seq,
					}
				} else {
					if cur.firstRule != rule {
						cur.shared = true
					}
					if eventBefore(ts, seq, cur.earliestTs, cur.earliestSeq) {
						cur.earliestTs = ts
						cur.earliestSeq = seq
					}
				}
			}
		}
		return rows.Err()
	}(); err != nil {
		return CLIStatsReport{}, err
	}

	// Pass 2: correlate explicit successful retrieval events strictly after each
	// trackable CLI source's earliest tracked cli_filter event.
	if hasSourceID && len(trackedSources) > 0 {
		retOutExpr := "returned_bytes"
		if hasOutputBytes {
			retOutExpr = "COALESCE(output_bytes, returned_bytes)"
		}
		if err := func() error {
			var rows *sql.Rows
			var qErr error
			if scope == "conversation" {
				rows, qErr = q.qe.Query(fmt.Sprintf(`
					SELECT seq, session_id, worktree, source_id, %s, created_at
					FROM events
					WHERE kind = 'retrieval' AND ok = 1 AND source_id IS NOT NULL AND source_id != '' AND session_id = ? AND created_at >= ?
				`, retOutExpr), sid, floorISO)
			} else {
				rows, qErr = q.qe.Query(fmt.Sprintf(`
					SELECT seq, session_id, worktree, source_id, %s, created_at
					FROM events
					WHERE kind = 'retrieval' AND ok = 1 AND source_id IS NOT NULL AND source_id != '' AND created_at >= ?
				`, retOutExpr), floorISO)
			}
			if qErr != nil {
				return qErr
			}
			defer rows.Close()

			for rows.Next() {
				var seq int64
				var rowSess, rowWorktree, srcID string
				var outBytes int64
				var createdAt string
				if err := rows.Scan(&seq, &rowSess, &rowWorktree, &srcID, &outBytes, &createdAt); err != nil {
					return err
				}
				ts, ok := parseCreatedAt(createdAt)
				if !ok || ts.UnixMilli() < effectiveSinceMs {
					continue
				}
				srcID = strings.TrimSpace(srcID)
				if srcID == "" {
					continue
				}
				skey := cliSourceKey{
					sessionID: rowSess,
					worktree:  normalizeWorktreeForMatch(rowWorktree),
					sourceID:  srcID,
				}
				tsrc := trackedSources[skey]
				if tsrc == nil {
					continue
				}
				if !eventBefore(tsrc.earliestTs, tsrc.earliestSeq, ts, seq) {
					continue
				}
				tsrc.recalled = true
				tsrc.recallCalls++
				if outBytes > 0 {
					tsrc.recallOutputBytes += outBytes
				}
			}
			return rows.Err()
		}(); err != nil {
			return CLIStatsReport{}, err
		}
	}

	for skey := range legacySources {
		if _, tracked := trackedSources[skey]; !tracked {
			rep.LegacyIndexedSources++
		}
	}
	for _, tsrc := range trackedSources {
		rep.IndexedSources++
		if tsrc.recalled {
			rep.RecalledSources++
			rep.RecallCalls += tsrc.recallCalls
			rep.RecallOutputBytes += tsrc.recallOutputBytes
		}
		if tsrc.shared {
			rep.SharedDedupSources++
			continue
		}
		if rb := byRule[tsrc.firstRule]; rb != nil {
			rb.IndexedSources++
			if tsrc.recalled {
				rb.RecalledSources++
				rb.RecallCalls += tsrc.recallCalls
				rb.RecallOutputBytes += tsrc.recallOutputBytes
			}
		}
	}

	rep.SavingsPercent = computeSignedSavingsPct(rep.RawBytes, rep.OutputBytes, rep.NetSavedBytes)
	rep.EstTokensSaved = signedTokensFromBytes(rep.NetSavedBytes)
	rep.RecallRatePercent = computeRecallRatePct(rep.RecalledSources, rep.IndexedSources)

	for _, rb := range byRule {
		rb.SavingsPercent = computeSignedSavingsPct(rb.RawBytes, rb.OutputBytes, rb.NetSavedBytes)
		rb.EstTokensSaved = signedTokensFromBytes(rb.NetSavedBytes)
		rb.RecallRatePercent = computeRecallRatePct(rb.RecalledSources, rb.IndexedSources)
		rep.ByRule = append(rep.ByRule, *rb)
	}
	sort.Slice(rep.ByRule, func(i, j int) bool {
		if rep.ByRule[i].NetSavedBytes != rep.ByRule[j].NetSavedBytes {
			return rep.ByRule[i].NetSavedBytes > rep.ByRule[j].NetSavedBytes
		}
		if rep.ByRule[i].Calls != rep.ByRule[j].Calls {
			return rep.ByRule[i].Calls > rep.ByRule[j].Calls
		}
		return rep.ByRule[i].Rule < rep.ByRule[j].Rule
	})

	for _, dbBucket := range byDay {
		dbBucket.SavingsPercent = computeSignedSavingsPct(dbBucket.RawBytes, dbBucket.OutputBytes, dbBucket.NetSavedBytes)
		dbBucket.EstTokensSaved = signedTokensFromBytes(dbBucket.NetSavedBytes)
		rep.ByDay = append(rep.ByDay, *dbBucket)
	}
	sort.Slice(rep.ByDay, func(i, j int) bool {
		return rep.ByDay[i].Day > rep.ByDay[j].Day
	})

	return rep, nil
}
