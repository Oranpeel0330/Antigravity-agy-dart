package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"agy-dart/internal/identity"
)

type StatsBreakdown struct {
	Interceptions       int64 `json:"interceptions"`
	CLIFilters          int64 `json:"cliFilters"`
	Dedups              int64 `json:"dedups"`
	Executions          int64 `json:"executions"`
	Indexes             int64 `json:"indexes"`
	FastTools           int64 `json:"fastTools"`
	CLIFilterSavedBytes int64 `json:"cliFilterSavedBytes"`
	DedupSavedBytes     int64 `json:"dedupSavedBytes"`
	FastToolSavedBytes  int64 `json:"fastToolSavedBytes"`
}

type DBStats struct {
	SessionID          string         `json:"sessionId"`
	Calls              int64          `json:"calls"`
	TotalRawBytes      int64          `json:"totalRawBytes"`
	TotalReturnedBytes int64          `json:"totalReturnedBytes"`
	KeptOutBytes       int64          `json:"keptOutBytes"`
	SavingsPercent     float64        `json:"savingsPercent"`
	TokensKeptOut      int64          `json:"tokensKeptOut"`
	SourcesCount       int64          `json:"sourcesCount"`
	ChunksCount        int64          `json:"chunksCount"`
	Breakdown          StatsBreakdown `json:"breakdown"`
}

type FeatureROIMetric struct {
	Calls                int64   `json:"calls"`
	SavedBytes           int64   `json:"savedBytes"`
	EstTokensSaved       int64   `json:"estTokensSaved"`
	AvgSavedBytesPerCall int64   `json:"avgSavedBytesPerCall"`
	ReductionPct         float64 `json:"reductionPct"`
	Status               string  `json:"status"`
	Bypasses             int64   `json:"bypasses,omitempty"`
	BypassRate           float64 `json:"bypassRate,omitempty"`
	EvictionEfficiency   float64 `json:"evictionEfficiency,omitempty"`
	GhostRecalls         int64   `json:"ghostRecalls,omitempty"`
}

type ROIReport struct {
	SessionID string                      `json:"sessionId"`
	Features  map[string]FeatureROIMetric `json:"features"`
}

const (
	DefaultStandingTaxTokens     = 1265
	DefaultLazyStandingTaxTokens = 421
)

type NetROIReport struct {
	SessionID                       identity.SessionID `json:"sessionId"`
	TrackedSessions                 int64              `json:"trackedSessions"`
	ActiveSessions                  int64              `json:"activeSessions"`
	ZeroTriggerSessions             int64              `json:"zeroTriggerSessions"`
	ZeroTriggerPct                  float64            `json:"zeroTriggerPct"`
	BreakEvenSessions               int64              `json:"breakEvenSessions"`
	StandingTaxTokensPerSession     int64              `json:"standingTaxTokensPerSession"`
	LazyStandingTaxTokensPerSession int64              `json:"lazyStandingTaxTokensPerSession"`
	TotalStandingTaxTokens          int64              `json:"totalStandingTaxTokens"`
	HonestTokensSaved               int64              `json:"honestTokensSaved"`
	NetTokensSingleTurn             int64              `json:"netTokensSingleTurn"`
	RecommendedToolLoading          string             `json:"recommendedToolLoading"`
	Recommendation                  string             `json:"recommendation"`
}

type PurgeScope string

const (
	PurgeSession  PurgeScope = "session"
	PurgeWorktree PurgeScope = "worktree"
	PurgeAll      PurgeScope = "all"
	PurgeStale    PurgeScope = "stale"
)

type PurgeSpec struct {
	Scope         PurgeScope
	SessionID     identity.SessionID
	Worktree      string
	OlderThanDays int
	NowMs         int64
}

type PurgeResult struct {
	OK          bool       `json:"ok"`
	Purged      PurgeScope `json:"purged"`
	DeletedRows int64      `json:"deletedRows"`
}

type Maintenance struct {
	OptimizeFTS   bool
	FullOptimize  bool
	Vacuum        bool
	WALCheckpoint bool
	PruneDeleted  bool
	MaxDBBytes    int64
}

type MaintenanceResult struct {
	OK               bool          `json:"ok"`
	FTSOptimized     bool          `json:"ftsOptimized"`
	Vacuumed         bool          `json:"vacuumed"`
	CheckpointStatus string        `json:"checkpointStatus"`
	PrunedDeleted    int64         `json:"prunedDeleted,omitempty"`
	EvictedSources   int64         `json:"evictedSources,omitempty"`
	Health           StorageHealth `json:"storageHealth"`
}

type StorageHealth struct {
	DBSizeBytes      int64   `json:"dbSizeBytes"`
	WALSizeBytes     int64   `json:"walSizeBytes"`
	PageSize         int64   `json:"pageSize"`
	PageCount        int64   `json:"pageCount"`
	FreelistPages    int64   `json:"freelistPages"`
	ReclaimableBytes int64   `json:"reclaimableBytes"`
	ReclaimablePct   float64 `json:"reclaimablePct"`
	LastVacuumTs     int64   `json:"lastVacuumTs"`
}

type DoctorInfo struct {
	DBPath        string        `json:"dbPath"`
	SchemaVersion string        `json:"schemaVersion"`
	UserVersion   int           `json:"userVersion"`
	Integrity     string        `json:"integrity"`
	Health        StorageHealth `json:"health"`
}

var (
	effectiveRawBytesSQL = fmt.Sprintf(
		"CASE WHEN tool IN ('read_file', 'view_file') AND kind IN ('interception', 'dedup') THEN MIN(%d, MAX(sandbox_bytes, bytes, returned_bytes)) ELSE MAX(sandbox_bytes, bytes, returned_bytes) END",
		DefaultCutoffBytes,
	)
	effectiveSavedBytesSQL = fmt.Sprintf("MAX(0, (%s) - returned_bytes)", effectiveRawBytesSQL)
)

