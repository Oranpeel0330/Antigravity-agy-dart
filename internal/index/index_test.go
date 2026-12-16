package index

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/pathutil"
)

func absPath(t *testing.T, p string) pathutil.Abs {
	t.Helper()
	a, err := pathutil.Resolve("", p)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestPoolLRUEvictionAndSnapshotRoundTrip(t *testing.T) {
	pool := NewPool(2, 48*1024*1024)
	mk := func(name string) pathutil.Abs {
		d := filepath.Join(t.TempDir(), name)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "a.js"), []byte("export const tok_"+name+" = 1;\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return absPath(t, d)
	}
	d1, d2, d3 := mk("one"), mk("two"), mk("three")
	if _, err := pool.GetOrBuild(d1); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.GetOrBuild(d2); err != nil {
		t.Fatal(err)
	}
	if pool.Get(d1) == nil {
		t.Fatal("d1 missing")
	}
	if _, err := pool.GetOrBuild(d3); err != nil {
		t.Fatal(err)
	}
	if pool.Get(d1) == nil || pool.Get(d3) == nil || pool.Get(d2) != nil {
		t.Fatalf("LRU eviction failed: d1=%v d2=%v d3=%v", pool.Get(d1) != nil, pool.Get(d2) != nil, pool.Get(d3) != nil)
	}

	badSnap := filepath.Join(t.TempDir(), "bad.snap")
	if err := os.WriteFile(badSnap, []byte("BADMAGIC1234"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(badSnap, d1, DefaultFullBudgetBytes); err == nil {
		t.Fatal("expected error on corrupt snapshot magic")
	}

	goodSnap := filepath.Join(t.TempDir(), "good.snap")
	if err := pool.Get(d1).SaveSnapshot(goodSnap); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(goodSnap, d3, DefaultFullBudgetBytes); err == nil {
		t.Fatal("expected error on snapshot root mismatch")
	}

	restored, err := LoadSnapshot(goodSnap, d1, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot round-trip failed: %v", err)
	}
	if restored.Mode() != ModeTrigramOnly {
		t.Fatalf("expected trigram-only mode on snapshot restore, got %q", restored.Mode())
	}
	cands, ok := restored.LookupCandidates("tok_one", true)
	if !ok || len(cands) != 1 {
		t.Fatalf("expected 1 candidate on restored snapshot, got ok=%v cands=%v", ok, cands)
	}
	rec, data, fresh := restored.ReadFreshContent(int(cands[0]))
	if !fresh || rec.RelPosix != "a.js" || !strings.Contains(string(data), "tok_one") {
		t.Fatalf("ReadFreshContent failed on restored snapshot: fresh=%v rec=%+v", fresh, rec)
	}

	asciiOnlySnap := filepath.Join(t.TempDir(), "ascii.snap")
	dirMixed := t.TempDir()
	if err := os.WriteFile(filepath.Join(dirMixed, "ascii.txt"), []byte("plain ascii content\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dirMixed, "utf8.txt"), []byte("kelvin café\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	wsMixed, err := BuildWorkspace(absPath(t, dirMixed), DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	if err := wsMixed.SaveSnapshot(asciiOnlySnap); err != nil {
		t.Fatal(err)
	}
	restoredMixed, err := LoadSnapshot(asciiOnlySnap, absPath(t, dirMixed), DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	snaps := restoredMixed.FilesSnapshot()
	if len(snaps) != 2 || snaps[0].HasNonASCII || !snaps[1].HasNonASCII {
		t.Fatalf("unexpected HasNonASCII flags after snapshot restore: %+v", snaps)
	}
	ciCands, ciOK := restoredMixed.LookupCandidates("unmatched_trigram", false)
	if !ciOK || len(ciCands) != 1 || snaps[ciCands[0]].RelPosix != "utf8.txt" {
		t.Fatalf("expected only utf8.txt as non-ASCII fallback candidate, got ok=%v cands=%v", ciOK, ciCands)
	}
}

func TestPoolGetOrBuildSingleflight(t *testing.T) {
	pool := NewPool(4, 48*1024*1024)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "s.js"), []byte("export const sf = 1;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)
	const n = 8
	results := make(chan *Workspace, n)
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		go func() {
			ws, err := pool.GetOrBuild(root)
			if err != nil {
				errs <- err
				return
			}
			results <- ws
		}()
	}
	var first *Workspace
	for i := 0; i < n; i++ {
		select {
		case err := <-errs:
			t.Fatalf("GetOrBuild error: %v", err)
		case ws := <-results:
			if ws == nil {
				t.Fatal("nil workspace")
			}
			if first == nil {
				first = ws
			} else if ws != first {
				t.Fatal("concurrent GetOrBuild did not coalesce onto singleflight workspace")
			}
		}
	}
}

func TestPoolInvalidateQueuedDuringInflightBuild(t *testing.T) {
	pool := NewPool(4, 48*1024*1024)
	dir := t.TempDir()
	for i := 0; i < 300; i++ {
		sub := filepath.Join(dir, "d"+string(rune('0'+(i%10))))
		_ = os.MkdirAll(sub, 0o755)
		p := filepath.Join(sub, "file_"+string(rune('a'+(i/26)%26))+string(rune('a'+i%26))+".js")
		if err := os.WriteFile(p, []byte("export const filler = 1;\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root := absPath(t, dir)
	pool.Warm(root)
	created := absPath(t, filepath.Join(dir, "created_mid_build.js"))
	if err := os.WriteFile(string(created), []byte("export const MidBuildSentinelToken = 777;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := pool.Invalidate(root, []pathutil.Abs{created}); err != nil {
		t.Fatal(err)
	}
	ws, err := pool.GetOrBuild(root)
	if err != nil || ws == nil {
		t.Fatalf("GetOrBuild failed: %v", err)
	}
	cands, ok := ws.LookupCandidates("MidBuildSentinelToken", true)
	if !ok || len(cands) != 1 {
		t.Fatalf("created file invalidated mid-build was dropped: ok=%v cands=%v", ok, cands)
	}
}

func TestFullVsTrigramOnlyTieringAndEnvBudget(t *testing.T) {
	dir := t.TempDir()
	payload := strings.Repeat("alpha beta gamma delta\n", 100)
	if err := os.WriteFile(filepath.Join(dir, "big.txt"), []byte(payload), 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)

	wsFull, err := BuildWorkspace(root, 64*1024)
	if err != nil {
		t.Fatal(err)
	}
	if wsFull.Mode() != ModeFull {
		t.Fatalf("expected ModeFull, got %q", wsFull.Mode())
	}
	if snaps := wsFull.FilesSnapshot(); len(snaps) != 1 || snaps[0].Content == nil {
		t.Fatalf("expected cached content in ModeFull")
	}

	wsTri, err := BuildWorkspace(root, 512)
	if err != nil {
		t.Fatal(err)
	}
	if wsTri.Mode() != ModeTrigramOnly {
		t.Fatalf("expected ModeTrigramOnly, got %q", wsTri.Mode())
	}
	if snaps := wsTri.FilesSnapshot(); len(snaps) != 1 || snaps[0].Content != nil {
		t.Fatalf("expected nil Content in ModeTrigramOnly")
	}
	_, data, ok := wsTri.ReadFreshContent(0)
	if !ok || len(data) != len(payload) {
		t.Fatalf("ReadFreshContent in ModeTrigramOnly failed: ok=%v len=%d", ok, len(data))
	}

	t.Setenv("AGY_FAST_FULL_BUDGET_MIB", "2")
	if got := DefaultBudgetFromEnv(); got != 2*1024*1024 {
		t.Fatalf("DefaultBudgetFromEnv() = %d, want %d", got, 2*1024*1024)
	}
}

func TestIgnoreFileInvalidationReloadsMatcherAndRebuilds(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "gen")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\nfunc keepToken() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "out.go"), []byte("package gen\nfunc ignoredLaterToken() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	pool := NewPool(4, 48*1024*1024)
	root := absPath(t, dir)
	ws, err := pool.GetOrBuild(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := ws.LookupByRel("gen/out.go"); !ok {
		t.Fatal("expected gen/out.go to be indexed initially")
	}

	gi := filepath.Join(dir, ".gitignore")
	if err := os.WriteFile(gi, []byte("gen/\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := pool.Invalidate(root, []pathutil.Abs{absPath(t, gi)}); err != nil {
		t.Fatal(err)
	}
	if _, ok := ws.LookupByRel("gen/out.go"); ok {
		t.Fatal("expected gen/out.go to be excluded after .gitignore invalidation")
	}
	if _, ok := ws.LookupByRel("main.go"); !ok {
		t.Fatal("expected main.go to remain indexed")
	}
}

func TestUnicodeFoldingLookupCandidates(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "uni.txt"), []byte("var \u212aelvin = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "plain.txt"), []byte("var plain = 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ws, err := BuildWorkspace(absPath(t, dir), 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	cands, ok := ws.LookupCandidates("kelvin", false)
	if !ok {
		t.Fatal("expected candidate lookup to succeed")
	}
	foundUni := false
	for _, fid := range cands {
		rec, _, _ := ws.ReadFreshContent(int(fid))
		if rec.RelPosix == "uni.txt" {
			foundUni = true
		}
	}
	if !foundUni {
		t.Fatal("expected non-ASCII file to be included in case-insensitive ASCII candidate set")
	}
}

func TestSyncSkipsUnchangedBinaries(t *testing.T) {
	dir := t.TempDir()
	binPayload := []byte{0x00, 0x01, 0x02, 0x03, 0x7f, 0x45, 0x4c, 0x46, 0x00, 0xff, 0xfe, 0x00, 0x10, 0x20, 0x30, 0x40}
	for i := 0; i < 3000; i++ {
		name := fmt.Sprintf("bin_%04d.bin", i)
		if err := os.WriteFile(filepath.Join(dir, name), binPayload, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 10; i++ {
		name := fmt.Sprintf("txt_%02d.txt", i)
		if err := os.WriteFile(filepath.Join(dir, name), []byte(fmt.Sprintf("hello text %d\n", i)), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	root := absPath(t, dir)
	t0 := time.Now()
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	buildDur := time.Since(t0)
	if err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 1 {
		t.Fatalf("expected initial generation 1, got %d", ws.Generation())
	}
	if ws.buildFileReads != 3010 {
		t.Fatalf("expected BuildWorkspace to read all 3010 files once, got %d", ws.buildFileReads)
	}
	if gotSkipped := len(ws.skippedBinary); gotSkipped != 3000 {
		t.Fatalf("expected 3000 skipped binaries recorded, got %d", gotSkipped)
	}

	t1 := time.Now()
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	sync1Dur := time.Since(t1)
	if ws.Generation() != 1 {
		t.Fatalf("expected generation to stay 1 after no-op Sync, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 0 {
		t.Fatalf("expected 0 file reads on first no-op Sync, got %d", reads)
	}

	t2 := time.Now()
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	sync2Dur := time.Since(t2)
	if ws.Generation() != 1 {
		t.Fatalf("expected generation to stay 1 after second no-op Sync, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 0 {
		t.Fatalf("expected 0 file reads on second no-op Sync, got %d", reads)
	}
	t.Logf("build=%v sync1=%v sync2=%v buildReads=%d syncReads=%d", buildDur, sync1Dur, sync2Dur, ws.buildFileReads, ws.syncFileReads.Load())

	targetBin := filepath.Join(dir, "bin_0000.bin")
	if err := os.WriteFile(targetBin, []byte("converted text CONVERTED_BIN_TOKEN\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 2 {
		t.Fatalf("expected generation 2 after binary-to-text conversion, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 1 {
		t.Fatalf("expected exactly 1 file read after converting 1 binary, got %d", reads)
	}
	if gotSkipped := len(ws.skippedBinary); gotSkipped != 2999 {
		t.Fatalf("expected 2999 remaining skipped binaries, got %d", gotSkipped)
	}
	if _, ok := ws.LookupByRel("bin_0000.bin"); !ok {
		t.Fatal("expected converted bin_0000.bin to be indexed")
	}
	cands, ok := ws.LookupCandidates("CONVERTED_BIN_TOKEN", true)
	if !ok || len(cands) != 1 {
		t.Fatalf("expected 1 candidate for CONVERTED_BIN_TOKEN, got ok=%v cands=%v", ok, cands)
	}

	if err := os.Remove(filepath.Join(dir, "bin_0001.bin")); err != nil {
		t.Fatal(err)
	}
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 3 {
		t.Fatalf("expected generation 3 after deleting skipped binary, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 1 {
		t.Fatalf("expected 0 additional file reads after deleting skipped binary, got total %d", reads)
	}
	if gotSkipped := len(ws.skippedBinary); gotSkipped != 2998 {
		t.Fatalf("expected 2998 remaining skipped binaries, got %d", gotSkipped)
	}
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 3 {
		t.Fatalf("expected generation to remain 3, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 1 {
		t.Fatalf("expected no additional file reads on trailing no-op Sync, got total %d", reads)
	}
}

func TestWorkspaceIDMonotonicAcrossRebuildsAndSnapshots(t *testing.T) {
	pool := NewPool(1, 48*1024*1024)
	mk := func(name string) pathutil.Abs {
		d := filepath.Join(t.TempDir(), name)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "a.txt"), []byte("hello "+name+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return absPath(t, d)
	}

	d1 := mk("first")
	d2 := mk("second")

	ws1, err := pool.GetOrBuild(d1)
	if err != nil {
		t.Fatal(err)
	}
	if ws1.ID() == 0 || ws1.Generation() != 1 || pool.Revision(d1) != 1 {
		t.Fatalf("unexpected initial ws1 identity: id=%d gen=%d rev=%d", ws1.ID(), ws1.Generation(), pool.Revision(d1))
	}

	// Evict d1 by building d2 in a 1-slot pool, then rebuild d1.
	ws2, err := pool.GetOrBuild(d2)
	if err != nil {
		t.Fatal(err)
	}
	if ws2.ID() <= ws1.ID() {
		t.Fatalf("expected strictly increasing ID: ws2.ID()=%d <= ws1.ID()=%d", ws2.ID(), ws1.ID())
	}
	if pool.Get(d1) != nil {
		t.Fatal("expected d1 to be evicted from 1-slot pool")
	}
	if pool.Revision(d1) != 2 {
		t.Fatalf("expected d1 revision 2 after eviction, got %d", pool.Revision(d1))
	}

	ws1Rebuilt, err := pool.GetOrBuild(d1)
	if err != nil {
		t.Fatal(err)
	}
	if ws1Rebuilt.ID() <= ws2.ID() || ws1Rebuilt.Generation() != 1 || pool.Revision(d1) != 3 {
		t.Fatalf("expected fresh monotonic ID, generation=1, rev=3 after rebuild: id=%d (ws2=%d) gen=%d rev=%d", ws1Rebuilt.ID(), ws2.ID(), ws1Rebuilt.Generation(), pool.Revision(d1))
	}

	snapPath := filepath.Join(t.TempDir(), "ws.snap")
	if err := ws1Rebuilt.SaveSnapshot(snapPath); err != nil {
		t.Fatal(err)
	}
	restored, err := LoadSnapshot(snapPath, d1, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	if restored.ID() <= ws1Rebuilt.ID() {
		t.Fatalf("expected snapshot workspace to receive fresh monotonic ID: restored=%d <= rebuilt=%d", restored.ID(), ws1Rebuilt.ID())
	}
}

func TestWalkWorkspaceFilesCtxBudgets(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 10; i++ {
		sub := filepath.Join(dir, fmt.Sprintf("d%02d", i))
		if err := os.MkdirAll(sub, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(sub, "f.txt"), []byte("hello\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	root := absPath(t, dir)
	resDirCap, err := WalkWorkspaceFilesCtx(context.Background(), root, false, WalkOptions{MaxDirs: 4})
	if err != nil {
		t.Fatalf("WalkWorkspaceFilesCtx maxDirs failed: %v", err)
	}
	if !resDirCap.Truncated {
		t.Fatalf("expected Truncated=true when MaxDirs=4 on 11-dir tree")
	}
	if len(resDirCap.Files) == 0 || len(resDirCap.Files) >= 10 {
		t.Fatalf("expected non-empty partial sorted prefix under MaxDirs=4, got %v", resDirCap.Files)
	}

	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	resTimeout, err := WalkWorkspaceFilesCtx(canceledCtx, root, false, WalkOptions{})
	if err != nil {
		t.Fatalf("WalkWorkspaceFilesCtx canceled ctx failed: %v", err)
	}
	if !resTimeout.Truncated {
		t.Fatalf("expected Truncated=true on canceled context")
	}
}

func TestWorkspaceSyncKeepsAgentsDirStableAndNarrowsCJKFoldCandidates(t *testing.T) {
	dir := t.TempDir()
	agentsDir := filepath.Join(dir, ".agents", "skills", "demo")
	if err := os.MkdirAll(agentsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agentsDir, "SKILL.md"), []byte("# 技能說明\nHandleHook rule\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cjk_unrelated.txt"), []byte("這是一份無關的中文檔案\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "kelvin.txt"), []byte("temp \u212aelvin_token\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	ws, err := BuildWorkspace(absPath(t, dir), 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := ws.LookupByRel(".agents/skills/demo/SKILL.md"); !ok {
		t.Fatal("expected .agents/skills/demo/SKILL.md to be indexed")
	}

	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 1 {
		t.Fatalf("expected no-op Sync to keep generation=1 with .agents/ files, got %d", ws.Generation())
	}
	if reads := ws.syncFileReads.Load(); reads != 0 {
		t.Fatalf("expected 0 file reads on no-op Sync with .agents/ files, got %d", reads)
	}

	cands, ok := ws.LookupCandidates("HandleHook", false)
	if !ok {
		t.Fatal("expected trigram candidates for HandleHook")
	}
	files := ws.FilesSnapshot()
	for _, fid := range cands {
		if files[fid].RelPosix == "cjk_unrelated.txt" {
			t.Fatalf("unrelated CJK file should not be dragged into ASCII case-insensitive candidates")
		}
	}

	kelvinCands, ok := ws.LookupCandidates("kelvin_token", false)
	if !ok {
		t.Fatal("expected trigram candidates for kelvin_token")
	}
	foundKelvin := false
	for _, fid := range kelvinCands {
		if files[fid].RelPosix == "kelvin.txt" {
			foundKelvin = true
		}
	}
	if !foundKelvin {
		t.Fatalf("expected kelvin.txt (U+212A) to remain in case-insensitive candidates")
	}

	newSkill := filepath.Join(agentsDir, "NEW.md")
	if err := os.WriteFile(newSkill, []byte("brand new agents skill token NEW_AGENT_TOKEN\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 2 {
		t.Fatalf("expected Sync to discover new file under .agents/ and bump generation to 2, got %d", ws.Generation())
	}
	if _, ok := ws.LookupByRel(".agents/skills/demo/NEW.md"); !ok {
		t.Fatal("expected Sync to index newly created file under .agents/")
	}
}

func TestPoolSnapshotPersistenceAndWaitBrief(t *testing.T) {
	dir := t.TempDir()
	snapDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "alpha.go"), []byte("package p\nconst SnapMarkerOne = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)

	p1 := NewPool(2, DefaultFullBudgetBytes)
	p1.SetSnapshotDir(snapDir)
	ws1 := p1.WaitBrief(root, 2*time.Second)
	if ws1 == nil {
		t.Fatal("expected WaitBrief to return freshly built workspace")
	}

	snapFile := snapshotPathForKey(snapDir, NormalizeRoot(root))
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(snapFile); err == nil {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if _, err := os.Stat(snapFile); err != nil {
		t.Fatalf("expected Pool to persist snapshot at %s: %v", snapFile, err)
	}
	p1.Close()

	// Offline edit before restarting Pool.
	if err := os.WriteFile(filepath.Join(dir, "beta.go"), []byte("package p\nconst SnapMarkerTwo = 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	p2 := NewPool(2, DefaultFullBudgetBytes)
	p2.SetSnapshotDir(snapDir)
	defer p2.Close()
	ws2 := p2.WaitBrief(root, 2*time.Second)
	if ws2 == nil {
		t.Fatal("expected second Pool to load snapshot via WaitBrief")
	}
	if _, ok := ws2.LookupByRel("alpha.go"); !ok {
		t.Fatal("expected reloaded workspace to contain alpha.go")
	}
	if _, ok := ws2.LookupByRel("beta.go"); !ok {
		t.Fatal("expected reloaded workspace Sync to pick up offline beta.go")
	}
}

func buildTestV2Snapshot(root string, files []struct {
	rel     string
	size    int64
	modTime int64
	flags   uint8
}, postings map[uint32][]uint32) []byte {
	var b []byte
	b = append(b, "AGYFST02"...)
	b = binary.LittleEndian.AppendUint32(b, uint32(len(root)))
	b = append(b, root...)
	b = binary.LittleEndian.AppendUint32(b, uint32(len(files)))
	for _, f := range files {
		b = binary.LittleEndian.AppendUint32(b, uint32(len(f.rel)))
		b = append(b, f.rel...)
		b = binary.LittleEndian.AppendUint64(b, uint64(f.size))
		b = binary.LittleEndian.AppendUint64(b, uint64(f.modTime))
		b = append(b, f.flags)
	}
	b = binary.LittleEndian.AppendUint32(b, uint32(len(postings)))
	for tri, fids := range postings {
		b = binary.LittleEndian.AppendUint32(b, tri)
		b = binary.LittleEndian.AppendUint32(b, uint32(len(fids)))
		for _, fid := range fids {
			b = binary.LittleEndian.AppendUint32(b, fid)
		}
	}
	return b
}

func TestSnapshotCorruptAndTruncatedRejectedCleanly(t *testing.T) {
	dir := t.TempDir()
	aPath := filepath.Join(dir, "a.go")
	if err := os.WriteFile(aPath, []byte("package p\nconst ValidSnapTok = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	binPath := filepath.Join(dir, "img.bin")
	if err := os.WriteFile(binPath, []byte{0x00, 0x01, 0x02, 0xff, 0x00, 0xfe}, 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	goodSnap := filepath.Join(t.TempDir(), "good.agyfst")
	if err := ws.SaveSnapshot(goodSnap); err != nil {
		t.Fatal(err)
	}
	goodBytes, err := os.ReadFile(goodSnap)
	if err != nil {
		t.Fatal(err)
	}

	writeAndExpectErr := func(name string, payload []byte) {
		t.Helper()
		p := filepath.Join(t.TempDir(), name+".agyfst")
		if err := os.WriteFile(p, payload, 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadSnapshot(p, root, DefaultFullBudgetBytes); err == nil {
			t.Fatalf("case %s: expected error, got nil", name)
		}
	}

	writeAndExpectErr("empty", nil)
	writeAndExpectErr("short_magic", []byte("AGY"))
	writeAndExpectErr("bad_magic", []byte("AGYFST9900000000"))

	// Every prefix truncation of a valid snapshot must return an error without panicking.
	for _, cut := range []int{8, 10, 12, len(goodBytes) / 4, len(goodBytes) / 2, len(goodBytes) - 1} {
		if cut > 0 && cut < len(goodBytes) {
			writeAndExpectErr(fmt.Sprintf("trunc_%d", cut), goodBytes[:cut])
		}
	}

	// Excessive fileCount.
	var badFileCount []byte
	badFileCount = append(badFileCount, "AGYFST02"...)
	badFileCount = binary.LittleEndian.AppendUint32(badFileCount, uint32(len(root)))
	badFileCount = append(badFileCount, string(root)...)
	badFileCount = binary.LittleEndian.AppendUint32(badFileCount, 500001)
	writeAndExpectErr("excessive_file_count", badFileCount)

	// Excessive triCount.
	var badTriCount []byte
	badTriCount = append(badTriCount, "AGYFST02"...)
	badTriCount = binary.LittleEndian.AppendUint32(badTriCount, uint32(len(root)))
	badTriCount = append(badTriCount, string(root)...)
	badTriCount = binary.LittleEndian.AppendUint32(badTriCount, 0)
	badTriCount = binary.LittleEndian.AppendUint32(badTriCount, 2000001)
	writeAndExpectErr("excessive_tri_count", badTriCount)

	// fid out of range.
	outOfRange := buildTestV2Snapshot(string(root), []struct {
		rel     string
		size    int64
		modTime int64
		flags   uint8
	}{{rel: "a.go", size: 32, modTime: 1}}, map[uint32][]uint32{
		uint32('v')<<16 | uint32('a')<<8 | uint32('l'): {1},
	})
	writeAndExpectErr("fid_out_of_range", outOfRange)

	// Posting list length exceeds fileCount.
	tooManyPostings := buildTestV2Snapshot(string(root), []struct {
		rel     string
		size    int64
		modTime int64
		flags   uint8
	}{{rel: "a.go", size: 32, modTime: 1}}, map[uint32][]uint32{
		uint32('v')<<16 | uint32('a')<<8 | uint32('l'): {0, 0},
	})
	writeAndExpectErr("posting_len_gt_filecount", tooManyPostings)

	// Path traversal in relative path.
	traversal := buildTestV2Snapshot(string(root), []struct {
		rel     string
		size    int64
		modTime int64
		flags   uint8
	}{{rel: "../escape.go", size: 10, modTime: 1}}, nil)
	writeAndExpectErr("path_traversal", traversal)

	// V3 totalPostings mismatch (header declares 2 postings but only 1 exists).
	var badV3Total []byte
	badV3Total = append(badV3Total, snapshotMagic...)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, uint32(len(root)))
	badV3Total = append(badV3Total, string(root)...)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, 1)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, uint32(len("a.go")))
	badV3Total = append(badV3Total, "a.go"...)
	badV3Total = binary.LittleEndian.AppendUint64(badV3Total, 10)
	badV3Total = binary.LittleEndian.AppendUint64(badV3Total, 1)
	badV3Total = append(badV3Total, 0)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, 1)
	badV3Total = binary.LittleEndian.AppendUint64(badV3Total, 2)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, uint32('v')<<16|uint32('a')<<8|uint32('l'))
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, 1)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, 0)
	badV3Total = binary.LittleEndian.AppendUint32(badV3Total, 0)
	writeAndExpectErr("v3_total_postings_mismatch", badV3Total)

	// V3 excessive skippedBinary count.
	var badV3Skipped []byte
	badV3Skipped = append(badV3Skipped, snapshotMagic...)
	badV3Skipped = binary.LittleEndian.AppendUint32(badV3Skipped, uint32(len(root)))
	badV3Skipped = append(badV3Skipped, string(root)...)
	badV3Skipped = binary.LittleEndian.AppendUint32(badV3Skipped, 0)
	badV3Skipped = binary.LittleEndian.AppendUint32(badV3Skipped, 0)
	badV3Skipped = binary.LittleEndian.AppendUint64(badV3Skipped, 0)
	badV3Skipped = binary.LittleEndian.AppendUint32(badV3Skipped, 500001)
	writeAndExpectErr("v3_excessive_skipped_count", badV3Skipped)

	// Valid legacy AGYFST02 snapshot remains readable.
	st, err := os.Stat(aPath)
	if err != nil {
		t.Fatal(err)
	}
	v2Payload := buildTestV2Snapshot(string(root), []struct {
		rel     string
		size    int64
		modTime int64
		flags   uint8
	}{{rel: "a.go", size: st.Size(), modTime: st.ModTime().UnixNano()}}, map[uint32][]uint32{
		uint32('v')<<16 | uint32('a')<<8 | uint32('l'): {0},
		uint32('a')<<16 | uint32('l')<<8 | uint32('i'): {0},
		uint32('l')<<16 | uint32('i')<<8 | uint32('d'): {0},
	})
	v2Path := filepath.Join(t.TempDir(), "legacy_v2.agyfst")
	if err := os.WriteFile(v2Path, v2Payload, 0o644); err != nil {
		t.Fatal(err)
	}
	v2WS, err := LoadSnapshot(v2Path, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("expected legacy AGYFST02 snapshot to load, got error: %v", err)
	}
	if cands, ok := v2WS.LookupCandidates("valid", true); !ok || len(cands) != 1 || cands[0] != 0 {
		t.Fatalf("unexpected candidates from legacy AGYFST02 snapshot: ok=%v cands=%v", ok, cands)
	}
}

func TestSnapshotArenaThreeIndexSliceCapSafety(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 20; i++ {
		name := fmt.Sprintf("f_%02d.go", i)
		body := fmt.Sprintf("package p\nconst SharedPrefix = %d\nconst UniqueTok_%02d = %d\n", i, i, i)
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	snapPath := filepath.Join(t.TempDir(), "arena.agyfst")
	if err := ws.SaveSnapshot(snapPath); err != nil {
		t.Fatal(err)
	}

	restored, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}

	// Copy every posting list before mutating restored so we can verify no sibling list is corrupted.
	before := make(map[uint32][]uint32, len(restored.postings))
	for tri, fids := range restored.postings {
		if cap(fids) != len(fids) {
			t.Fatalf("expected 3-index capped posting slice for tri=%x: len=%d cap=%d", tri, len(fids), cap(fids))
		}
		cp := make([]uint32, len(fids))
		copy(cp, fids)
		before[tri] = cp
	}

	// Add a new file sharing trigrams with many existing posting lists to force append reallocation.
	extraPath := filepath.Join(dir, "extra.go")
	if err := os.WriteFile(extraPath, []byte("package p\nconst SharedPrefix = 999\nconst BrandNewExtra = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restored.Invalidate([]pathutil.Abs{absPath(t, extraPath)}); err != nil {
		t.Fatal(err)
	}

	extraFid, ok := restored.LookupByRel("extra.go")
	if !ok {
		t.Fatal("expected extra.go to be indexed after Invalidate")
	}

	// Verify every original unique token still maps to its exact single original file without corruption.
	for i := 0; i < 20; i++ {
		tok := fmt.Sprintf("UniqueTok_%02d", i)
		cands, ok := restored.LookupCandidates(tok, true)
		if !ok || len(cands) != 1 {
			t.Fatalf("token %s corrupted after arena append: ok=%v cands=%v", tok, ok, cands)
		}
		expectedFid, _ := restored.LookupByRel(fmt.Sprintf("f_%02d.go", i))
		if int(cands[0]) != expectedFid {
			t.Fatalf("token %s mapped to fid=%d, want %d", tok, cands[0], expectedFid)
		}
	}

	// Verify every previously existing posting list kept all prior fids intact (and at most gained extraFid).
	for tri, prevFids := range before {
		got := restored.postings[tri]
		if len(got) != len(prevFids) && len(got) != len(prevFids)+1 {
			t.Fatalf("tri=%x unexpected length after Invalidate: got=%v prev=%v", tri, got, prevFids)
		}
		for idx, want := range prevFids {
			if got[idx] != want {
				t.Fatalf("tri=%x sibling posting corrupted at idx=%d: got=%v prev=%v", tri, idx, got, prevFids)
			}
		}
		if len(got) == len(prevFids)+1 && int(got[len(prevFids)]) != extraFid {
			t.Fatalf("tri=%x appended unexpected fid=%d, want %d", tri, got[len(prevFids)], extraFid)
		}
	}
}

func TestSyncFullWalkAfterLoadSnapshotZeroReadsOnUnchangedAndDetectsDiffs(t *testing.T) {
	dir := t.TempDir()
	for _, sub := range []string{"pkg/a", "pkg/b", ".agents/skills/demo"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "root.txt"), []byte("root unchanged token ROOT_KEEP\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	modPath := filepath.Join(dir, "pkg", "a", "mod.go")
	if err := os.WriteFile(modPath, []byte("package a\nconst BeforeMod = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	delPath := filepath.Join(dir, "pkg", "b", "del.go")
	if err := os.WriteFile(delPath, []byte("package b\nconst WillDelete = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".agents", "skills", "demo", "SKILL.md"), []byte("# Demo\nAGENTS_KEEP_TOK\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	binPayload := []byte{0x00, 0x01, 0x02, 0x7f, 0x45, 0x4c, 0x46, 0x00, 0xff, 0xfe}
	for i := 0; i < 12; i++ {
		if err := os.WriteFile(filepath.Join(dir, "pkg", "b", fmt.Sprintf("asset_%02d.bin", i)), binPayload, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	root := absPath(t, dir)
	ws1, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	snapPath := filepath.Join(t.TempDir(), "reconcile.agyfst")
	if err := ws1.SaveSnapshot(snapPath); err != nil {
		t.Fatal(err)
	}

	// Clean reload with no filesystem mutations must perform 0 file reads (text and binary).
	wsClean, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	if err := wsClean.Sync(); err != nil {
		t.Fatal(err)
	}
	if wsClean.Generation() != 1 {
		t.Fatalf("expected generation=1 on clean snapshot reload Sync, got %d", wsClean.Generation())
	}
	if reads := wsClean.syncFileReads.Load(); reads != 0 {
		t.Fatalf("expected 0 file reads on clean snapshot reload Sync (including binaries), got %d", reads)
	}

	// Offline mutations: modify 1 file, create 1 file, delete 1 file; leave all other text & binary files untouched.
	if err := os.WriteFile(modPath, []byte("package a\nconst AfterModTokenXYZ = 22222\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	newPath := filepath.Join(dir, "pkg", "a", "created.go")
	if err := os.WriteFile(newPath, []byte("package a\nconst CreatedOfflineTok = 3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(delPath); err != nil {
		t.Fatal(err)
	}

	wsDiff, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	if err := wsDiff.Sync(); err != nil {
		t.Fatal(err)
	}
	if reads := wsDiff.syncFileReads.Load(); reads != 2 {
		t.Fatalf("expected exactly 2 file reads (1 modified + 1 created), got %d", reads)
	}
	if cands, ok := wsDiff.LookupCandidates("AfterModTokenXYZ", true); !ok || len(cands) != 1 {
		t.Fatalf("expected modified file token to be indexed, got ok=%v cands=%v", ok, cands)
	}
	if cands, ok := wsDiff.LookupCandidates("CreatedOfflineTok", true); !ok || len(cands) != 1 {
		t.Fatalf("expected created file token to be indexed, got ok=%v cands=%v", ok, cands)
	}
	if delFid, ok := wsDiff.LookupByRel("pkg/b/del.go"); ok && wsDiff.FilesSnapshot()[delFid].Size >= 0 {
		t.Fatalf("expected deleted file pkg/b/del.go to be tombstoned, got size=%d", wsDiff.FilesSnapshot()[delFid].Size)
	}
	if _, ok := wsDiff.LookupByRel(".agents/skills/demo/SKILL.md"); !ok {
		t.Fatal("expected .agents/skills/demo/SKILL.md to remain indexed")
	}
}

func TestSaveSnapshotSkipsOversized(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a.go"), []byte("package a\nconst TokenHelloWorld = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ws, err := BuildWorkspace(absPath(t, dir), DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	snapPath := filepath.Join(t.TempDir(), "oversized.agyfst")
	if err := os.WriteFile(snapPath, []byte("stale"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.saveSnapshotWithLimit(snapPath, 16); !errors.Is(err, ErrSnapshotTooLarge) {
		t.Fatalf("expected ErrSnapshotTooLarge, got %v", err)
	}
	if _, err := os.Stat(snapPath); !os.IsNotExist(err) {
		t.Fatalf("expected stale oversized snapshot to be removed, stat err=%v", err)
	}
}

func TestPruneSnapshotsOrphanAgeAndLRU(t *testing.T) {
	snapDir := t.TempDir()
	makeSnap := func(name string, wsDir string, modTime time.Time) string {
		if err := os.WriteFile(filepath.Join(wsDir, "f.go"), []byte("package p\nconst SnapTok = 1\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		ws, err := BuildWorkspace(absPath(t, wsDir), DefaultFullBudgetBytes)
		if err != nil {
			t.Fatal(err)
		}
		sp := filepath.Join(snapDir, name+".agyfst")
		if err := ws.SaveSnapshot(sp); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(sp, modTime, modTime); err != nil {
			t.Fatal(err)
		}
		return sp
	}

	now := time.Now()
	orphanWS := filepath.Join(t.TempDir(), "deleted-wt")
	if err := os.MkdirAll(orphanWS, 0o755); err != nil {
		t.Fatal(err)
	}
	orphanSnap := makeSnap("orphan", orphanWS, now)
	if err := os.RemoveAll(orphanWS); err != nil {
		t.Fatal(err)
	}

	wsOld := t.TempDir()
	oldSnap := makeSnap("old", wsOld, now.Add(-10*24*time.Hour))
	wsA := t.TempDir()
	snapA := makeSnap("a", wsA, now.Add(-2*time.Hour))
	wsB := t.TempDir()
	snapB := makeSnap("b", wsB, now.Add(-1*time.Hour))
	wsKeep := t.TempDir()
	snapKeep := makeSnap("keep", wsKeep, now)

	PruneSnapshots(snapDir, snapKeep, 1024*1024, 2, 7*24*time.Hour)

	for _, gone := range []string{orphanSnap, oldSnap, snapA} {
		if _, err := os.Stat(gone); !os.IsNotExist(err) {
			t.Fatalf("expected %s to be pruned, stat err=%v", filepath.Base(gone), err)
		}
	}
	for _, alive := range []string{snapB, snapKeep} {
		if _, err := os.Stat(alive); err != nil {
			t.Fatalf("expected %s to remain after prune: %v", filepath.Base(alive), err)
		}
	}
}
