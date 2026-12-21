package index

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/pathutil"
)

func buildLegacySnapshotBytes(t *testing.T, magic string, root string, files []FileRecord, postings map[uint32][]uint32, skipped map[string]fileStatKey) []byte {
	t.Helper()
	var buf bytes.Buffer
	buf.WriteString(magic)
	writeStr := func(s string) {
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(s)))
		buf.WriteString(s)
	}
	writeStr(root)
	_ = binary.Write(&buf, binary.LittleEndian, uint32(len(files)))
	for _, rec := range files {
		writeStr(rec.RelPosix)
		_ = binary.Write(&buf, binary.LittleEndian, rec.Size)
		_ = binary.Write(&buf, binary.LittleEndian, rec.ModTime)
		var flags uint8
		if rec.HasNonASCII {
			flags |= 1
		}
		buf.WriteByte(flags)
	}
	_ = binary.Write(&buf, binary.LittleEndian, uint32(len(postings)))
	if magic == snapshotMagic {
		var total uint64
		for _, fids := range postings {
			total += uint64(len(fids))
		}
		_ = binary.Write(&buf, binary.LittleEndian, total)
	}
	for tri, fids := range postings {
		_ = binary.Write(&buf, binary.LittleEndian, tri)
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(fids)))
		for _, fid := range fids {
			_ = binary.Write(&buf, binary.LittleEndian, fid)
		}
	}
	if magic == snapshotMagic {
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(skipped)))
		for rel, sk := range skipped {
			writeStr(rel)
			_ = binary.Write(&buf, binary.LittleEndian, sk.size)
			_ = binary.Write(&buf, binary.LittleEndian, sk.modTime)
		}
	}
	return buf.Bytes()
}