func (q Q) Stats(sess identity.SessionID, sinceTs int64) (DBStats, error) {
	sid := normSessionID(sess)
	isAll := sid == "all" || sid == "lifetime"
	isApp := sid == "app" && sinceTs > 0
	sinceIso := ""
	if isApp {
		sinceIso = time.UnixMilli(sinceTs).UTC().Format(time.RFC3339Nano)
	}

	var calls, rawBytes, retBytes, keptBytes int64
	var err error
	statsSelect := fmt.Sprintf(`
		SELECT COUNT(*),
		       COALESCE(SUM(%s), 0),
		       COALESCE(SUM(returned_bytes), 0),
		       COALESCE(SUM(%s), 0)
		FROM events`, effectiveRawBytesSQL, effectiveSavedBytesSQL)
	switch {
	case isAll:
		err = q.qe.QueryRow(statsSelect+` WHERE COALESCE(key, '') != 'dedup_bypass'`).Scan(&calls, &rawBytes, &retBytes, &keptBytes)
	case isApp:
		err = q.qe.QueryRow(statsSelect+` WHERE created_at >= ? AND COALESCE(key, '') != 'dedup_bypass'`, sinceIso).Scan(&calls, &rawBytes, &retBytes, &keptBytes)
	default:
		err = q.qe.QueryRow(statsSelect+` WHERE session_id = ? AND COALESCE(key, '') != 'dedup_bypass'`, sid).Scan(&calls, &rawBytes, &retBytes, &keptBytes)
	}
	if err != nil {
		return DBStats{}, err
	}

	var sourcesCount, chunksCount, unrecordedBytes int64
	switch {
	case isAll:
		_ = q.qe.QueryRow("SELECT COUNT(*), COALESCE(SUM(chunk_count), 0) FROM sources").Scan(&sourcesCount, &chunksCount)
		_ = q.qe.QueryRow(`
			SELECT COALESCE(SUM(bytes_total), 0) FROM sources s
			WHERE s.kind NOT IN ('execution', 'batch', 'tool_output', 'exec', 'memory', 'execution-snapshot')
			  AND NOT EXISTS (SELECT 1 FROM events e WHERE e.tool = 'ctx_index' AND (e.source_id = s.id OR e.sandbox_bytes = s.bytes_total))
		`).Scan(&unrecordedBytes)
	case isApp:
		_ = q.qe.QueryRow("SELECT COUNT(*), COALESCE(SUM(chunk_count), 0) FROM sources WHERE created_at >= ? OR created_ts >= ?", sinceIso, sinceTs).Scan(&sourcesCount, &chunksCount)
		_ = q.qe.QueryRow(`
			SELECT COALESCE(SUM(bytes_total), 0) FROM sources s
			WHERE (created_at >= ? OR created_ts >= ?)
			  AND s.kind NOT IN ('execution', 'batch', 'tool_output', 'exec', 'memory', 'execution-snapshot')
			  AND NOT EXISTS (SELECT 1 FROM events e WHERE e.tool = 'ctx_index' AND (e.source_id = s.id OR e.sandbox_bytes = s.bytes_total))
		`, sinceIso, sinceTs).Scan(&unrecordedBytes)
	default:
		_ = q.qe.QueryRow("SELECT COUNT(*), COALESCE(SUM(chunk_count), 0) FROM sources WHERE session_id = ?", sid).Scan(&sourcesCount, &chunksCount)
		_ = q.qe.QueryRow(`
			SELECT COALESCE(SUM(bytes_total), 0) FROM sources s
			WHERE s.session_id = ? AND s.kind NOT IN ('execution', 'batch', 'tool_output', 'exec', 'execution-snapshot')
			  AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id = ? AND e.tool = 'ctx_index' AND (e.source_id = s.id OR e.sandbox_bytes = s.bytes_total))
		`, sid, sid).Scan(&unrecordedBytes)
	}

	totalRaw := rawBytes + unrecordedBytes
	kept := keptBytes + unrecordedBytes
	var pct float64
	if totalRaw > 0 {
		pct = math.Round((float64(kept)/float64(totalRaw))*1000) / 10
	}

	var bRows *sql.Rows
	breakdownSelect := fmt.Sprintf("SELECT kind, COUNT(*), COALESCE(SUM(%s), 0) FROM events", effectiveSavedBytesSQL)
	switch {
	case isAll:
		bRows, err = q.qe.Query(breakdownSelect + " WHERE COALESCE(key, '') != 'dedup_bypass' GROUP BY kind")
	case isApp:
		bRows, err = q.qe.Query(breakdownSelect+" WHERE created_at >= ? AND COALESCE(key, '') != 'dedup_bypass' GROUP BY kind", sinceIso)
	default:
		bRows, err = q.qe.Query(breakdownSelect+" WHERE session_id = ? AND COALESCE(key, '') != 'dedup_bypass' GROUP BY kind", sid)
	}
	var bd StatsBreakdown
	if err == nil {
		defer bRows.Close()
		for bRows.Next() {
			var kind string
			var cnt, saved int64
			if bRows.Scan(&kind, &cnt, &saved) == nil {
				switch kind {
				case "interception":
					bd.Interceptions = cnt
				case "cli_filter":
					bd.CLIFilters = cnt
					bd.CLIFilterSavedBytes = saved
				case "dedup":
					bd.Dedups = cnt
					bd.DedupSavedBytes = saved
				case "execution", "batch":
					bd.Executions += cnt
				case "index":
					bd.Indexes = cnt
				case "fast_slice", "fast_read", "fast_check", "fast_search", "fast_edit":
					bd.FastTools += cnt
					bd.FastToolSavedBytes += saved
				}
			}
		}
	}

	return DBStats{
		SessionID:          sid,
		Calls:              calls,
		TotalRawBytes:      totalRaw,
		TotalReturnedBytes: retBytes,
		KeptOutBytes:       kept,
		SavingsPercent:     pct,
		TokensKeptOut:      int64(math.Round(float64(kept) / 4.0)),
		SourcesCount:       sourcesCount,
		ChunksCount:        chunksCount,
		Breakdown:          bd,
	}, nil
}

