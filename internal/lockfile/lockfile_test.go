package lockfile

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func TestPublishExclusiveAndReclaimOnlyObservedOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "targets.lock")
	const data = `{"pid":123,"token":"first"}`
	var winners atomic.Int32
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			if _, err := Publish(path, []byte(data)); err == nil {
				winners.Add(1)
			} else if !errors.Is(err, os.ErrExist) {
				t.Errorf("publish: %v", err)
			}
		})
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatalf("got %d owners", winners.Load())
	}
	first, err := Read(path)
	if err != nil || string(first.Data) != data {
		t.Fatalf("metadata: %q, %v", first.Data, err)
	}
	if err := os.WriteFile(path, []byte("new owner"), 0o600); err != nil {
		t.Fatal(err)
	}
	if removed, err := first.Reclaim(path, "a"); removed || err != nil {
		t.Fatalf("reclaimed changed metadata: %t, %v", removed, err)
	}
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if _, err := Publish(path, first.Data); err != nil {
		t.Fatal(err)
	}
	if removed, err := first.Reclaim(path, "b"); removed || err != nil {
		t.Fatalf("reclaimed a replacement with equal bytes: %t, %v", removed, err)
	}
	last, err := Read(path)
	if err != nil {
		t.Fatal(err)
	}
	if removed, err := last.Reclaim(path, "c"); !removed || err != nil {
		t.Fatalf("could not reclaim unchanged owner: %t, %v", removed, err)
	}
}

func TestExclusiveFallbackPreservesFirstOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "targets.lock")
	info, err := publishExclusive(path, []byte("first"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := publishExclusive(path, []byte("second")); !errors.Is(err, os.ErrExist) {
		t.Fatalf("second publish: %v", err)
	}
	got, err := Read(path)
	if err != nil || !os.SameFile(info, got.Info) || string(got.Data) != "first" {
		t.Fatalf("original lock lost: %q, %v", got.Data, err)
	}
}
