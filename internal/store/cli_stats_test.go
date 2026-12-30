package store

import (
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/sqlite"
)

func insertCLIEventAt(t *testing.T, db *DB, sess, kind, key string, emitted, sandbox int64, output *int64, createdAt string) {
	t.Helper()
	var outArg any
	if output != nil {
		outArg = *output
	}
	if _, err := db.Q.qe.Exec(`
		INSERT INTO events (
			session_id, worktree, agent, kind, tool, key, ok, exit_code, bytes,
			sandbox_bytes, returned_bytes, output_bytes, created_at, accessed_at
		) VALUES (?, 'test', 'antigravity', ?, 'run_command', ?, 1, 0, ?, ?, COALESCE(?, 0), ?, ?, ?)
	`, sess, kind, key, emitted, sandbox, outArg, outArg, createdAt, createdAt); err != nil {
		t.Fatalf("insert event: %v", err)
	}
}

func TestCLIStatsSignedNetLegacyIncompleteAndWindows(t *testing.T) {
	db := openTestDB(t)
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	nowMs := now.UnixMilli()

	i64 := func(v int64) *int64 { return &v }

	// Day 0 (2026-12-30): positive savings on test-runner (10000 -> 2000, net +8000, +80.0%)
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "test-runner", 10000, 10000, i64(2000), now.Add(-1*time.Hour).Format(time.RFC3339))
	// Day 0 (2026-12-30): negative net bloat on git-status (400 -> 600, net -200, -50.0%, -50 tok)
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "git-status", 400, 400, i64(600), now.Add(-30*time.Minute).Format(time.RFC3339))
	// Day 0 (2026-12-30): genuine zero-output command (0 -> 0) counts as comparable, not incomplete
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "git-status", 0, 0, i64(0), now.Add(-20*time.Minute).Format(time.RFC3339))
	// Day 0: legacy row missing output_bytes -> isolated into LegacyCalls
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "test-runner", 50000, 50000, nil, now.Add(-10*time.Minute).Format(time.RFC3339))
	// Day 0: incomplete capture (bytes > 0, sandbox_bytes = 0) -> isolated into IncompleteCalls
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "docker-build", 60000, 0, i64(8000), now.Add(-5*time.Minute).Format(time.RFC3339))
	// Day 0: non-cli_filter event must be ignored
	insertCLIEventAt(t, db, "conv-a", "execution", "ctx_execute", 99999, 99999, i64(100), now.Add(-2*time.Minute).Format(time.RFC3339))

	// Day -2 (2026-12-28) in conv-b: 1,000,000 -> 4 B (must cap at 99.9%)
	insertCLIEventAt(t, db, "conv-b", "cli_filter", "build-lint", 1_000_000, 1_000_000, i64(4), now.Add(-48*time.Hour).Format(time.RFC3339))

	// Day -20 (2026-12-10): outside default 14-day window
	insertCLIEventAt(t, db, "conv-a", "cli_filter", "old-rule", 20000, 20000, i64(1000), now.Add(-20*24*time.Hour).Format(time.RFC3339))

	// 1. Default 14-day all-scope report
	rep, err := db.CLIStats(CLIStatsOptions{Scope: "all", NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(all): %v", err)
	}
	if rep.Scope != "all" || rep.SessionID != "all" || rep.Days != DefaultCLIStatsDays {
		t.Fatalf("unexpected metadata: %+v", rep)
	}
	if rep.Calls != 4 {
		t.Fatalf("Calls=%d, want 4", rep.Calls)
	}
	if rep.LegacyCalls != 1 || rep.IncompleteCalls != 1 {
		t.Fatalf("LegacyCalls=%d IncompleteCalls=%d, want 1, 1", rep.LegacyCalls, rep.IncompleteCalls)
	}
	wantRaw := int64(1_010_400)
	wantOut := int64(2604)
	wantNet := wantRaw - wantOut
	if rep.RawBytes != wantRaw || rep.OutputBytes != wantOut || rep.NetSavedBytes != wantNet {
		t.Fatalf("totals raw=%d out=%d net=%d, want %d %d %d", rep.RawBytes, rep.OutputBytes, rep.NetSavedBytes, wantRaw, wantOut, wantNet)
	}
	if rep.TokenEstimate == "" {
		t.Fatal("expected non-empty TokenEstimate label")
	}

	// Verify ByRule ordering & signed negative preservation & 99.9% cap
	if len(rep.ByRule) != 3 {
		t.Fatalf("expected 3 rules, got %+v", rep.ByRule)
	}
	if rep.ByRule[0].Rule != "build-lint" || rep.ByRule[0].SavingsPercent != 99.9 {
		t.Fatalf("expected build-lint first with 99.9%% cap, got %+v", rep.ByRule[0])
	}
	if rep.ByRule[1].Rule != "test-runner" || rep.ByRule[1].NetSavedBytes != 8000 || rep.ByRule[1].SavingsPercent != 80.0 {
		t.Fatalf("expected test-runner second, got %+v", rep.ByRule[1])
	}
	gitRule := rep.ByRule[2]
	if gitRule.Rule != "git-status" || gitRule.Calls != 2 || gitRule.NetSavedBytes != -200 || gitRule.SavingsPercent != -50.0 || gitRule.EstTokensSaved != -50 {
		t.Fatalf("expected git-status negative net savings preserved, got %+v", gitRule)
	}

	// Verify ByDay ordering (most recent UTC day first)
	if len(rep.ByDay) != 2 {
		t.Fatalf("expected 2 days in 14d window, got %+v", rep.ByDay)
	}
	if rep.ByDay[0].Day != "2026-12-30" || rep.ByDay[0].Calls != 3 || rep.ByDay[0].NetSavedBytes != 7800 {
		t.Fatalf("unexpected day[0]: %+v", rep.ByDay[0])
	}
	if rep.ByDay[1].Day != "2026-12-28" || rep.ByDay[1].Calls != 1 {
		t.Fatalf("unexpected day[1]: %+v", rep.ByDay[1])
	}

	// 2. Wider 30-day window includes old-rule
	rep30, err := db.CLIStats(CLIStatsOptions{Scope: "all", Days: 30, NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(30d): %v", err)
	}
	if rep30.Calls != 5 || len(rep30.ByRule) != 4 || len(rep30.ByDay) != 3 {
		t.Fatalf("expected 5 calls / 4 rules / 3 days in 30d window, got %+v", rep30)
	}

	// 3. Conversation scope filters to conv-a only
	repConv, err := db.CLIStats(CLIStatsOptions{Scope: "conversation", SessionID: identity.SessionID("conv-a"), NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(conv-a): %v", err)
	}
	if repConv.Scope != "conversation" || repConv.SessionID != "conv-a" || repConv.Calls != 3 || repConv.NetSavedBytes != 7800 {
		t.Fatalf("unexpected conv-a report: %+v", repConv)
	}

	// 4. App scope without SinceTs or meta returns empty safely (never leaks lifetime)
	repAppEmpty, err := db.CLIStats(CLIStatsOptions{Scope: "app", NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(app empty): %v", err)
	}
	if repAppEmpty.Calls != 0 || len(repAppEmpty.ByRule) != 0 || len(repAppEmpty.ByDay) != 0 {
		t.Fatalf("expected empty app report without app_start_ts, got %+v", repAppEmpty)
	}

	// 5. App scope picks up explicit SinceTs (last 45 minutes -> only git-status net -200, plus legacy & incomplete)
	repApp, err := db.CLIStats(CLIStatsOptions{Scope: "app", SinceTs: now.Add(-45 * time.Minute).UnixMilli(), NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(app): %v", err)
	}
	if repApp.Calls != 2 || repApp.NetSavedBytes != -200 || repApp.SavingsPercent != -50.0 || repApp.EstTokensSaved != -50 {
		t.Fatalf("expected overall negative report in app window, got %+v", repApp)
	}
	if repApp.LegacyCalls != 1 || repApp.IncompleteCalls != 1 {
		t.Fatalf("expected legacy=1 incomplete=1 in app window, got %+v", repApp)
	}

	// 6. App scope falls back to meta app_start_ts when SinceTs == 0
	if err := SetMeta(db.Q, KeyAppStartTs(), now.Add(-45*time.Minute).UnixMilli()); err != nil {
		t.Fatal(err)
	}
	repAppMeta, err := db.CLIStats(CLIStatsOptions{Scope: "app", NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(app meta): %v", err)
	}
	if repAppMeta.Calls != 2 || repAppMeta.NetSavedBytes != -200 {
		t.Fatalf("expected app_start_ts meta fallback to match, got %+v", repAppMeta)
	}

	// 7. Invalid scope returns error
	if _, err := db.CLIStats(CLIStatsOptions{Scope: "bogus"}); err == nil {
		t.Fatal("expected error for invalid scope")
	}
}

func TestCLIStatsEmptyAndNilDBNonNullSlices(t *testing.T) {
	db := openTestDB(t)
	rep, err := db.CLIStats(CLIStatsOptions{})
	if err != nil {
		t.Fatalf("CLIStats empty db: %v", err)
	}
	if rep.ByRule == nil || rep.ByDay == nil {
		t.Fatalf("expected non-nil empty slices, got byRule=%v byDay=%v", rep.ByRule, rep.ByDay)
	}
	empty := EmptyCLIStatsReport(CLIStatsOptions{Scope: "conversation", SessionID: "c1", Days: 7})
	if empty.ByRule == nil || empty.ByDay == nil || empty.Days != 7 || empty.SessionID != "c1" {
		t.Fatalf("unexpected EmptyCLIStatsReport: %+v", empty)
	}
}

func insertEventFullAt(t *testing.T, db *DB, sess, worktree, kind, key string, okInt int, emitted, sandbox int64, output *int64, returned int64, sourceID, createdAt string) int64 {
	t.Helper()
	var outArg any
	if output != nil {
		outArg = *output
	}
	var srcArg any
	if sourceID != "" {
		srcArg = sourceID
	}
	res, err := db.Q.qe.Exec(`
		INSERT INTO events (
			session_id, worktree, agent, kind, tool, key, ok, exit_code, bytes,
			sandbox_bytes, returned_bytes, output_bytes, source_id, created_at, accessed_at
		) VALUES (?, ?, 'antigravity', ?, 'tool', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
	`, sess, worktree, kind, key, okInt, emitted, sandbox, returned, outArg, srcArg, createdAt, createdAt)
	if err != nil {
		t.Fatalf("insert full event: %v", err)
	}
	seq, err := res.LastInsertId()
	if err != nil {
		t.Fatalf("last insert id: %v", err)
	}
	return seq
}

func TestCLIStatsExplicitRecallAttributionAndEdgeCases(t *testing.T) {
	db := openTestDB(t)
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	nowMs := now.UnixMilli()
	i64 := func(v int64) *int64 { return &v }

	// 1. Pre-rollout DB without watermark: indexed CLI source goes strictly to LegacyIndexedSources.
	wt := "/repo/app"
	wtTrail := "/repo/app/"
	wtOther := "/other/repo"
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "build-lint", 0, 5000, 5000, i64(800), 800, "src-pre-1", now.Add(-50*time.Minute).Format(time.RFC3339Nano))
	// Incomplete indexed CLI event -> also LegacyIndexedSources.
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "docker-build", 0, 50000, 0, i64(800), 800, "src-inc-1", now.Add(-48*time.Minute).Format(time.RFC3339Nano))
	// Legacy (NULL output_bytes) indexed CLI event -> also LegacyIndexedSources.
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "test-runner", 1, 8000, 8000, nil, 0, "src-leg-1", now.Add(-47*time.Minute).Format(time.RFC3339Nano))

	repNoWM, err := db.CLIStats(CLIStatsOptions{Scope: "all", NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(no watermark): %v", err)
	}
	if repNoWM.IndexedSources != 0 || repNoWM.RecalledSources != 0 || repNoWM.LegacyIndexedSources != 3 {
		t.Fatalf("without watermark expected indexed=0 recalled=0 legacyIndexed=3, got %+v", repNoWM)
	}

	// 2. Initialize watermark at first tracked complete indexed cli_filter event.
	// Failed command (ok=0) on build-lint MUST enter denominator! (Non-cli: prefix source_id!)
	wmSeq := insertEventFullAt(t, db, "conv-1", wtTrail, "cli_filter", "build-lint", 0, 10000, 10000, i64(1000), 1000, "raw_hash_a1", now.Add(-40*time.Minute).Format(time.RFC3339Nano))
	if err := db.Q.EnsureCLIRecallTrackingSinceSeq(wmSeq); err != nil {
		t.Fatalf("EnsureCLIRecallTrackingSinceSeq: %v", err)
	}

	// Same source indexed a second time by same rule (dedup) -> still 1 unique source for build-lint.
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "build-lint", 0, 10000, 10000, i64(1000), 1000, "raw_hash_a1", now.Add(-39*time.Minute).Format(time.RFC3339Nano))

	// Pre-CLI retrieval for raw_hash_a1 (timestamp BEFORE earliest tracked cli_filter) -> MUST be ignored!
	insertEventFullAt(t, db, "conv-1", wt, "retrieval", "", 1, 0, 0, i64(999), 999, "raw_hash_a1", now.Add(-41*time.Minute).Format(time.RFC3339Nano))

	// Two valid explicit recalls for raw_hash_a1 (trailing slash normalized across platforms) -> 1 recalled source, 2 calls, 550 B.
	insertEventFullAt(t, db, "conv-1", wt, "retrieval", "", 1, 0, 0, i64(300), 300, "raw_hash_a1", now.Add(-38*time.Minute).Format(time.RFC3339Nano))
	// Second retrieval with NULL output_bytes falls back to returned_bytes via COALESCE.
	insertEventFullAt(t, db, "conv-1", wtTrail, "retrieval", "", 1, 0, 0, nil, 250, "raw_hash_a1", now.Add(-37*time.Minute).Format(time.RFC3339Nano))

	// Failed retrieval (ok=0) MUST be ignored.
	insertEventFullAt(t, db, "conv-1", wt, "retrieval", "", 0, 0, 0, i64(777), 777, "raw_hash_a1", now.Add(-36*time.Minute).Format(time.RFC3339Nano))

	// Cross-session retrieval for same source_id MUST be ignored.
	insertEventFullAt(t, db, "conv-other", wt, "retrieval", "", 1, 0, 0, i64(888), 888, "raw_hash_a1", now.Add(-35*time.Minute).Format(time.RFC3339Nano))

	// Cross-worktree retrieval for same session+source_id MUST be ignored.
	insertEventFullAt(t, db, "conv-1", wtOther, "retrieval", "", 1, 0, 0, i64(888), 888, "raw_hash_a1", now.Add(-34*time.Minute).Format(time.RFC3339Nano))

	// Second rule (test-runner): 2 unique sources, 0 recalled -> 0.0%.
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "test-runner", 0, 4000, 4000, i64(500), 500, "tr_src_1", now.Add(-30*time.Minute).Format(time.RFC3339Nano))
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "test-runner", 1, 4000, 4000, i64(500), 500, "tr_src_2", now.Add(-29*time.Minute).Format(time.RFC3339Nano))

	// Shared dedup source indexed by BOTH build-lint and test-runner -> counts in SharedDedupSources (1), NOT in either rule!
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "build-lint", 0, 3000, 3000, i64(400), 400, "shared_src_1", now.Add(-25*time.Minute).Format(time.RFC3339Nano))
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "test-runner", 0, 3000, 3000, i64(400), 400, "shared_src_1", now.Add(-24*time.Minute).Format(time.RFC3339Nano))
	insertEventFullAt(t, db, "conv-1", wt, "retrieval", "", 1, 0, 0, i64(420), 420, "shared_src_1", now.Add(-20*time.Minute).Format(time.RFC3339Nano))

	// Pre-watermark source src-pre-1 re-indexed cleanly AFTER watermark -> moves from legacy to trackable!
	insertEventFullAt(t, db, "conv-1", wt, "cli_filter", "git-diff", 1, 6000, 6000, i64(600), 600, "src-pre-1", now.Add(-15*time.Minute).Format(time.RFC3339Nano))
	// Recall after re-index -> 100.0% recall rate on git-diff (must NOT cap at 99.9%!).
	insertEventFullAt(t, db, "conv-1", wt, "retrieval", "", 1, 0, 0, i64(180), 180, "src-pre-1", now.Add(-14*time.Minute).Format(time.RFC3339Nano))

	rep, err := db.CLIStats(CLIStatsOptions{Scope: "all", NowMs: nowMs})
	if err != nil {
		t.Fatalf("CLIStats(tracked): %v", err)
	}

	// Trackable unique sources:
	// - build-lint exclusive: raw_hash_a1 (1 indexed, 1 recalled, 2 calls, 550 B, 100.0%)
	// - test-runner exclusive: tr_src_1, tr_src_2 (2 indexed, 0 recalled, 0 calls, 0 B, 0.0%)
	// - git-diff exclusive: src-pre-1 (1 indexed, 1 recalled, 1 call, 180 B, 100.0%)
	// - shared dedup: shared_src_1 (1 shared, 1 recalled, 1 call, 420 B)
	// Total: indexed=5, recalled=3 (60.0%), recallCalls=4, recallOutputBytes=1150, shared=1, legacyIndexed=2 (src-inc-1, src-leg-1)
	if rep.IndexedSources != 5 || rep.RecalledSources != 3 || rep.RecallRatePercent != 60.0 ||
		rep.RecallCalls != 4 || rep.RecallOutputBytes != 1150 ||
		rep.SharedDedupSources != 1 || rep.LegacyIndexedSources != 2 {
		t.Fatalf("unexpected recall totals: %+v", rep)
	}

	// NetSavedBytes MUST NOT deduct recallOutputBytes!
	// Comparable calls: 5000-800 + 10000-1000 + 10000-1000 + 4000-500 + 4000-500 + 3000-400 + 3000-400 + 6000-600
	// = 4200 + 9000 + 9000 + 3500 + 3500 + 2600 + 2600 + 5400 = 39800
	if rep.NetSavedBytes != 39800 {
		t.Fatalf("NetSavedBytes=%d, want 39800 (recall cost must not be double-deducted)", rep.NetSavedBytes)
	}

	byRuleMap := make(map[string]CLIRuleStats, len(rep.ByRule))
	var sumRuleIndexed int64
	for _, r := range rep.ByRule {
		byRuleMap[r.Rule] = r
		sumRuleIndexed += r.IndexedSources
	}
	if sumRuleIndexed+rep.SharedDedupSources != rep.IndexedSources {
		t.Fatalf("sum(rule.IndexedSources)=%d + shared=%d != total=%d", sumRuleIndexed, rep.SharedDedupSources, rep.IndexedSources)
	}

	bl := byRuleMap["build-lint"]
	if bl.IndexedSources != 1 || bl.RecalledSources != 1 || bl.RecallRatePercent != 100.0 || bl.RecallCalls != 2 || bl.RecallOutputBytes != 550 {
		t.Fatalf("unexpected build-lint recall stats: %+v", bl)
	}
	tr := byRuleMap["test-runner"]
	if tr.IndexedSources != 2 || tr.RecalledSources != 0 || tr.RecallRatePercent != 0 || tr.RecallCalls != 0 || tr.RecallOutputBytes != 0 {
		t.Fatalf("unexpected test-runner recall stats: %+v", tr)
	}
	gd := byRuleMap["git-diff"]
	if gd.IndexedSources != 1 || gd.RecalledSources != 1 || gd.RecallRatePercent != 100.0 || gd.RecallCalls != 1 || gd.RecallOutputBytes != 180 {
		t.Fatalf("unexpected git-diff recall stats (must allow 100.0%%): %+v", gd)
	}
}