func (q Q) FeatureROI(sess identity.SessionID, sinceTs int64) (ROIReport, error) {
	sid := normSessionID(sess)
	baseSQL := fmt.Sprintf(`
		SELECT kind, COALESCE(key, '') AS key, COUNT(*) AS cnt,
		       COALESCE(SUM(%s), 0) AS raw_bytes,
		       COALESCE(SUM(returned_bytes), 0) AS returned_bytes,
		       COALESCE(SUM(%s), 0) AS saved_bytes
		FROM events
	`, effectiveRawBytesSQL, effectiveSavedBytesSQL)
	var rows *sql.Rows
	var err error
	switch {
	case sid == "all" || sid == "lifetime":
		rows, err = q.qe.Query(baseSQL + " GROUP BY kind, COALESCE(key, '')")
	case sid == "app" && sinceTs > 0:
		rows, err = q.qe.Query(baseSQL+" WHERE created_at >= ? GROUP BY kind, COALESCE(key, '')", time.UnixMilli(sinceTs).UTC().Format(time.RFC3339Nano))
	default:
		rows, err = q.qe.Query(baseSQL+" WHERE session_id = ? GROUP BY kind, COALESCE(key, '')", sid)
	}
	if err != nil {
		return ROIReport{}, err
	}
	defer rows.Close()

	type bucket struct {
		calls, raw, ret, saved int64
	}
	buckets := map[string]*bucket{
		"cli_filter":       {},
		"read_dedup":       {},
		"diff_read":        {},
		"large_file_guard": {},
		"sandbox_execute":  {},
		"fts_index":        {},
		"fast_tools":       {},
	}
	var dedupBypasses int64
	for rows.Next() {
		var kind, key string
		var cnt, raw, ret, saved int64
		if err := rows.Scan(&kind, &key, &cnt, &raw, &ret, &saved); err != nil {
			return ROIReport{}, err
		}
		var target string
		switch {
		case kind == "cli_filter":
			target = "cli_filter"
		case kind == "dedup" && key == "dedup_bypass":
			dedupBypasses += cnt
		case kind == "dedup" && (key == "modified_diff" || key == "diff_read"):
			target = "diff_read"
		case kind == "dedup":
			target = "read_dedup"
		case kind == "interception":
			target = "large_file_guard"
		case kind == "execution" || kind == "batch":
			target = "sandbox_execute"
		case kind == "index":
			target = "fts_index"
		case kind == "fast_slice" || kind == "fast_read" || kind == "fast_check" || kind == "fast_search" || kind == "fast_edit":
			target = "fast_tools"
		}
		if b, ok := buckets[target]; ok {
			b.calls += cnt
			b.raw += raw
			b.ret += ret
			b.saved += saved
		}
	}
	if err := rows.Err(); err != nil {
		return ROIReport{}, err
	}

	ghost, err := q.GhostStats(sess, sinceTs)
	if err != nil {
		return ROIReport{}, err
	}

	features := make(map[string]FeatureROIMetric, len(buckets))
	for name, b := range buckets {
		estTok := int64(math.Round(float64(b.saved) / 4.0))
		var avg int64
		if b.calls > 0 {
			avg = int64(math.Round(float64(b.saved) / float64(b.calls)))
		}
		var pct float64
		if b.raw > 0 {
			pct = math.Round((float64(b.saved)/float64(b.raw))*1000) / 10
		}
		status := "unused"
		if b.calls > 0 {
			if estTok >= 1000 || pct >= 50 {
				status = "high_roi"
			} else {
				status = "active"
			}
		}
		m := FeatureROIMetric{
			Calls:                b.calls,
			SavedBytes:           b.saved,
			EstTokensSaved:       estTok,
			AvgSavedBytesPerCall: avg,
			ReductionPct:         pct,
			Status:               status,
		}
		if name == "read_dedup" {
			m.Bypasses = dedupBypasses
			if b.calls > 0 {
				m.BypassRate = math.Round((float64(dedupBypasses)/float64(b.calls))*10000) / 10000
			}
		}
		if name == "large_file_guard" {
			m.EvictionEfficiency = ghost.EvictionEfficiency
			m.GhostRecalls = ghost.GhostRecalls
		}
		features[name] = m
	}

	return ROIReport{SessionID: sid, Features: features}, nil
}

func (q Q) NetROI(sess identity.SessionID, sinceTs int64, standingTaxPerSession int64) (NetROIReport, error) {
	sid := normSessionID(sess)
	isAll := sid == "all" || sid == "lifetime"
	isApp := sid == "app" && sinceTs > 0
	if standingTaxPerSession <= 0 {
		standingTaxPerSession = DefaultStandingTaxTokens
	}
	lazyTax := int64(DefaultLazyStandingTaxTokens)
	if standingTaxPerSession < lazyTax {
		lazyTax = standingTaxPerSession
	}

	var sinceIso string
	if isApp {
		sinceIso = time.UnixMilli(sinceTs).UTC().Format(time.RFC3339Nano)
	}

	var trackedSessions int64
	switch {
	case isAll:
		tracked := make(map[string]struct{})
		evRows, err := q.qe.Query("SELECT DISTINCT session_id FROM events")
		if err != nil {
			return NetROIReport{}, err
		}
		for evRows.Next() {
			var id string
			if sErr := evRows.Scan(&id); sErr != nil {
				_ = evRows.Close()
				return NetROIReport{}, sErr
			}
			id = strings.TrimSpace(id)
			if id != "" && id != "default" {
				tracked[id] = struct{}{}
			}
		}
		if rErr := evRows.Err(); rErr != nil {
			_ = evRows.Close()
			return NetROIReport{}, rErr
		}
		_ = evRows.Close()

		for _, prefix := range []string{"conv_turn_seq:", "watchdog_lease:", "session_workspace:"} {
			upper := prefix[:len(prefix)-1] + ";"
			mRows, err := q.qe.Query("SELECT key FROM meta WHERE key >= ? AND key < ?", prefix, upper)
			if err != nil {
				return NetROIReport{}, err
			}
			for mRows.Next() {
				var k string
				if sErr := mRows.Scan(&k); sErr != nil {
					_ = mRows.Close()
					return NetROIReport{}, sErr
				}
				id := strings.TrimSpace(strings.TrimPrefix(k, prefix))
				if id != "" && id != "default" {
					tracked[id] = struct{}{}
				}
			}
			if rErr := mRows.Err(); rErr != nil {
				_ = mRows.Close()
				return NetROIReport{}, rErr
			}
			_ = mRows.Close()
		}
		trackedSessions = int64(len(tracked))

	case isApp:
		evRows, err := q.qe.Query("SELECT DISTINCT session_id FROM events WHERE created_at >= ?", sinceIso)
		if err != nil {
			return NetROIReport{}, err
		}
		tracked := make(map[string]struct{})
		for evRows.Next() {
			var id string
			if sErr := evRows.Scan(&id); sErr != nil {
				_ = evRows.Close()
				return NetROIReport{}, sErr
			}
			id = strings.TrimSpace(id)
			if id != "" && id != "default" {
				tracked[id] = struct{}{}
			}
		}
		if rErr := evRows.Err(); rErr != nil {
			_ = evRows.Close()
			return NetROIReport{}, rErr
		}
		_ = evRows.Close()
		trackedSessions = int64(len(tracked))

	default:
		var exists int
		err := q.qe.QueryRow(
			`SELECT 1 WHERE EXISTS (SELECT 1 FROM events WHERE session_id = ?)
			 OR EXISTS (SELECT 1 FROM meta WHERE key IN (?, ?, ?))`,
			sid, "conv_turn_seq:"+sid, "watchdog_lease:"+sid, "session_workspace:"+sid,
		).Scan(&exists)
		if err == nil && exists == 1 {
			trackedSessions = 1
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return NetROIReport{}, err
		}
	}

	var rows *sql.Rows
	var err error
	savedBase := fmt.Sprintf(
		"SELECT session_id, COALESCE(SUM(%s), 0) FROM events WHERE COALESCE(key, '') != 'dedup_bypass'",
		effectiveSavedBytesSQL,
	)
	switch {
	case isAll:
		rows, err = q.qe.Query(savedBase + " AND TRIM(session_id) != '' AND TRIM(session_id) != 'default' GROUP BY TRIM(session_id)")
	case isApp:
		rows, err = q.qe.Query(savedBase+" AND created_at >= ? AND TRIM(session_id) != '' AND TRIM(session_id) != 'default' GROUP BY TRIM(session_id)", sinceIso)
	default:
		rows, err = q.qe.Query(savedBase+" AND session_id = ? GROUP BY session_id", sid)
	}
	if err != nil {
		return NetROIReport{}, err
	}
	defer rows.Close()

	var activeSessions, breakEvenSessions, totalHonestSavedBytes int64
	for rows.Next() {
		var rowSID string
		var savedBytes int64
		if sErr := rows.Scan(&rowSID, &savedBytes); sErr != nil {
			return NetROIReport{}, sErr
		}
		if savedBytes > 0 {
			activeSessions++
		}
		totalHonestSavedBytes += savedBytes
		if int64(math.Round(float64(savedBytes)/4.0)) >= standingTaxPerSession {
			breakEvenSessions++
		}
	}
	if rErr := rows.Err(); rErr != nil {
		return NetROIReport{}, rErr
	}

	zeroTriggerSessions := trackedSessions - activeSessions
	if zeroTriggerSessions < 0 {
		zeroTriggerSessions = 0
	}
	var zeroTriggerPct float64
	if trackedSessions > 0 {
		zeroTriggerPct = math.Round((float64(zeroTriggerSessions)/float64(trackedSessions))*1000) / 10
	}
	totalStandingTaxTokens := trackedSessions * standingTaxPerSession
	honestTokensSaved := int64(math.Round(float64(totalHonestSavedBytes) / 4.0))
	netTokensSingleTurn := honestTokensSaved - totalStandingTaxTokens

	recToolLoading := "fast-eager"
	recommendation := ""
	if trackedSessions > 0 {
		if trackedSessions >= 5 && (zeroTriggerPct >= 50.0 || netTokensSingleTurn < 0) {
			recToolLoading = "lazy"
			savePerWindow := standingTaxPerSession - lazyTax
			recommendation = fmt.Sprintf(
				"%.1f%% of tracked sessions had zero triggers (net single-turn: %d tokens); run agy-dart tool-loading lazy to save ~%d tokens/window (%d -> %d).",
				zeroTriggerPct, netTokensSingleTurn, savePerWindow, standingTaxPerSession, lazyTax,
			)
		} else {
			recommendation = fmt.Sprintf(
				"Active trigger rate (%.1f%% zero-trigger, net single-turn: %+d tokens) supports default fast-eager loading.",
				zeroTriggerPct, netTokensSingleTurn,
			)
		}
	}

	return NetROIReport{
		SessionID:                       identity.SessionID(sid),
		TrackedSessions:                 trackedSessions,
		ActiveSessions:                  activeSessions,
		ZeroTriggerSessions:             zeroTriggerSessions,
		ZeroTriggerPct:                  zeroTriggerPct,
		BreakEvenSessions:               breakEvenSessions,
		StandingTaxTokensPerSession:     standingTaxPerSession,
		LazyStandingTaxTokensPerSession: lazyTax,
		TotalStandingTaxTokens:          totalStandingTaxTokens,
		HonestTokensSaved:               honestTokensSaved,
		NetTokensSingleTurn:             netTokensSingleTurn,
		RecommendedToolLoading:          recToolLoading,
		Recommendation:                  recommendation,
	}, nil
}

