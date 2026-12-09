package index

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPoolLRUEvictionAndSnapshotRejection(t *testing.T) {
	pool := NewPool(2, 48*1024*1024)
	mk := func(name string) string {
		d := filepath.Join(t.TempDir(), name)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "a.js"), []byte("export const tok_"+name+" = 1;\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return d
	}
	d1, d2, d3 := mk("one"), mk("two"), mk("three")
	if _, err := pool.GetOrBuild(d1); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.GetOrBuild(d2); err != nil {
		t.Fatal(err)
	}
	// Touch d1 so d2 becomes oldest.
	if pool.Get(d1) == nil {
		t.Fatal("d1 missing")
	}
	if _, err := pool.GetOrBuild(d3); err != nil {
		t.Fatal(err)
	}
	if pool.Get(d1) == nil || pool.Get(d3) == nil || pool.Get(d2) != nil {
		t.Fatalf("LRU eviction failed: d1=%v d2=%v d3=%v", pool.Get(d1) != nil, pool.Get(d2) != nil, pool.Get(d3) != nil)
	}

	// Corrupt snapshot magic and root mismatch must fail closed.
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
}

func TestPoolGetOrBuildSingleflight(t *testing.T) {
	pool := NewPool(4, 48*1024*1024)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "s.js"), []byte("export const sf = 1;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	const n = 8
	results := make(chan *Workspace, n)
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		go func() {
			ws, err := pool.GetOrBuild(dir)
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
	// Create enough files so EnsureAsync is genuinely in flight when Invalidate arrives.
	for i := 0; i < 300; i++ {
		sub := filepath.Join(dir, "d"+string(rune('0'+(i%10))))
		_ = os.MkdirAll(sub, 0o755)
		p := filepath.Join(sub, "file_"+string(rune('a'+(i/26)%26))+string(rune('a'+i%26))+".js")
		if err := os.WriteFile(p, []byte("export const filler = 1;\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	pool.EnsureAsync(dir)
	created := filepath.Join(dir, "created_mid_build.js")
	if err := os.WriteFile(created, []byte("export const MidBuildSentinelToken = 777;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := pool.Invalidate(dir, []string{created}); err != nil {
		t.Fatal(err)
	}
	ws, err := pool.GetOrBuild(dir)
	if err != nil || ws == nil {
		t.Fatalf("GetOrBuild failed: %v", err)
	}
	cands, ok := ws.LookupCandidates("MidBuildSentinelToken", true)
	if !ok || len(cands) != 1 {
		t.Fatalf("created file invalidated mid-build was dropped: ok=%v cands=%v", ok, cands)
	}
}