func TestCLIStatsWindowsWorktreeNormalization(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows-specific worktree case/separator normalization")
	}
	db := openTestDB(t)
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	i64 := func(v int64) *int64 { return &v }

	wmSeq := insertEventFullAt(t, db, "conv-win", `C:\Repo\App\`, "cli_filter", "build-lint", 0, 5000, 5000, i64(500), 500, "win_src_1", now.Add(-10*time.Minute).Format(time.RFC3339Nano))
	if err := db.Q.EnsureCLIRecallTrackingSinceSeq(wmSeq); err != nil {
		t.Fatal(err)
	}
	insertEventFullAt(t, db, "conv-win", `c:/repo/app`, "retrieval", "", 1, 0, 0, i64(220), 220, "win_src_1", now.Add(-5*time.Minute).Format(time.RFC3339Nano))

	rep, err := db.CLIStats(CLIStatsOptions{Scope: "conversation", SessionID: "conv-win", NowMs: now.UnixMilli()})
	if err != nil {
		t.Fatalf("CLIStats(windows): %v", err)
	}
	if rep.IndexedSources != 1 || rep.RecalledSources != 1 || rep.RecallCalls != 1 || rep.RecallOutputBytes != 220 {
		t.Fatalf("expected Windows case/slash normalization to match, got %+v", rep)
	}
}

func TestOpenReadOnlyPreMigrationDBPerformsZeroWrites(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "legacy-pre-v3.db")
	rawSQL, err := sqlite.Open(dbFile, sqlite.Options{})
	if err != nil {
		t.Fatalf("create legacy db: %v", err)
	}
	nowStr := time.Date(2026, 12, 30, 11, 0, 0, 0, time.UTC).Format(time.RFC3339)
	if _, err := rawSQL.Exec(`
		CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		INSERT INTO meta (key, value) VALUES ('schema_version', '2');
		CREATE TABLE outline_cache (file_path TEXT PRIMARY KEY, symbols_json TEXT NOT NULL);
		INSERT INTO outline_cache (file_path, symbols_json) VALUES ('a.go', '[]'), ('b.go', '[1]');
		CREATE TABLE events (
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			session_id TEXT NOT NULL,
			worktree TEXT NOT NULL,
			agent TEXT NOT NULL,
			kind TEXT NOT NULL,
			tool TEXT,
			key TEXT,
			ok INTEGER NOT NULL DEFAULT 1,
			bytes INTEGER NOT NULL DEFAULT 0,
			sandbox_bytes INTEGER NOT NULL DEFAULT 0,
			returned_bytes INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL
		);
		PRAGMA user_version = 155;
	`); err != nil {
		_ = rawSQL.Close()
		t.Fatalf("seed legacy schema: %v", err)
	}
	if _, err := rawSQL.Exec(`
		INSERT INTO events (session_id, worktree, agent, kind, tool, key, ok, bytes, sandbox_bytes, returned_bytes, created_at)
		VALUES ('s1', '/ws', 'antigravity', 'cli_filter', 'run_command', 'test-runner', 1, 9000, 9000, 1200, ?)
	`, nowStr); err != nil {
		_ = rawSQL.Close()
		t.Fatalf("seed legacy event: %v", err)
	}
	_ = rawSQL.Close()

	absDB, err := pathutil.Resolve("", dbFile)
	if err != nil {
		t.Fatal(err)
	}
	roDB, err := OpenReadOnly(absDB, ServerProfile)
	if err != nil {
		t.Fatalf("OpenReadOnly: %v", err)
	}
	rep, err := roDB.CLIStats(CLIStatsOptions{
		Scope: "all",
		NowMs: time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC).UnixMilli(),
	})
	_ = roDB.Close()
	if err != nil {
		t.Fatalf("CLIStats on legacy readonly db: %v", err)
	}
	if rep.LegacyCalls != 1 || rep.Calls != 0 {
		t.Fatalf("expected legacyCalls=1 calls=0 on pre-output_bytes db, got %+v", rep)
	}

	// Reopen read-only and verify ZERO migration or cache deletion occurred.
	verifySQL, err := sqlite.Open(dbFile, sqlite.Options{ReadOnly: true})
	if err != nil {
		t.Fatalf("reopen verify: %v", err)
	}
	defer verifySQL.Close()
	var uv, outlineCnt int
	var sv string
	if err := verifySQL.QueryRow("PRAGMA user_version").Scan(&uv); err != nil {
		t.Fatal(err)
	}
	if err := verifySQL.QueryRow("SELECT value FROM meta WHERE key = 'schema_version'").Scan(&sv); err != nil {
		t.Fatal(err)
	}
	if err := verifySQL.QueryRow("SELECT COUNT(*) FROM outline_cache").Scan(&outlineCnt); err != nil {
		t.Fatal(err)
	}
	if uv != 155 || sv != "2" || outlineCnt != 2 {
		t.Fatalf("OpenReadOnly mutated legacy DB! user_version=%d schema_version=%q outline_cache=%d (want 155, '2', 2)", uv, sv, outlineCnt)
	}
}