func (q Q) Purge(p PurgeSpec) (PurgeResult, error) {
	var deleted int64
	execCount := func(query string, args ...any) error {
		res, err := q.qe.Exec(query, args...)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		deleted += n
		return nil
	}

	switch p.Scope {
	case PurgeAll:
		for _, stmt := range []string{
			"DELETE FROM chunks",
			"INSERT INTO chunks(chunks) VALUES('rebuild')",
			"DELETE FROM chunks_tri",
			"INSERT INTO chunks_tri(chunks_tri) VALUES('rebuild')",
			"DELETE FROM chunk_meta",
			"DELETE FROM sources",
			"DELETE FROM events",
			"DELETE FROM file_reads",
			"DELETE FROM file_snapshots",
			"DELETE FROM repo_cache",
			"DELETE FROM outline_cache",
			"DELETE FROM ghost_interceptions",
			"DELETE FROM session_checkpoints",
			`DELETE FROM meta WHERE key LIKE 'large_read_confirm:%'
			   OR key LIKE 'sensitive_read_confirm:%'
			   OR key LIKE 'claude_read_pending:%'
			   OR key LIKE 'cache_alert:%'
			   OR key LIKE 'compact_invalidated:%'
			   OR key LIKE 'compact_anchor_injected:%'
			   OR key LIKE 'read_history:%'
			   OR key LIKE 'conv_turn_seq:%'
			   OR key LIKE 'conv_ctx_tokens:%'
			   OR key LIKE 'ctx_tx_stat:%'
			   OR key LIKE 'session_workspace:%'
			   OR key LIKE 'watchdog_lease:%'
			   OR key LIKE 'memory_distill_fp:%'
			   OR key LIKE 'memory_archived:%'
			   OR key LIKE 'jit_idx:%'
			   OR key GLOB 'idle_wakeup:*'
			   OR key GLOB 'idle_wakeup_guard:*'`,
		} {
			if err := execCount(stmt); err != nil {
				return PurgeResult{}, err
			}
		}
		return PurgeResult{OK: true, Purged: PurgeAll, DeletedRows: deleted}, nil

	case PurgeWorktree:
		normWt := normalizeWorktreeForMatch(p.Worktree)
		if normWt == "" {
			return PurgeResult{}, errors.New("store: purge(worktree) requires non-empty worktree")
		}
		if err := purgeWorktreeReadHistoryMeta(q, p.Worktree, normWt); err != nil {
			return PurgeResult{}, err
		}
		wtExpr := worktreeMatchSQL("worktree")
		repoExpr := worktreeMatchSQL("workspace_dir")
		for _, stmt := range []string{
			fmt.Sprintf("DELETE FROM chunks_tri WHERE source_id IN (SELECT id FROM sources WHERE %s)", wtExpr),
			fmt.Sprintf("DELETE FROM chunk_meta WHERE source_id IN (SELECT id FROM sources WHERE %s)", wtExpr),
			fmt.Sprintf("DELETE FROM chunks WHERE %s", wtExpr),
			fmt.Sprintf("DELETE FROM sources WHERE %s", wtExpr),
			fmt.Sprintf("DELETE FROM events WHERE %s", wtExpr),
			fmt.Sprintf("DELETE FROM session_checkpoints WHERE %s", wtExpr),
			fmt.Sprintf("DELETE FROM repo_cache WHERE %s", repoExpr),
		} {
			if err := execCount(stmt, normWt); err != nil {
				return PurgeResult{}, err
			}
		}
		return PurgeResult{OK: true, Purged: PurgeWorktree, DeletedRows: deleted}, nil

	case PurgeSession:
		sid := normSessionID(p.SessionID)
		if err := execCount("DELETE FROM chunk_meta WHERE source_id IN (SELECT id FROM sources WHERE session_id = ?)", sid); err != nil {
			return PurgeResult{}, err
		}
		for _, tbl := range []string{"chunks", "chunks_tri", "sources", "events", "file_reads", "file_snapshots", "ghost_interceptions", "session_checkpoints"} {
			if err := execCount(fmt.Sprintf("DELETE FROM %s WHERE session_id = ?", tbl), sid); err != nil {
				return PurgeResult{}, err
			}
		}
		cid := identity.ConvID(sid)
		for _, mk := range convScopedExact {
			if err := execCount("DELETE FROM meta WHERE key = ?", mk(cid)); err != nil {
				return PurgeResult{}, err
			}
		}
		escSid := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(sid)
		if err := execCount(
			`DELETE FROM meta WHERE key LIKE ? ESCAPE '\' OR key LIKE ? ESCAPE '\' OR key LIKE ? ESCAPE '\' OR key LIKE ? ESCAPE '\' OR key LIKE ? ESCAPE '\' OR key LIKE ? ESCAPE '\'`,
			"cache_alert:"+escSid+":%",
			"large_read_confirm:conv:"+escSid+":%",
			"large_read_confirm:sub:"+escSid+":%",
			"sensitive_read_confirm:"+escSid+":%",
			"sensitive_read_confirm:conv:"+escSid+":%",
			"sensitive_read_confirm:sub:"+escSid+":%",
		); err != nil {
			return PurgeResult{}, err
		}
		return PurgeResult{OK: true, Purged: PurgeSession, DeletedRows: deleted}, nil

	case PurgeStale:
		days := p.OlderThanDays
		if days <= 0 {
			days = 14
		}
		nowMs := p.NowMs
		if nowMs <= 0 {
			nowMs = time.Now().UnixMilli()
		}
		cutoffMs := nowMs - int64(days)*24*60*60*1000
		cutoffIso := time.UnixMilli(cutoffMs).UTC().Format(time.RFC3339Nano)
		for _, item := range []struct {
			sql string
			arg any
		}{
			{"DELETE FROM chunks WHERE source_id IN (SELECT id FROM sources WHERE accessed_ts < ?)", cutoffMs},
			{"DELETE FROM chunks_tri WHERE source_id IN (SELECT id FROM sources WHERE accessed_ts < ?)", cutoffMs},
			{"DELETE FROM chunk_meta WHERE source_id IN (SELECT id FROM sources WHERE accessed_ts < ?)", cutoffMs},
			{"DELETE FROM sources WHERE accessed_ts < ?", cutoffMs},
			{"DELETE FROM events WHERE created_at < ?", cutoffIso},
			{"DELETE FROM file_reads WHERE read_ts < ?", cutoffMs},
			{"DELETE FROM file_snapshots WHERE updated_ts < ?", cutoffMs},
			{"DELETE FROM ghost_interceptions WHERE blocked_ts < ?", cutoffMs},
			{"DELETE FROM session_checkpoints WHERE updated_ts < ?", cutoffMs},
			{"DELETE FROM outline_cache WHERE updated_ts < ?", cutoffMs},
			{"DELETE FROM repo_cache WHERE updated_ts < ?", cutoffMs},
		} {
			if err := execCount(item.sql, item.arg); err != nil {
				return PurgeResult{}, err
			}
		}
		metaDeleted, err := q.pruneStaleMeta(cutoffMs)
		if err != nil {
			return PurgeResult{}, err
		}
		deleted += metaDeleted
		return PurgeResult{OK: true, Purged: PurgeStale, DeletedRows: deleted}, nil

	default:
		return PurgeResult{}, fmt.Errorf("store: invalid purge scope %q", p.Scope)
	}
}