func TestSnapshotV4RoundTripAndCorruptionFallback(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 40; i++ {
		sub := filepath.Join(dir, fmt.Sprintf("pkg%02d", i%5))
		if err := os.MkdirAll(sub, 0o755); err != nil {
			t.Fatal(err)
		}
		content := fmt.Sprintf("package p\nvar commonToken = %d\nvar unique_%02d = %d\n", i, i, i)
		if i%7 == 0 {
			content += "// 中文註解 \u212aelvin\r\n"
		}
		if err := os.WriteFile(filepath.Join(sub, fmt.Sprintf("f_%02d.go", i)), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "blob.bin"), []byte{0x00, 0x01, 0x02, 0xff, 0x00, 0x10}, 0o644); err != nil {
		t.Fatal(err)
	}

	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}

	snapPath := filepath.Join(t.TempDir(), "index.agyfst")
	if err := ws.SaveSnapshot(snapPath); err != nil {
		t.Fatalf("SaveSnapshot v4 failed: %v", err)
	}
	raw, err := os.ReadFile(snapPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(raw, []byte(snapshotMagicV4)) {
		t.Fatalf("expected AGYFST04 header, got %q", string(raw[:min(8, len(raw))]))
	}

	restored, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot v4 failed: %v", err)
	}
	if len(restored.files) != len(ws.files) {
		t.Fatalf("file count mismatch: got %d want %d", len(restored.files), len(ws.files))
	}
	if len(restored.postings) != len(ws.postings) {
		t.Fatalf("posting keys mismatch: got %d want %d", len(restored.postings), len(ws.postings))
	}
	for tri, want := range ws.postings {
		got, ok := restored.postings[tri]
		if !ok || !reflect.DeepEqual(got, want) {
			t.Fatalf("posting mismatch for tri=%#x: got=%v want=%v", tri, got, want)
		}
	}
	if !reflect.DeepEqual(restored.skippedBinary, ws.skippedBinary) {
		t.Fatalf("skippedBinary mismatch: got=%v want=%v", restored.skippedBinary, ws.skippedBinary)
	}
	if !reflect.DeepEqual(restored.nonASCIIFids, ws.nonASCIIFids) {
		t.Fatalf("nonASCIIFids mismatch: got=%v want=%v", restored.nonASCIIFids, ws.nonASCIIFids)
	}

	newFile := filepath.Join(dir, "added.go")
	if err := os.WriteFile(newFile, []byte("var commonToken = 999\nvar AddedPostSnap = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restored.Invalidate([]pathutil.Abs{absPath(t, newFile)}); err != nil {
		t.Fatal(err)
	}
	if cands, ok := restored.LookupCandidates("AddedPostSnap", true); !ok || len(cands) != 1 {
		t.Fatalf("expected AddedPostSnap after invalidation on v4 snapshot, got ok=%v cands=%v", ok, cands)
	}
	for tri, want := range ws.postings {
		got := restored.postings[tri]
		for _, wf := range want {
			if !slices.Contains(got, wf) {
				t.Fatalf("Invalidate corrupted adjacent posting list for tri=%#x", tri)
			}
		}
	}

	corruptCRC := append([]byte(nil), raw...)
	corruptCRC[len(corruptCRC)-1] ^= 0x01
	corruptPath := filepath.Join(t.TempDir(), "corrupt.agyfst")
	if err := os.WriteFile(corruptPath, corruptCRC, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(corruptPath, root, DefaultFullBudgetBytes); err == nil || !strings.Contains(err.Error(), "crc32") {
		t.Fatalf("expected crc32 error on corrupted snapshot, got %v", err)
	}

	truncPath := filepath.Join(t.TempDir(), "trunc.agyfst")
	if err := os.WriteFile(truncPath, raw[:10], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadSnapshot(truncPath, root, DefaultFullBudgetBytes); err == nil {
		t.Fatal("expected error on truncated snapshot")
	}

	snapDir := t.TempDir()
	key := NormalizeRoot(root)
	poolSnap := snapshotPathForKey(snapDir, key)
	if err := os.WriteFile(poolSnap, corruptCRC, 0o644); err != nil {
		t.Fatal(err)
	}
	pool := NewPool(4, DefaultFullBudgetBytes)
	pool.SetSnapshotDir(snapDir)
	t.Cleanup(pool.Close)
	rebuilt, err := pool.GetOrBuild(root)
	if err != nil {
		t.Fatalf("pool GetOrBuild should fall back on corrupt snapshot: %v", err)
	}
	if cands, ok := rebuilt.LookupCandidates("unique_03", true); !ok || len(cands) != 1 {
		t.Fatalf("expected rebuilt workspace after corrupt snapshot fallback, got ok=%v cands=%v", ok, cands)
	}
}

func TestSnapshotV4EmptyAndSingleFile(t *testing.T) {
	emptyDir := t.TempDir()
	emptyRoot := absPath(t, emptyDir)
	wsEmpty, err := BuildWorkspace(emptyRoot, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	emptySnap := filepath.Join(t.TempDir(), "empty.agyfst")
	if err := wsEmpty.SaveSnapshot(emptySnap); err != nil {
		t.Fatal(err)
	}
	gotEmpty, err := LoadSnapshot(emptySnap, emptyRoot, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot empty failed: %v", err)
	}
	if len(gotEmpty.files) != 0 || len(gotEmpty.postings) != 0 {
		t.Fatalf("expected empty workspace, got files=%d postings=%d", len(gotEmpty.files), len(gotEmpty.postings))
	}

	singleDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(singleDir, "only.txt"), []byte("abcdef"), 0o644); err != nil {
		t.Fatal(err)
	}
	singleRoot := absPath(t, singleDir)
	wsSingle, err := BuildWorkspace(singleRoot, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	singleSnap := filepath.Join(t.TempDir(), "single.agyfst")
	if err := wsSingle.SaveSnapshot(singleSnap); err != nil {
		t.Fatal(err)
	}
	gotSingle, err := LoadSnapshot(singleSnap, singleRoot, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot single failed: %v", err)
	}
	if cands, ok := gotSingle.LookupCandidates("bcdef", true); !ok || !reflect.DeepEqual(cands, []uint32{0}) {
		t.Fatalf("single-file candidate mismatch: ok=%v cands=%v", ok, cands)
	}
}

func TestLegacySnapshotCompatAndPoolUpgrade(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\nvar LegacyTok = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	for _, magic := range []string{snapshotMagicV2, snapshotMagic} {
		t.Run(magic, func(t *testing.T) {
			raw := buildLegacySnapshotBytes(t, magic, string(root), ws.files, ws.postings, ws.skippedBinary)
			snapDir := t.TempDir()
			snapPath := snapshotPathForKey(snapDir, NormalizeRoot(root))
			if err := os.WriteFile(snapPath, raw, 0o644); err != nil {
				t.Fatal(err)
			}
			loaded, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
			if err != nil {
				t.Fatalf("LoadSnapshot(%s) failed: %v", magic, err)
			}
			if cands, ok := loaded.LookupCandidates("LegacyTok", true); !ok || len(cands) != 1 {
				t.Fatalf("legacy snapshot lookup failed: ok=%v cands=%v", ok, cands)
			}
			if !isLegacySnapshotFile(snapPath) {
				t.Fatalf("expected %s to be detected as legacy snapshot", magic)
			}
			pool := NewPool(4, DefaultFullBudgetBytes)
			pool.SetSnapshotDir(snapDir)
			t.Cleanup(pool.Close)
			if _, err := pool.GetOrBuild(root); err != nil {
				t.Fatal(err)
			}
			deadline := time.Now().Add(2 * time.Second)
			upgraded := false
			for time.Now().Before(deadline) {
				b, rErr := os.ReadFile(snapPath)
				if rErr == nil && bytes.HasPrefix(b, []byte(snapshotMagicV4)) {
					upgraded = true
					break
				}
				time.Sleep(15 * time.Millisecond)
			}
			if !upgraded {
				t.Fatalf("expected background upgrade from %s to AGYFST04", magic)
			}
		})
	}
}

func TestIntersectSortedGalloping(t *testing.T) {
	big := make([]uint32, 1000)
	for i := range big {
		big[i] = uint32(i * 3)
	}
	cases := []struct {
		name string
		a    []uint32
		b    []uint32
		want []uint32
	}{
		{"empty_a", nil, big, nil},
		{"empty_b", []uint32{0, 3}, nil, []uint32{}},
		{"skewed_hits", []uint32{0, 2, 3, 15, 300, 301, 2997, 3000}, big, []uint32{0, 3, 15, 300, 2997}},
		{"skewed_disjoint", []uint32{1, 2, 4, 5, 3001}, big, []uint32{}},
		{"equal_len", []uint32{1, 2, 4, 8, 9}, []uint32{0, 2, 5, 8, 10}, []uint32{2, 8}},
		{"single_last", []uint32{2997}, big, []uint32{2997}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			aCopy := append([]uint32(nil), tc.a...)
			got := intersectSorted(aCopy, tc.b)
			if len(got) == 0 && len(tc.want) == 0 {
				return
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("intersectSorted = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestExtractFileTrigramsFastParity(t *testing.T) {
	payload := []byte("Hello World! ABC_xyz 0123\r\n中文測試 \u212aelvin café\nHello World!\n")
	tb := &trigramBitset{dirty: make([]uint32, 0, 128)}
	seenFast := make(map[uint32]int)
	dstFast := make(map[uint32][]uint32)
	extractFileTrigramsFast(payload, tb, seenFast, 1, dstFast, 7)

	seenRef := make(map[uint32]int)
	dstRef := make(map[uint32][]uint32)
	extractFileTrigrams(payload, seenRef, 1, dstRef, 7)

	if !reflect.DeepEqual(dstFast, dstRef) {
		t.Fatalf("extractFileTrigramsFast mismatch: got %d keys want %d keys", len(dstFast), len(dstRef))
	}
}
