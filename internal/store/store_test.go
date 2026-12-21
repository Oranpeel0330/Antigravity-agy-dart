package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/pathutil"
)

func openTestDB(t *testing.T) *DB {
	t.Helper()
	p := pathutil.Abs(filepath.Join(t.TempDir(), "context.db"))
	db, err := Open(p, CreateIfMissing, ServerProfile)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestMustExistReturnsErrNoDBWithoutCreatingFile(t *testing.T) {
	p := pathutil.Abs(filepath.Join(t.TempDir(), "nonexistent", "context.db"))
	db, err := Open(p, MustExist, HookProfile)
	if err != ErrNoDB {
		t.Fatalf("expected ErrNoDB, got db=%v err=%v", db, err)
	}
	if _, statErr := os.Stat(string(p)); !os.IsNotExist(statErr) {
		t.Fatalf("MustExist created file or dir: statErr=%v", statErr)
	}
}

func TestSchemaFastPathAndIntegrityCheck(t *testing.T) {
	p := pathutil.Abs(filepath.Join(t.TempDir(), "context.db"))
	db1, err := Open(p, CreateIfMissing, ServerProfile)
	if err != nil {
		t.Fatalf("first Open: %v", err)
	}
	sv, ok, err := GetMeta(db1.Q, KeySchemaVersion())
	if err != nil || !ok || sv != "3" {
		t.Fatalf("schema_version=%q ok=%v err=%v", sv, ok, err)
	}
	res, err := db1.IntegrityCheck()
	if err != nil || res != "ok" {
		t.Fatalf("IntegrityCheck=%q err=%v", res, err)
	}
	_ = db1.Close()

	db2, err := Open(p, MustExist, HookProfile)
	if err != nil {
		t.Fatalf("reopen MustExist: %v", err)
	}
	defer db2.Close()
	if !db2.probeFastPath() {
		t.Fatalf("expected probeFastPath to return true on schema v156")
	}
}

func TestMetaKeyThreeEnvelopesAndCAS(t *testing.T) {
	db := openTestDB(t)
	ctx := context.Background()
	cid := identity.ConvID("conv-123")

	if err := SetMeta(db.Q, KeyIdleBlockedTurn(cid), "1"); err != nil {
		t.Fatalf("SetMeta raw: %v", err)
	}
	gotRaw, ok, err := GetMeta(db.Q, KeyIdleBlockedTurn(cid))
	if err != nil || !ok || gotRaw != "1" {
		t.Fatalf("GetMeta raw=%q ok=%v err=%v", gotRaw, ok, err)
	}

	if err := SetMeta(db.Q, KeyTurnSeq(cid), Timed[int64]{V: 7, Ts: 1700000000123}); err != nil {
		t.Fatalf("SetMeta timed: %v", err)
	}
	gotTimed, ok, err := GetMeta(db.Q, KeyTurnSeq(cid))
	if err != nil || !ok || gotTimed.V != 7 || gotTimed.Ts != 1700000000123 {
		t.Fatalf("GetMeta timed=%+v ok=%v err=%v", gotTimed, ok, err)
	}

	var diskVal string
	if err := db.raw.QueryRow("SELECT value FROM meta WHERE key = ?", KeyTurnSeq(cid).Name()).Scan(&diskVal); err != nil {
		t.Fatalf("raw query timed: %v", err)
	}
	if diskVal != `{"v":"7","ts":1700000000123}` {
		t.Fatalf("unexpected timed disk format: %s", diskVal)
	}

	if err := SetMeta(db.Q, KeyUIAppearance(), UIAppearance{Theme: "mocha", Palette: "macaron"}); err != nil {
		t.Fatalf("SetMeta json: %v", err)
	}
	err = db.Update(ctx, func(tx *Tx) error {
		swapped, err := CompareAndSwapMeta(tx, KeyUIAppearance(), true,
			UIAppearance{Theme: "light", Palette: "macaron"},
			UIAppearance{Theme: "auto", Palette: "sakura"},
		)
		if err != nil {
			return err
		}
		if swapped {
			t.Fatalf("expected CAS mismatch to return false")
		}
		swapped, err = CompareAndSwapMeta(tx, KeyUIAppearance(), true,
			UIAppearance{Theme: "mocha", Palette: "macaron"},
			UIAppearance{Theme: "auto", Palette: "sakura"},
		)
		if err != nil {
			return err
		}
		if !swapped {
			t.Fatalf("expected CAS match to return true")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Update CAS: %v", err)
	}
	ui, ok, err := GetMeta(db.Q, KeyUIAppearance())
	if err != nil || !ok || ui.Theme != "auto" || ui.Palette != "sakura" {
		t.Fatalf("after CAS ui=%+v ok=%v err=%v", ui, ok, err)
	}
}

func TestUpdateLeaseAndActiveLeases(t *testing.T) {
	db := openTestDB(t)
	ctx := context.Background()
	c1 := identity.ConvID("conv-active")
	c2 := identity.ConvID("conv-idle")

	err := db.Update(ctx, func(tx *Tx) error {
		if err := UpdateLease(tx, c1, func(old lease.Lease) (lease.Lease, bool) {
			old.Phase = lease.LLMInflight
			old.UpdatedTs = 1000
			return old, true
		}); err != nil {
			return err
		}
		if err := UpdateLease(tx, c2, func(old lease.Lease) (lease.Lease, bool) {
			old.Phase = lease.Idle
			old.UpdatedTs = 1000
			return old, true
		}); err != nil {
			return err
		}
		return UpdateLease(tx, c1, func(old lease.Lease) (lease.Lease, bool) {
			return old, false
		})
	})
	if err != nil {
		t.Fatalf("UpdateLease: %v", err)
	}

	all, err := AllLeases(db.Q)
	if err != nil || len(all) != 2 {
		t.Fatalf("AllLeases=%d err=%v", len(all), err)
	}
	active, err := ActiveLeases(db.Q)
	if err != nil || len(active) != 1 || active[0].ConvID != c1 {
		t.Fatalf("ActiveLeases=%+v err=%v", active, err)
	}
}

func TestFTSChunkingIndexHybridSearchAndWindow(t *testing.T) {
	db := openTestDB(t)
	intro := strings.Repeat("Architecture overview detail. ", 25)
	md := "# Architecture\n\n" + intro + "\n\n## Storage Layer\n\nSQLite FTS5 Porter and Trigram hybrid search.\n\n```go\n// # not a heading\nfunc Open() {}\n```\n\n## Maintenance\n\nVACUUM and optimize.\n"
	ref1, err := db.IndexContent(IndexInput{
		SessionID: "sess-1",
		Worktree:  "/repo",
		Kind:      "doc",
		Label:     "design.md",
		Content:   md,
		Dedup:     true,
	})
	if err != nil {
		t.Fatalf("IndexContent: %v", err)
	}
	if ref1.Deduplicated || ref1.ChunkCount != 3 {
		t.Fatalf("unexpected ref1: %+v", ref1)
	}

	ref2, err := db.IndexContent(IndexInput{
		SessionID: "sess-1",
		Worktree:  "/repo",
		Kind:      "doc",
		Label:     "design.md",
		Content:   md,
		Dedup:     true,
	})
	if err != nil || !ref2.Deduplicated || ref2.SourceID != ref1.SourceID {
		t.Fatalf("expected dedup hit, got %+v err=%v", ref2, err)
	}

	res, err := db.Search(SearchQuery{
		Queries:   []string{"trigram hybrid"},
		SessionID: "sess-1",
		Scope:     "session",
		Limit:     5,
	})
	if err != nil || len(res.Hits) == 0 {
		t.Fatalf("Search hits=%d err=%v", len(res.Hits), err)
	}
	if !strings.Contains(res.Hits[0].Title, "Storage Layer") {
		t.Fatalf("expected heading breadcrumb in title, got %q", res.Hits[0].Title)
	}

	win, err := db.ChunkWindow(ChunkWindowQuery{
		SourceID:  ref1.SourceID,
		Ord:       res.Hits[0].Ord,
		Around:    1,
		SessionID: "sess-1",
		Scope:     "session",
	})
	if err != nil || win == nil || len(win.Chunks) < 2 {
		t.Fatalf("ChunkWindow=%+v err=%v", win, err)
	}
}

func TestReadsDedupDecayBypassSnapshotsAndGhost(t *testing.T) {
	db := openTestDB(t)
	ctx := context.Background()
	sess := identity.SessionID("sess-r")
	fp := pathutil.Abs(filepath.Join(t.TempDir(), "app.go"))

	step1 := 1
	turn1 := int64(1)
	tok1 := int64(1000)
	if err := db.RecordRead(FileRead{
		SessionID:         sess,
		FilePath:          string(fp),
		StartLine:         1,
		EndLine:           100,
		MtimeMs:           5000,
		FileSize:          2048,
		ByteEst:           2048,
		ReadStep:          &step1,
		ReadTurnSeq:       &turn1,
		ReadContextTokens: &tok1,
	}); err != nil {
		t.Fatalf("RecordRead: %v", err)
	}

	hit, err := db.FindDuplicateRead(ReadKey{
		SessionID: sess, FilePath: fp, StartLine: 10, EndLine: 50, MtimeMs: 5000, FileSize: 2048,
	}, DedupWindow{
		MaxAgeMs: DefaultFileReadMaxAge, CurrentStepIdx: &step1, MaxStepGap: 5,
	})
	if err != nil || hit == nil {
		t.Fatalf("expected duplicate hit, got %+v err=%v", hit, err)
	}

	tokHigh := int64(100000)
	miss, err := db.FindDuplicateRead(ReadKey{
		SessionID: sess, FilePath: fp, StartLine: 10, EndLine: 50, MtimeMs: 5000, FileSize: 2048,
	}, DedupWindow{
		CurrentContextTokens: &tokHigh, MaxDeltaTokens: 20000,
	})
	if err != nil || miss != nil {
		t.Fatalf("expected delta-token decay miss, got %+v err=%v", miss, err)
	}

	if err := db.ArmReadBypass(ReadKey{SessionID: sess, FilePath: fp, StartLine: 1, EndLine: 100}); err != nil {
		t.Fatalf("ArmReadBypass: %v", err)
	}
	armedHit, err := db.FindDuplicateRead(ReadKey{
		SessionID: sess, FilePath: fp, StartLine: 10, EndLine: 50, MtimeMs: 5000, FileSize: 2048,
	}, DedupWindow{
		CurrentContextTokens: &tokHigh, MaxDeltaTokens: 20000,
	})
	if err != nil || armedHit == nil || !armedHit.BypassArmed {
		t.Fatalf("expected armed hit, got %+v err=%v", armedHit, err)
	}

	tooBig := strings.Repeat("x", MaxSnapshotBytes+1)
	resBig, err := db.PutSnapshot(FileSnapshot{SessionID: sess, FilePath: fp, Content: tooBig})
	if err != nil || resBig.Saved || resBig.Reason != "too_large" {
		t.Fatalf("expected too_large rejection, got %+v err=%v", resBig, err)
	}

	for i := 0; i < 5; i++ {
		p := pathutil.Abs(filepath.Join(t.TempDir(), "f", string(rune('a'+i))+".go"))
		res, err := db.PutSnapshot(FileSnapshot{
			SessionID:  sess,
			FilePath:   p,
			Content:    "package main\n",
			UpdatedTs:  int64(1000 + i),
			MaxPerSess: 3,
		})
		if err != nil || !res.Saved {
			t.Fatalf("PutSnapshot %d: %+v err=%v", i, res, err)
		}
	}
	var snapCnt int
	_ = db.raw.QueryRow("SELECT COUNT(*) FROM file_snapshots WHERE session_id = ?", string(sess)).Scan(&snapCnt)
	if snapCnt != 3 {
		t.Fatalf("expected LRU cap 3, got %d", snapCnt)
	}

	err = db.Update(ctx, func(tx *Tx) error {
		seq, err := BumpTurnSeq(tx, identity.ConvID(sess))
		if err != nil || seq != 1 {
			t.Fatalf("BumpTurnSeq=%d err=%v", seq, err)
		}
		minTurn := int64(0)
		return SetCtxTokens(tx, identity.ConvID(sess), 4096, &minTurn)
	})
	if err != nil {
		t.Fatalf("Update turn/ctx: %v", err)
	}

	nowMs := time.Now().UnixMilli()
	if err := db.RecordGhostInterception(GhostInterception{
		SessionID: sess, FilePath: fp, FileSize: 100000, CutoffBytes: 46080, NowMs: nowMs,
	}); err != nil {
		t.Fatalf("RecordGhostInterception: %v", err)
	}
	if _, err := db.UpdateGhostRecall(sess, fp, 40000, nowMs+1000); err != nil {
		t.Fatalf("UpdateGhostRecall 1: %v", err)
	}
	if _, err := db.UpdateGhostRecall(sess, fp, 40000, nowMs+2000); err != nil {
		t.Fatalf("UpdateGhostRecall 2: %v", err)
	}
	gs, err := db.GhostStats(sess, 0)
	if err != nil || gs.TotalBlocked != 1 || gs.GhostRecalls != 1 || gs.EvictionEfficiency != 0 {
		t.Fatalf("GhostStats=%+v err=%v", gs, err)
	}
}

func TestCheckpointsOutlinesRepoCacheAndPurgePreservesUI(t *testing.T) {
	db := openTestDB(t)
	ctx := context.Background()
	sess := identity.SessionID("sess-cp")

	cp, err := db.RecordModifiedFile(sess, []string{"/repo/a.go", "/repo/b.go"}, "/repo", "apply_edits")
	if err != nil || cp.ModifiedFileCount != 2 || cp.ModifiedFiles[0] != "b.go" {
		t.Fatalf("RecordModifiedFile=%+v err=%v", cp, err)
	}
	code := 0
	cp, err = db.RecordVerification(sess, Verification{Kind: "test", Command: "go test ./...", ExitCode: &code})
	if err != nil || cp.LastTest == nil || !cp.LastTest.OK {
		t.Fatalf("RecordVerification=%+v err=%v", cp, err)
	}

	op := pathutil.Abs("/repo/a.go")
	st := FileStat{MtimeMs: 12345, FileSize: 500}
	ok, err := db.PutOutline(op, st, 25, []byte(`[{"name":"Main"}]`), 512)
	if err != nil || !ok {
		t.Fatalf("PutOutline ok=%v err=%v", ok, err)
	}
	cached, lc, hit := db.GetOutline(op, st, "")
	if !hit || lc != 25 || string(cached) != `[{"name":"Main"}]` {
		t.Fatalf("GetOutline hit=%v lc=%d cached=%s", hit, lc, string(cached))
	}

	ws := pathutil.Abs("/repo")
	if err := db.PutRepoCache(ws, "sha1", "hotspots", `{"ok":true}`); err != nil {
		t.Fatalf("PutRepoCache: %v", err)
	}
	if payload, ok, err := db.GetRepoCache(ws, "sha1", "hotspots", 60_000); err != nil || !ok || payload == "" {
		t.Fatalf("GetRepoCache ok=%v payload=%q err=%v", ok, payload, err)
	}

	if _, err := db.RecordEvent(Event{
		SessionID: sess, Worktree: "/repo", Kind: "cli_filter", Tool: "run_command",
		OK: true, Bytes: 10000, ReturnedBytes: 500,
	}); err != nil {
		t.Fatalf("RecordEvent: %v", err)
	}
	stats, err := db.Stats(sess, 0)
	if err != nil || stats.Calls != 1 || stats.KeptOutBytes != 9500 {
		t.Fatalf("Stats=%+v err=%v", stats, err)
	}
	roi, err := db.FeatureROI(sess, 0)
	if err != nil || roi.Features["cli_filter"].Calls != 1 {
		t.Fatalf("FeatureROI=%+v err=%v", roi, err)
	}

	if err := SetMeta(db.Q, KeyUIAppearance(), UIAppearance{Theme: "mocha", Palette: "unit00"}); err != nil {
		t.Fatalf("SetMeta ui:appearance: %v", err)
	}
	if err := SetMeta(db.Q, KeyWatchdogLease(identity.ConvID(sess)), lease.Lease{V: 1, Phase: lease.LLMInflight}); err != nil {
		t.Fatalf("SetMeta lease: %v", err)
	}
	if _, err := db.Purge(PurgeSpec{Scope: PurgeSession, SessionID: sess}); err != nil {
		t.Fatalf("Purge session: %v", err)
	}
	if _, ok, _ := GetMeta(db.Q, KeyWatchdogLease(identity.ConvID(sess))); ok {
		t.Fatalf("expected watchdog_lease to be purged")
	}
	if ui, ok, _ := GetMeta(db.Q, KeyUIAppearance()); !ok || ui.Theme != "mocha" {
		t.Fatalf("expected ui:appearance to be preserved after session purge, got %+v ok=%v", ui, ok)
	}
	if _, err := db.Purge(PurgeSpec{Scope: PurgeAll}); err != nil {
		t.Fatalf("Purge all: %v", err)
	}
	if ui, ok, _ := GetMeta(db.Q, KeyUIAppearance()); !ok || ui.Palette != "unit00" {
		t.Fatalf("expected ui:appearance to be preserved after PurgeAll, got %+v ok=%v", ui, ok)
	}

	mres, err := db.Maintain(ctx, Maintenance{OptimizeFTS: true, FullOptimize: true, Vacuum: true, WALCheckpoint: true})
	if err != nil || !mres.OK || !mres.Vacuumed || !mres.FTSOptimized {
		t.Fatalf("Maintain=%+v err=%v", mres, err)
	}
}

func TestUpdateOnceFailsFastWhenLocked(t *testing.T) {
	p := pathutil.Abs(filepath.Join(t.TempDir(), "lock.db"))
	db1, err := Open(p, CreateIfMissing, HookProfile)
	if err != nil {
		t.Fatalf("Open db1: %v", err)
	}
	defer db1.Close()

	db2, err := Open(p, MustExist, HookProfile)
	if err != nil {
		t.Fatalf("Open db2: %v", err)
	}
	defer db2.Close()

	conn1, err := db1.raw.Conn(context.Background())
	if err != nil {
		t.Fatalf("db1.raw.Conn: %v", err)
	}
	defer conn1.Close()
	if _, err := conn1.ExecContext(context.Background(), "BEGIN IMMEDIATE"); err != nil {
		t.Fatalf("BEGIN IMMEDIATE: %v", err)
	}
	defer func() { _, _ = conn1.ExecContext(context.Background(), "ROLLBACK") }()

	err = db2.UpdateOnce(context.Background(), func(tx *Tx) error {
		return SetMeta(tx.Q, KeyIdleBlockedTurn("c1"), "1")
	})
	if err == nil || !isBusyError(err) {
		t.Fatalf("expected SQLITE_BUSY error from UpdateOnce, got %v", err)
	}
}

func TestIndexContentMultiChunkParity(t *testing.T) {
	db := openTestDB(t)
	var userVer int
	if err := db.raw.QueryRow("PRAGMA user_version").Scan(&userVer); err != nil || userVer != CurrentSchemaUserVersion {
		t.Fatalf("user_version=%d err=%v, want %d", userVer, err, CurrentSchemaUserVersion)
	}

	const numChunks = 72
	isMD := true
	var b strings.Builder
	filler := strings.Repeat("filler payload line for chunk boundary splitting.\n", 20)
	for i := 0; i < numChunks; i++ {
		fmt.Fprintf(&b, "## Section %02d\n\nuniqtkn_%02d sub_tri_token_%02d\n\n%s\n", i, i, i, filler)
	}
	content := b.String()
	wantSum := sha256.Sum256([]byte(content))
	wantHash := hex.EncodeToString(wantSum[:])

	ref, err := db.IndexContent(IndexInput{
		SessionID:  "sess-multi",
		Worktree:   "/repo",
		Kind:       "doc",
		Label:      "large.md",
		Content:    content,
		IsMarkdown: &isMD,
		Dedup:      true,
	})
	if err != nil {
		t.Fatalf("IndexContent: %v", err)
	}
	if ref.ChunkCount <= 64 {
		t.Fatalf("expected >64 chunks, got %d", ref.ChunkCount)
	}
	if ref.BytesTotal != len(content) {
		t.Fatalf("BytesTotal=%d, want %d", ref.BytesTotal, len(content))
	}
	if ref.ContentHash != wantHash {
		t.Fatalf("ContentHash=%q, want %q", ref.ContentHash, wantHash)
	}
	if ref.Deduplicated {
		t.Fatal("expected initial index not deduplicated")
	}

	var porterRows, triRows int
	if err := db.raw.QueryRow("SELECT COUNT(*) FROM chunks WHERE source_id = ?", ref.SourceID).Scan(&porterRows); err != nil {
		t.Fatal(err)
	}
	if err := db.raw.QueryRow("SELECT COUNT(*) FROM chunks_tri WHERE source_id = ?", ref.SourceID).Scan(&triRows); err != nil {
		t.Fatal(err)
	}
	if porterRows != ref.ChunkCount || triRows != ref.ChunkCount {
		t.Fatalf("row count mismatch: porter=%d tri=%d want=%d", porterRows, triRows, ref.ChunkCount)
	}

	dedupRef, err := db.IndexContent(IndexInput{
		SessionID:  "sess-multi",
		Worktree:   "/repo",
		Kind:       "doc",
		Label:      "large.md",
		Content:    content,
		IsMarkdown: &isMD,
		Dedup:      true,
	})
	if err != nil || !dedupRef.Deduplicated || dedupRef.SourceID != ref.SourceID {
		t.Fatalf("expected dedup hit for %s, got %+v err=%v", ref.SourceID, dedupRef, err)
	}

	for _, idx := range []int{0, 36, numChunks - 1} {
		qPorter := fmt.Sprintf("uniqtkn_%02d", idx)
		res, err := db.Search(SearchQuery{
			Queries:   []string{qPorter},
			SessionID: "sess-multi",
			Scope:     "session",
			Limit:     5,
		})
		if err != nil || len(res.Hits) == 0 {
			t.Fatalf("porter search %q failed: hits=%d err=%v", qPorter, len(res.Hits), err)
		}
		if !strings.Contains(res.Hits[0].Title, fmt.Sprintf("Section %02d", idx)) {
			t.Fatalf("porter hit title=%q missing Section %02d", res.Hits[0].Title, idx)
		}

		qTri := fmt.Sprintf("tri_token_%02d", idx)
		triRes, err := db.Search(SearchQuery{
			Queries:   []string{qTri},
			SessionID: "sess-multi",
			Scope:     "session",
			Limit:     5,
		})
		if err != nil || len(triRes.Hits) == 0 {
			t.Fatalf("trigram search %q failed: hits=%d err=%v", qTri, len(triRes.Hits), err)
		}
		if !strings.Contains(triRes.Hits[0].Snippet, qTri) {
			t.Fatalf("trigram hit snippet=%q missing %q", triRes.Hits[0].Snippet, qTri)
		}

		if idx == 36 {
			win, err := db.ChunkWindow(ChunkWindowQuery{
				SourceID:  ref.SourceID,
				Ord:       res.Hits[0].Ord,
				Around:    1,
				SessionID: "sess-multi",
				Scope:     "session",
			})
			if err != nil || win == nil || len(win.Chunks) != 3 {
				t.Fatalf("ChunkWindow around middle chunk: win=%+v err=%v", win, err)
			}
		}
	}

	replacedRef, err := db.IndexContent(IndexInput{
		SessionID:  "sess-multi",
		Worktree:   "/repo",
		Kind:       "doc",
		Label:      "large.md",
		Content:    "# Replaced\n\nreplacement_sentinel_999\n",
		SourceID:   ref.SourceID,
		IsMarkdown: &isMD,
	})
	if err != nil || replacedRef.ChunkCount != 1 {
		t.Fatalf("replace IndexContent=%+v err=%v", replacedRef, err)
	}
	oldRes, err := db.Search(SearchQuery{Queries: []string{"uniqtkn_36"}, SessionID: "sess-multi", Scope: "session"})
	if err != nil || len(oldRes.Hits) != 0 {
		t.Fatalf("expected old chunk removed after replace, got hits=%d err=%v", len(oldRes.Hits), err)
	}
	newRes, err := db.Search(SearchQuery{Queries: []string{"replacement_sentinel_999"}, SessionID: "sess-multi", Scope: "session"})
	if err != nil || len(newRes.Hits) != 1 {
		t.Fatalf("expected new chunk found after replace, got hits=%d err=%v", len(newRes.Hits), err)
	}
}