func (q Q) pruneStaleMeta(cutoffMs int64) (int64, error) {
	activeConvs := make(map[string]struct{})
	for _, tbl := range []string{"sources", "events", "file_reads", "file_snapshots", "ghost_interceptions", "session_checkpoints"} {
		rows, err := q.qe.Query("SELECT DISTINCT session_id FROM " + tbl)
		if err != nil {
			continue
		}
		for rows.Next() {
			var sid string
			if rows.Scan(&sid) == nil && sid != "" {
				activeConvs[sid] = struct{}{}
			}
		}
		_ = rows.Close()
	}
	if lpt, ok, err := GetMeta(q, KeyLastPrimaryTurn()); err == nil && ok && lpt.ConversationID != "" {
		activeConvs[lpt.ConversationID] = struct{}{}
	}

	liveSources := make(map[string]struct{})
	if sRows, err := q.qe.Query("SELECT id FROM sources"); err == nil {
		for sRows.Next() {
			var id string
			if sRows.Scan(&id) == nil && id != "" {
				liveSources[id] = struct{}{}
			}
		}
		_ = sRows.Close()
	}

	rows, err := q.qe.Query(`
		SELECT key, value FROM meta
		WHERE key LIKE 'conv_turn_seq:%'
		   OR key LIKE 'conv_ctx_tokens:%'
		   OR key LIKE 'watchdog_lease:%'
		   OR key LIKE 'session_workspace:%'
		   OR key LIKE 'compact_invalidated:%'
		   OR key LIKE 'compact_anchor_injected:%'
		   OR key LIKE 'idle_wakeup:%'
		   OR key LIKE 'idle_wakeup_guard:%'
		   OR key LIKE 'read_history:%'
		   OR key LIKE 'ctx_tx_stat:%'
		   OR key LIKE 'cache_alert:%'
		   OR key LIKE 'large_read_confirm:%'
		   OR key LIKE 'sensitive_read_confirm:%'
		   OR key LIKE 'claude_read_pending:%'
		   OR key LIKE 'cache:ttl_keepalive_state:%'
		   OR key LIKE 'cutoff:session:%'
		   OR key LIKE 'memory_distill_fp:%'
		   OR key LIKE 'memory_archived:%'
		   OR key LIKE 'jit_idx:%'
	`)
	if err != nil {
		return 0, err
	}
	type kv struct{ k, v string }
	var candidates []kv
	for rows.Next() {
		var k, v string
		if sErr := rows.Scan(&k, &v); sErr != nil {
			_ = rows.Close()
			return 0, sErr
		}
		candidates = append(candidates, kv{k: k, v: v})
	}
	if rErr := rows.Err(); rErr != nil {
		_ = rows.Close()
		return 0, rErr
	}
	_ = rows.Close()

	if len(candidates) == 0 {
		return 0, nil
	}

	// Pass 1: evaluate timestamped keys and promote fresh conversations into activeConvs.
	var toDelete []string
	var deferred []kv
	for _, c := range candidates {
		switch {
		case strings.HasPrefix(c.k, "jit_idx:"):
			var jm JITSourceMeta
			if err := json.Unmarshal([]byte(c.v), &jm); err != nil || jm.SourceID == "" {
				toDelete = append(toDelete, c.k)
			} else if _, alive := liveSources[jm.SourceID]; !alive {
				toDelete = append(toDelete, c.k)
			}
		case strings.HasPrefix(c.k, "large_read_confirm:"),
			strings.HasPrefix(c.k, "sensitive_read_confirm:"),
			strings.HasPrefix(c.k, "claude_read_pending:"):
			ts := extractMetaJSONTimestamp(c.v)
			if ts <= 0 || ts < cutoffMs {
				toDelete = append(toDelete, c.k)
			}
		case strings.HasPrefix(c.k, "conv_turn_seq:"),
			strings.HasPrefix(c.k, "conv_ctx_tokens:"),
			strings.HasPrefix(c.k, "watchdog_lease:"),
			strings.HasPrefix(c.k, "session_workspace:"),
			strings.HasPrefix(c.k, "cache:ttl_keepalive_state:"),
			(strings.HasPrefix(c.k, "idle_wakeup_guard:") && strings.HasSuffix(c.k, ":last_block_ts")):
			cid := extractConvIDFromMetaKey(c.k)
			ts := extractMetaJSONTimestamp(c.v)
			if ts >= cutoffMs {
				if cid != "" {
					activeConvs[cid] = struct{}{}
				}
			} else if ts > 0 {
				toDelete = append(toDelete, c.k)
			} else if _, alive := activeConvs[cid]; !alive {
				toDelete = append(toDelete, c.k)
			}
		default:
			deferred = append(deferred, c)
		}
	}

	// Pass 2: prune non-timestamped per-conversation keys whose conversation is no longer active.
	for _, c := range deferred {
		cid := extractConvIDFromMetaKey(c.k)
		if cid == "" {
			continue
		}
		if _, alive := activeConvs[cid]; !alive {
			toDelete = append(toDelete, c.k)
		}
	}

	var deleted int64
	for _, k := range toDelete {
		res, err := q.qe.Exec("DELETE FROM meta WHERE key = ?", k)
		if err != nil {
			return deleted, err
		}
		n, _ := res.RowsAffected()
		deleted += n
	}
	return deleted, nil
}

