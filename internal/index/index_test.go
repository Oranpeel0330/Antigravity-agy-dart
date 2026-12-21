package index

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"slices"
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
	if err := os.WriteFile(filepath.Join(dirMixed, "kelvin.txt"), []byte("\u212aelvin\n"), 0o644); err != nil {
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
	if len(snaps) != 3 || snaps[0].HasNonASCII || !snaps[1].HasNonASCII || !snaps[2].HasNonASCII {
		t.Fatalf("unexpected HasNonASCII flags after snapshot restore: %+v", snaps)
	}
	ciCands, ciOK := restoredMixed.LookupCandidates("unmatched_trigram", false)
	if !ciOK || len(ciCands) != 1 || snaps[ciCands[0]].RelPosix != "kelvin.txt" {
		t.Fatalf("expected only kelvin.txt as ASCII-fold fallback candidate, got ok=%v cands=%v", ciOK, ciCands)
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

	t1 := time.Now()
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	sync1Dur := time.Since(t1)
	if ws.Generation() != 1 {
		t.Fatalf("expected generation to stay 1 after no-op Sync, got %d", ws.Generation())
	}

	t2 := time.Now()
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	sync2Dur := time.Since(t2)
	if ws.Generation() != 1 {
		t.Fatalf("expected generation to stay 1 after second no-op Sync, got %d", ws.Generation())
	}
	t.Logf("build=%v sync1=%v sync2=%v", buildDur, sync1Dur, sync2Dur)
	if sync2Dur >= buildDur {
		t.Fatalf("expected Sync (%v) to be faster than BuildWorkspace (%v)", sync2Dur, buildDur)
	}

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
	if err := ws.Sync(); err != nil {
		t.Fatal(err)
	}
	if ws.Generation() != 3 {
		t.Fatalf("expected generation to remain 3, got %d", ws.Generation())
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

func TestSnapshotV4RoundTripCorruptionAndLegacyCompat(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 20; i++ {
		sub := filepath.Join(dir, fmt.Sprintf("pkg%d", i%4))
		if err := os.MkdirAll(sub, 0o755); err != nil {
			t.Fatal(err)
		}
		body := fmt.Sprintf("package pkg%d\nconst Token_%02d = %q\n", i%4, i, "café")
		if i == 7 {
			body += "var \u212aelvin = 1\n"
		}
		if err := os.WriteFile(filepath.Join(sub, fmt.Sprintf("f_%02d.go", i)), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "blob.bin"), []byte{0x00, 0x01, 0x02, 0xff, 0x00, 0x03}, 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}

	snapPath := filepath.Join(t.TempDir(), "v4.agyfst")
	if err := ws.SaveSnapshot(snapPath); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(snapPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(raw, []byte(snapshotMagicV4)) {
		t.Fatalf("expected %s header, got %q", snapshotMagicV4, raw[:min(len(raw), 8)])
	}

	restored, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot v4 failed: %v", err)
	}
	if len(restored.skippedBinary) != 1 {
		t.Fatalf("expected 1 skippedBinary entry, got %d", len(restored.skippedBinary))
	}
	cands, ok := restored.LookupCandidates("Token_07", true)
	if !ok || len(cands) != 1 {
		t.Fatalf("expected 1 candidate for Token_07, got ok=%v cands=%v", ok, cands)
	}
	kelvinCands, ok := restored.LookupCandidates("kelvin", false)
	if !ok || len(kelvinCands) != 1 || restored.files[kelvinCands[0]].RelPosix != "pkg3/f_07.go" {
		t.Fatalf("expected exact kelvin fallback pkg3/f_07.go, got ok=%v cands=%v", ok, kelvinCands)
	}

	corrupted := append([]byte(nil), raw...)
	corrupted[len(corrupted)-1] ^= 0xff
	corruptPath := filepath.Join(t.TempDir(), "corrupt.agyfst")
	if err := os.WriteFile(corruptPath, corrupted, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(corruptPath, root, DefaultFullBudgetBytes); err == nil || !strings.Contains(err.Error(), "crc32") {
		t.Fatalf("expected crc32 mismatch error, got %v", err)
	}

	truncPath := filepath.Join(t.TempDir(), "trunc.agyfst")
	if err := os.WriteFile(truncPath, raw[:len(raw)/2], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(truncPath, root, DefaultFullBudgetBytes); err == nil {
		t.Fatal("expected error loading truncated snapshot")
	}

	buildLegacy := func(magic string) []byte {
		var buf bytes.Buffer
		buf.WriteString(magic)
		writeStr := func(s string) {
			_ = binary.Write(&buf, binary.LittleEndian, uint32(len(s)))
			buf.WriteString(s)
		}
		writeStr(string(root))
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(ws.files)))
		for _, rec := range ws.files {
			writeStr(rec.RelPosix)
			_ = binary.Write(&buf, binary.LittleEndian, rec.Size)
			_ = binary.Write(&buf, binary.LittleEndian, rec.ModTime)
			var flags uint8
			if rec.HasNonASCII {
				flags |= 1
			}
			buf.WriteByte(flags)
		}
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(ws.postings)))
		if magic == snapshotMagic {
			var total uint64
			for _, fids := range ws.postings {
				total += uint64(len(fids))
			}
			_ = binary.Write(&buf, binary.LittleEndian, total)
		}
		for tri, fids := range ws.postings {
			_ = binary.Write(&buf, binary.LittleEndian, tri)
			_ = binary.Write(&buf, binary.LittleEndian, uint32(len(fids)))
			for _, fid := range fids {
				_ = binary.Write(&buf, binary.LittleEndian, fid)
			}
		}
		if magic == snapshotMagic {
			_ = binary.Write(&buf, binary.LittleEndian, uint32(len(ws.skippedBinary)))
			for rel, sk := range ws.skippedBinary {
				writeStr(rel)
				_ = binary.Write(&buf, binary.LittleEndian, sk.size)
				_ = binary.Write(&buf, binary.LittleEndian, sk.modTime)
			}
		}
		return buf.Bytes()
	}

	for _, magic := range []string{snapshotMagicV2, snapshotMagic} {
		legPath := filepath.Join(t.TempDir(), magic+".agyfst")
		if err := os.WriteFile(legPath, buildLegacy(magic), 0o644); err != nil {
			t.Fatal(err)
		}
		loaded, err := LoadSnapshot(legPath, root, DefaultFullBudgetBytes)
		if err != nil {
			t.Fatalf("LoadSnapshot legacy %s failed: %v", magic, err)
		}
		got, ok := loaded.LookupCandidates("Token_07", true)
		if !ok || len(got) != 1 {
			t.Fatalf("legacy %s lookup failed: ok=%v got=%v", magic, ok, got)
		}
	}

	snapDir := t.TempDir()
	p1 := NewPool(4, DefaultFullBudgetBytes)
	p1.SetSnapshotDir(snapDir)
	if _, err := p1.GetOrBuild(root); err != nil {
		t.Fatal(err)
	}
	p1.Close()

	snapFile := snapshotPathForKey(snapDir, NormalizeRoot(root))
	if st, err := os.Stat(snapFile); err != nil || st.Size() == 0 {
		t.Fatalf("expected snapshot written before Pool.Close returned: err=%v", err)
	}
	p2 := NewPool(4, DefaultFullBudgetBytes)
	p2.SetSnapshotDir(snapDir)
	ws2, err := p2.GetOrBuild(root)
	if err != nil {
		t.Fatal(err)
	}
	if ws2.Mode() != ModeTrigramOnly {
		t.Fatalf("expected ModeTrigramOnly after snapshot reload, got %q", ws2.Mode())
	}
	p2.Close()

	if err := os.WriteFile(snapFile, []byte("CORRUPT_HEADER"), 0o644); err != nil {
		t.Fatal(err)
	}
	p3 := NewPool(4, DefaultFullBudgetBytes)
	p3.SetSnapshotDir(snapDir)
	ws3, err := p3.GetOrBuild(root)
	if err != nil || ws3.Mode() != ModeFull {
		t.Fatalf("expected fallback rebuild to ModeFull on corrupt snapshot, got ws=%v err=%v", ws3, err)
	}
	p3.Close()
}

func TestIntersectSortedGallopingAndTrigramFastParity(t *testing.T) {
	linear := func(a, b []uint32) []uint32 {
		var out []uint32
		i, j := 0, 0
		for i < len(a) && j < len(b) {
			if a[i] == b[j] {
				out = append(out, a[i])
				i++
				j++
			} else if a[i] < b[j] {
				i++
			} else {
				j++
			}
		}
		return out
	}

	b := make([]uint32, 500)
	for i := range b {
		b[i] = uint32(i * 3)
	}
	cases := [][]uint32{
		{},
		{0},
		{1},
		{0, 6, 300, 1497, 1500},
		{5, 10, 15, 20, 25, 30},
	}
	for _, a := range cases {
		want := linear(a, b)
		got := intersectSorted(append([]uint32(nil), a...), b)
		if !slices.Equal(got, want) {
			t.Fatalf("intersectSorted(%v, b) = %v, want %v", a, got, want)
		}
	}

	samples := [][]byte{
		{},
		[]byte("ab"),
		[]byte("Hello World! hello_world 123\r\n"),
		[]byte("CJK 中文測試 \u212aelvin café ſimple\n"),
	}
	tb := &trigramBitset{dirty: make([]uint32, 0, 64)}
	seenFast := make(map[uint32]int)
	seenSlow := make(map[uint32]int)
	for idx, s := range samples {
		fast := make(map[uint32][]uint32)
		slow := make(map[uint32][]uint32)
		extractFileTrigramsFast(s, tb, seenFast, idx+1, fast, uint32(idx))
		extractFileTrigrams(s, seenSlow, idx+1, slow, uint32(idx))
		if len(fast) != len(slow) {
			t.Fatalf("sample %d: fast keys=%d slow keys=%d", idx, len(fast), len(slow))
		}
		for tri, fids := range slow {
			if !slices.Equal(fast[tri], fids) {
				t.Fatalf("sample %d tri %x: fast=%v slow=%v", idx, tri, fast[tri], fids)
			}
		}
	}
}

func TestPoolWaitBriefSnapshotGated(t *testing.T) {
	wsDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(wsDir, "hello.txt"), []byte("snapshot gated wait\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	root, err := pathutil.Resolve("", wsDir)
	if err != nil {
		t.Fatal(err)
	}
	snapDir := t.TempDir()

	// Cold build with no snapshot file on disk must return nil immediately.
	pCold := NewPool(4, DefaultFullBudgetBytes)
	defer pCold.Close()
	pCold.SetSnapshotDir(snapDir)
	t0 := time.Now()
	gotCold := pCold.WaitBrief(root, 150*time.Millisecond)
	elapsedCold := time.Since(t0)
	if gotCold != nil {
		t.Fatalf("expected nil on cold build without snapshot, got workspace %d", gotCold.ID())
	}
	if elapsedCold >= 50*time.Millisecond {
		t.Fatalf("cold WaitBrief waited too long: %v", elapsedCold)
	}

	// Build and persist a snapshot to disk.
	pSave := NewPool(4, DefaultFullBudgetBytes)
	pSave.SetSnapshotDir(snapDir)
	if _, err := pSave.GetOrBuild(root); err != nil {
		t.Fatal(err)
	}
	pSave.Close()

	snapFile := snapshotPathForKey(snapDir, NormalizeRoot(root))
	if _, err := os.Stat(snapFile); err != nil {
		t.Fatalf("expected snapshot file at %s: %v", snapFile, err)
	}

	// Warm pool with snapshot file on disk must wait briefly and return the loaded workspace.
	pWarm := NewPool(4, DefaultFullBudgetBytes)
	defer pWarm.Close()
	pWarm.SetSnapshotDir(snapDir)
	gotWarm := pWarm.WaitBrief(root, 500*time.Millisecond)
	if gotWarm == nil {
		t.Fatal("expected WaitBrief to return loaded workspace when snapshot exists on disk")
	}
	if gotWarm.Mode() != ModeTrigramOnly {
		t.Fatalf("expected ModeTrigramOnly from snapshot, got %q", gotWarm.Mode())
	}
}