func extractMetaJSONTimestamp(raw string) int64 {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "{") {
		return 0
	}
	var probe struct {
		Ts        int64 `json:"ts"`
		UpdatedTs int64 `json:"updatedTs"`
		UpdatedAt int64 `json:"updated_ts"`
	}
	if err := json.Unmarshal([]byte(trimmed), &probe); err != nil {
		return 0
	}
	if probe.UpdatedTs > 0 {
		return probe.UpdatedTs
	}
	if probe.Ts > 0 {
		return probe.Ts
	}
	return probe.UpdatedAt
}

func extractConvIDFromMetaKey(k string) string {
	for _, prefix := range []string{
		"compact_invalidated:steps:",
		"compact_invalidated:tx_stat:",
		"compact_invalidated:cmd:",
		"compact_invalidated:",
		"compact_anchor_injected:",
		"conv_turn_seq:",
		"conv_ctx_tokens:",
		"watchdog_lease:",
		"session_workspace:",
		"cache:ttl_keepalive_state:",
		"idle_wakeup:session:",
		"read_history:",
		"ctx_tx_stat:",
		"memory_distill_fp:",
		"memory_archived:",
		"cutoff:session:",
	} {
		if strings.HasPrefix(k, prefix) {
			return strings.TrimPrefix(k, prefix)
		}
	}
	if strings.HasPrefix(k, "idle_wakeup_guard:") {
		rest := strings.TrimPrefix(k, "idle_wakeup_guard:")
		if idx := strings.LastIndex(rest, ":"); idx > 0 {
			return rest[:idx]
		}
		return rest
	}
	if strings.HasPrefix(k, "cache_alert:") {
		rest := strings.TrimPrefix(k, "cache_alert:")
		if idx := strings.Index(rest, ":"); idx > 0 {
			return rest[:idx]
		}
		return rest
	}
	return ""
}

func (db *DB) PruneDeletedFiles(ctx context.Context) (int64, error) {
	if db == nil || db.raw == nil {
		return 0, errors.New("store: db is closed")
	}
	rows, err := db.raw.QueryContext(ctx, "SELECT id, label FROM sources WHERE kind = 'file'")
	if err != nil {
		return 0, err
	}
	var missingIDs []string
	for rows.Next() {
		var id, label string
		if sErr := rows.Scan(&id, &label); sErr != nil {
			_ = rows.Close()
			return 0, sErr
		}
		trimmed := strings.TrimSpace(label)
		if trimmed == "" || strings.Contains(trimmed, "://") || !isAbsoluteLocalPath(trimmed) {
			continue
		}
		if _, stErr := os.Stat(trimmed); errors.Is(stErr, os.ErrNotExist) {
			missingIDs = append(missingIDs, id)
		}
	}
	if rErr := rows.Err(); rErr != nil {
		_ = rows.Close()
		return 0, rErr
	}
	_ = rows.Close()

	if len(missingIDs) == 0 {
		return 0, nil
	}

	if err := db.Update(ctx, func(tx *Tx) error {
		for _, id := range missingIDs {
			if err := deleteSourceCascade(tx.Q, id); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return 0, err
	}
	return int64(len(missingIDs)), nil
}

func isAbsoluteLocalPath(p string) bool {
	if strings.HasPrefix(p, "/") || strings.HasPrefix(p, `\`) {
		return true
	}
	if len(p) >= 3 && ((p[0] >= 'A' && p[0] <= 'Z') || (p[0] >= 'a' && p[0] <= 'z')) && p[1] == ':' && (p[2] == '\\' || p[2] == '/') {
		return true
	}
	return false
}

func deleteSourceCascade(q Q, sourceID string) error {
	for _, stmt := range []string{
		"DELETE FROM chunks WHERE source_id = ?",
		"DELETE FROM chunks_tri WHERE source_id = ?",
		"DELETE FROM chunk_meta WHERE source_id = ?",
		"DELETE FROM sources WHERE id = ?",
	} {
		if _, err := q.qe.Exec(stmt, sourceID); err != nil {
			return err
		}
	}
	return nil
}

func (db *DB) EnforceMaxSize(ctx context.Context, maxBytes int64) (int64, error) {
	if db == nil || db.raw == nil {
		return 0, errors.New("store: db is closed")
	}
	if maxBytes <= 0 {
		return 0, nil
	}

	if db.path != "" && db.path != ":memory:" && !strings.HasPrefix(db.path, "file::memory:") {
		if st, err := os.Stat(db.path); err == nil {
			totalSize := st.Size()
			if wst, wErr := os.Stat(db.path + "-wal"); wErr == nil {
				totalSize += wst.Size()
			}
			if totalSize <= maxBytes {
				return 0, nil
			}
		}
	}

	targetBytes := (maxBytes * 85) / 100
	if targetBytes < 1 {
		targetBytes = maxBytes
	}

	var totalEvicted int64
	for pass := 0; pass < 5; pass++ {
		if err := ctx.Err(); err != nil {
			return totalEvicted, err
		}
		health, err := db.FragmentationInfo()
		if err != nil {
			return totalEvicted, err
		}
		totalSize := health.DBSizeBytes + health.WALSizeBytes
		if totalSize <= maxBytes {
			return totalEvicted, nil
		}

		// Checkpoint WAL first so uncheckpointed WAL pages do not inflate totalSize.
		if health.WALSizeBytes > 0 {
			if _, cpErr := db.raw.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)"); cpErr == nil {
				if h2, hErr := db.FragmentationInfo(); hErr == nil {
					health = h2
					totalSize = health.DBSizeBytes + health.WALSizeBytes
					if totalSize <= maxBytes {
						return totalEvicted, nil
					}
				}
			}
		}

		// Reclaim existing freelist/WAL bloat first if that alone brings us below target.
		if health.ReclaimableBytes >= 32*1024 && (health.DBSizeBytes-health.ReclaimableBytes) <= targetBytes {
			if err := db.checkpointAndVacuum(ctx); err != nil {
				return totalEvicted, err
			}
			continue
		}

		needToFree := totalSize - targetBytes
		var passEvicted int64
		var hasMore bool
		_, _ = db.PruneExecutionSnapshots(ctx, 32)
		err = db.Update(ctx, func(tx *Tx) error {
			rows, qErr := tx.qe.Query(`
				SELECT id, bytes_total
				FROM sources
				WHERE session_id NOT LIKE 'memory:%' AND kind NOT IN ('memory', 'execution-snapshot')
				ORDER BY accessed_ts ASC, created_ts ASC, rowid ASC
			`)
			if qErr != nil {
				return qErr
			}
			type candidate struct {
				id    string
				bytes int64
			}
			var cands []candidate
			var totalCandBytes int64
			for rows.Next() {
				var c candidate
				if sErr := rows.Scan(&c.id, &c.bytes); sErr != nil {
					_ = rows.Close()
					return sErr
				}
				if c.bytes < 1 {
					c.bytes = 1
				}
				cands = append(cands, c)
				totalCandBytes += c.bytes
			}
			if rErr := rows.Err(); rErr != nil {
				_ = rows.Close()
				return rErr
			}
			_ = rows.Close()

			if len(cands) == 0 || totalCandBytes <= 0 {
				return nil
			}

			var estFreed int64
			for i, c := range cands {
				if dErr := deleteSourceCascade(tx.Q, c.id); dErr != nil {
					return dErr
				}
				passEvicted++
				estShare := (totalSize * c.bytes) / totalCandBytes
				if estShare < 4096 {
					estShare = 4096
				}
				estFreed += estShare
				if estFreed >= needToFree {
					hasMore = i+1 < len(cands)
					break
				}
			}
			return nil
		})
		if err != nil {
			return totalEvicted, err
		}
		totalEvicted += passEvicted

		if passEvicted == 0 {
			// Nothing left to evict; checkpoint/vacuum if reclaimable space exists, then stop.
			if health.WALSizeBytes > 0 || health.ReclaimableBytes >= 32*1024 {
				_ = db.checkpointAndVacuum(ctx)
			}
			return totalEvicted, nil
		}

		after, _ := db.FragmentationInfo()
		if after.ReclaimableBytes >= 32*1024 || after.ReclaimablePct >= 5.0 || (after.DBSizeBytes+after.WALSizeBytes) > maxBytes {
			if err := db.checkpointAndVacuum(ctx); err != nil {
				return totalEvicted, err
			}
		}
		if !hasMore {
			return totalEvicted, nil
		}
	}
	return totalEvicted, nil
}

func (db *DB) checkpointAndVacuum(ctx context.Context) error {
	_, _ = db.raw.ExecContext(ctx, "INSERT INTO chunks(chunks) VALUES('optimize')")
	_, _ = db.raw.ExecContext(ctx, "INSERT INTO chunks_tri(chunks_tri) VALUES('optimize')")
	if _, err := db.raw.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		return err
	}
	if _, err := db.raw.ExecContext(ctx, "VACUUM"); err != nil {
		return err
	}
	_ = SetMeta(db.Q, KeyLastVacuumTs(), time.Now().UnixMilli())
	_, err := db.raw.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
	return err
}

func (db *DB) Maintain(ctx context.Context, m Maintenance) (MaintenanceResult, error) {
	if db == nil || db.raw == nil {
		return MaintenanceResult{}, errors.New("store: db is closed")
	}
	res := MaintenanceResult{OK: true, CheckpointStatus: "skipped"}

	if m.PruneDeleted {
		pruned, err := db.PruneDeletedFiles(ctx)
		if err != nil {
			res.OK = false
			return res, err
		}
		res.PrunedDeleted = pruned
	}

	if m.MaxDBBytes > 0 {
		evicted, err := db.EnforceMaxSize(ctx, m.MaxDBBytes)
		if err != nil {
			res.OK = false
			return res, err
		}
		res.EvictedSources = evicted
	}

	if m.OptimizeFTS {
		for _, tbl := range []string{"chunks", "chunks_tri"} {
			var stmt string
			if m.FullOptimize {
				stmt = fmt.Sprintf("INSERT INTO %s(%s) VALUES('optimize')", tbl, tbl)
			} else {
				stmt = fmt.Sprintf("INSERT INTO %s(%s, rank) VALUES('merge', -200)", tbl, tbl)
			}
			if _, err := db.raw.ExecContext(ctx, stmt); err != nil {
				res.OK = false
				return res, err
			}
		}
		res.FTSOptimized = true
	}

	if m.Vacuum {
		if _, err := db.raw.ExecContext(ctx, "VACUUM"); err != nil {
			res.OK = false
			return res, err
		}
		_ = SetMeta(db.Q, KeyLastVacuumTs(), time.Now().UnixMilli())
		res.Vacuumed = true
	}

	if m.WALCheckpoint || m.Vacuum {
		var busy, logPages, cpPages int
		err := db.raw.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &logPages, &cpPages)
		if err != nil {
			res.CheckpointStatus = "failed"
			res.OK = false
			return res, err
		}
		if busy != 0 || (logPages > 0 && cpPages >= 0 && cpPages < logPages) {
			res.CheckpointStatus = "busy"
		} else {
			res.CheckpointStatus = "completed"
		}
	}

	health, _ := db.FragmentationInfo()
	res.Health = health
	return res, nil
}

func (db *DB) FragmentationInfo() (StorageHealth, error) {
	if db == nil || db.raw == nil {
		return StorageHealth{}, errors.New("store: db is closed")
	}
	var h StorageHealth
	h.PageSize = 4096
	_ = db.raw.QueryRow("PRAGMA page_size").Scan(&h.PageSize)
	_ = db.raw.QueryRow("PRAGMA page_count").Scan(&h.PageCount)
	_ = db.raw.QueryRow("PRAGMA freelist_count").Scan(&h.FreelistPages)

	if st, err := os.Stat(db.path); err == nil {
		h.DBSizeBytes = st.Size()
	} else {
		h.DBSizeBytes = h.PageCount * h.PageSize
	}
	if wst, err := os.Stat(db.path + "-wal"); err == nil {
		h.WALSizeBytes = wst.Size()
	}

	logicalBytes := h.PageCount * h.PageSize
	h.ReclaimableBytes = h.FreelistPages * h.PageSize
	denom := h.DBSizeBytes
	if logicalBytes > denom {
		denom = logicalBytes
	}
	if denom > 0 {
		h.ReclaimablePct = math.Round((float64(h.ReclaimableBytes)/float64(denom))*1000) / 10
	}
	if ts, ok, err := GetMeta(db.Q, KeyLastVacuumTs()); err == nil && ok {
		h.LastVacuumTs = ts
	}
	return h, nil
}

func (db *DB) DoctorSummary() (DoctorInfo, error) {
	if db == nil || db.raw == nil {
		return DoctorInfo{}, errors.New("store: db is closed")
	}
	var uv int
	_ = db.raw.QueryRow("PRAGMA user_version").Scan(&uv)
	sv, _, _ := GetMeta(db.Q, KeySchemaVersion())
	integrity, err := db.IntegrityCheck()
	if err != nil {
		integrity = err.Error()
	}
	health, _ := db.FragmentationInfo()
	return DoctorInfo{
		DBPath:        db.path,
		SchemaVersion: sv,
		UserVersion:   uv,
		Integrity:     integrity,
		Health:        health,
	}, nil
}

// PruneExecutionSnapshots keeps at most keep (default 32) most-recent
// execution-snapshot sources so in-flight snapshots never displace durable sources.
func (db *DB) PruneExecutionSnapshots(ctx context.Context, keep int) (int64, error) {
	if db == nil || db.raw == nil {
		return 0, nil
	}
	if keep <= 0 {
		keep = 32
	}
	var pruned int64
	err := db.Update(ctx, func(tx *Tx) error {
		rows, err := tx.qe.Query(
			"SELECT id FROM sources WHERE kind = 'execution-snapshot' ORDER BY created_ts DESC, rowid DESC LIMIT -1 OFFSET ?",
			keep,
		)
		if err != nil {
			return err
		}
		var ids []string
		for rows.Next() {
			var id string
			if rows.Scan(&id) == nil && id != "" {
				ids = append(ids, id)
			}
		}
		_ = rows.Close()
		for _, id := range ids {
			if err := deleteSourceCascade(tx.Q, id); err == nil {
				pruned++
			}
		}
		if pruned > 0 {
			_, _ = tx.qe.Exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('fts_dirty', '1')")
		}
		return nil
	})
	return pruned, err
}

// DeleteSourceByID removes a single source and its FTS chunks cleanly.
func (db *DB) DeleteSourceByID(ctx context.Context, id string) error {
	if db == nil || db.raw == nil || strings.TrimSpace(id) == "" {
		return nil
	}
	return db.Update(ctx, func(tx *Tx) error {
		if err := deleteSourceCascade(tx.Q, id); err != nil {
			return err
		}
		_, _ = tx.qe.Exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('fts_dirty', '1')")
		return nil
	})
}

func purgeWorktreeReadHistoryMeta(q Q, rawWorktree, normWt string) error {
	candidates := map[string]bool{}
	addHash := func(s string) {
		if s == "" {
			return
		}
		sum := sha256.Sum256([]byte(s))
		candidates[hex.EncodeToString(sum[:])] = true
	}
	addHash(normWt)
	if resolved, err := filepath.Abs(rawWorktree); err == nil {
		if realP, err := filepath.EvalSymlinks(resolved); err == nil {
			resolved = realP
		}
		slash := filepath.ToSlash(filepath.Clean(resolved))
		if runtime.GOOS == "windows" {
			slash = strings.ToLower(slash)
		}
		addHash(slash)
	}
	rows, err := q.qe.Query("SELECT key, value FROM meta WHERE key LIKE 'read_history:%'")
	if err != nil {
		return err
	}
	var toDelete []string
	for rows.Next() {
		var k, v string
		if scanErr := rows.Scan(&k, &v); scanErr != nil {
			continue
		}
		ws := extractReadHistoryWs(v)
		if ws != "" && candidates[ws] {
			toDelete = append(toDelete, k)
		}
	}
	_ = rows.Close()
	for _, k := range toDelete {
		if _, delErr := q.qe.Exec("DELETE FROM meta WHERE key = ?", k); delErr != nil {
			return delErr
		}
	}
	return nil
}

func extractReadHistoryWs(raw string) string {
	var env struct {
		V json.RawMessage `json:"v"`
	}
	if json.Unmarshal([]byte(raw), &env) == nil && len(env.V) > 0 && env.V[0] == '"' {
		var inner string
		if json.Unmarshal(env.V, &inner) == nil {
			var doc struct {
				Ws string `json:"ws"`
			}
			if json.Unmarshal([]byte(inner), &doc) == nil {
				return doc.Ws
			}
		}
	}
	var doc struct {
		Ws string `json:"ws"`
	}
	if json.Unmarshal([]byte(raw), &doc) == nil {
		return doc.Ws
	}
	return ""
}
