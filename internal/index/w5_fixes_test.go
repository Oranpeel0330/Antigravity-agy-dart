package index

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"agy-dart/internal/pathutil"
)

func TestIndexSensitivePathUsesSecurityRules(t *testing.T) {
	dir := t.TempDir()
	files := map[string]bool{
		"prod.env":                  true,
		"service-account-prod.json": true,
		"id_dsa":                    true,
		"prod.schema.env":           false,
		"normal.txt":                false,
	}
	for rel := range files {
		full := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.WriteFile(full, []byte("hello world content "+rel+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	for rel, want := range files {
		fid, ok := ws.byRel[rel]
		if !ok {
			t.Fatalf("missing indexed file %q", rel)
		}
		if ws.files[fid].Sensitive != want {
			t.Errorf("BuildWorkspace %q Sensitive=%v, want %v", rel, ws.files[fid].Sensitive, want)
		}
	}

	// Verify V4 snapshot reload classifies dotfiles and nested credential paths using security rules.
	cases := map[string]bool{
		".envrc":                    true,
		"prod.env":                  true,
		".npmrc":                    true,
		".pypirc":                   true,
		".netrc":                    true,
		"_netrc":                    true,
		".git-credentials":          true,
		".kube/config":              true,
		"service-account-prod.json": true,
		"id_dsa":                    true,
		".ssh/id_custom":            true,
		".env.schema":               false,
		".env.dist":                 false,
		".env.defaults":             false,
	}
	ws.mu.Lock()
	for rel := range cases {
		if _, exists := ws.byRel[rel]; exists {
			continue
		}
		fid := len(ws.files)
		ws.byRel[rel] = fid
		ws.files = append(ws.files, FileRecord{
			RelPosix: rel,
			AbsPath:  pathutil.Abs(filepath.Join(string(root), filepath.FromSlash(rel))),
			Size:     10,
			ModTime:  1,
		})
	}
	ws.mu.Unlock()
	snapPath := filepath.Join(t.TempDir(), "sens.agyfst")
	if err := ws.SaveSnapshot(snapPath); err != nil {
		t.Fatalf("SaveSnapshot: %v", err)
	}
	reloaded, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatalf("LoadSnapshot: %v", err)
	}
	for rel, want := range cases {
		fid, ok := reloaded.byRel[rel]
		if !ok {
			t.Fatalf("missing reloaded file %q", rel)
		}
		if reloaded.files[fid].Sensitive != want {
			t.Errorf("LoadSnapshot %q Sensitive=%v, want %v", rel, reloaded.files[fid].Sensitive, want)
		}
	}
}

func TestInvalidateBlocksSymlinkParentEscapeAndTracksCorpusBytes(t *testing.T) {
	wsDir := t.TempDir()
	outsideDir := t.TempDir()
	secretPath := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(secretPath, []byte("TOP_SECRET_VALUE\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	baseFile := filepath.Join(wsDir, "base.txt")
	if err := os.WriteFile(baseFile, []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	linkDir := filepath.Join(wsDir, "linkdir")
	if err := os.Symlink(outsideDir, linkDir); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}

	root := absPath(t, wsDir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	escapedLeaf := pathutil.Abs(filepath.Join(linkDir, "secret.txt"))
	if err := ws.Invalidate([]pathutil.Abs{escapedLeaf}); err != nil {
		t.Fatalf("Invalidate escaped leaf: %v", err)
	}
	if _, ok := ws.byRel["linkdir/secret.txt"]; ok {
		t.Fatal("Invalidate indexed regular file behind symlinked parent directory escaping ws.root")
	}

	// Verify incremental add, modify, and delete keep corpusBytes accurate.
	if got := ws.Stats().CorpusBytes; got != 5 {
		t.Fatalf("initial CorpusBytes=%d, want 5", got)
	}
	added := filepath.Join(wsDir, "added.txt")
	if err := os.WriteFile(added, []byte("1234567890"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.Invalidate([]pathutil.Abs{pathutil.Abs(added)}); err != nil {
		t.Fatal(err)
	}
	if got := ws.Stats().CorpusBytes; got != 15 {
		t.Fatalf("after add CorpusBytes=%d, want 15", got)
	}
	if err := os.WriteFile(added, []byte("123"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.Invalidate([]pathutil.Abs{pathutil.Abs(added)}); err != nil {
		t.Fatal(err)
	}
	if got := ws.Stats().CorpusBytes; got != 8 {
		t.Fatalf("after shrink CorpusBytes=%d, want 8", got)
	}
	if err := os.Remove(added); err != nil {
		t.Fatal(err)
	}
	if err := ws.Invalidate([]pathutil.Abs{pathutil.Abs(added)}); err != nil {
		t.Fatal(err)
	}
	if got := ws.Stats().CorpusBytes; got != 5 {
		t.Fatalf("after delete CorpusBytes=%d, want 5", got)
	}
}

func TestInvalidateFullRebuildAndConcurrentSaveSnapshot(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 40; i++ {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("seed_%02d.txt", i)), []byte("seed content for rebuild timing\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root := absPath(t, dir)
	ws, err := BuildWorkspace(root, DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}

	snapDir := t.TempDir()
	snapPath := filepath.Join(snapDir, "shared.agyfst")
	var wg sync.WaitGroup
	errCh := make(chan error, 32)

	// Run concurrent full rebuilds, incremental adds, and snapshot saves.
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 10; i++ {
			if err := ws.Invalidate(nil); err != nil {
				errCh <- err
				return
			}
		}
	}()

	const incCount = 20
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < incCount; i++ {
			p := filepath.Join(dir, fmt.Sprintf("inc_%02d.txt", i))
			if err := os.WriteFile(p, []byte(fmt.Sprintf("incremental payload %d\n", i)), 0o644); err != nil {
				errCh <- err
				return
			}
			if err := ws.Invalidate([]pathutil.Abs{pathutil.Abs(p)}); err != nil {
				errCh <- err
				return
			}
		}
	}()

	for g := 0; g < 4; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 8; i++ {
				if err := ws.SaveSnapshot(snapPath); err != nil {
					errCh <- err
					return
				}
			}
		}()
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent error: %v", err)
	}

	ws.mu.RLock()
	for i := 0; i < incCount; i++ {
		rel := fmt.Sprintf("inc_%02d.txt", i)
		if fid, ok := ws.byRel[rel]; !ok || ws.files[fid].Size <= 0 {
			ws.mu.RUnlock()
			t.Fatalf("incremental update %q lost due to concurrent full rebuild", rel)
		}
	}
	ws.mu.RUnlock()

	if _, err := LoadSnapshot(snapPath, root, DefaultFullBudgetBytes); err != nil {
		t.Fatalf("LoadSnapshot after concurrent saves: %v", err)
	}
	entries, err := os.ReadDir(snapDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if filepath.Ext(e.Name()) == ".tmp" {
			t.Fatalf("leftover temp file after concurrent SaveSnapshot: %s", e.Name())
		}
	}
}

func TestPruneSnapshotsCaseSensitiveOnPOSIX(t *testing.T) {
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		t.Skip("POSIX case-sensitive filesystem check")
	}
	snapDir := t.TempDir()
	wsDir := t.TempDir()
	ws, err := BuildWorkspace(absPath(t, wsDir), DefaultFullBudgetBytes)
	if err != nil {
		t.Fatal(err)
	}
	keep := filepath.Join(snapDir, "Abc.agyfst")
	other := filepath.Join(snapDir, "abc.agyfst")
	if err := ws.SaveSnapshot(keep); err != nil {
		t.Fatal(err)
	}
	if err := ws.SaveSnapshot(other); err != nil {
		t.Fatal(err)
	}
	newer := time.Now().Add(time.Minute)
	_ = os.Chtimes(other, newer, newer)

	PruneSnapshots(snapDir, keep, 100<<20, 1, 24*time.Hour)
	if _, err := os.Stat(keep); err != nil {
		t.Fatalf("expected keepPath %q to survive: %v", keep, err)
	}
	if _, err := os.Stat(other); err == nil {
		t.Fatalf("expected case-distinct %q to be pruned on POSIX", other)
	}
}

func TestIsTransientSnapshotRenameErr(t *testing.T) {
	accessDenied := &os.LinkError{Op: "rename", Old: "a.tmp", New: "a", Err: errors.New("Access is denied.")}
	sharingViolation := &os.LinkError{Op: "rename", Old: "a.tmp", New: "a", Err: errors.New("The process cannot access the file because it is being used by another process.")}
	nonTransient := &os.LinkError{Op: "rename", Old: "a.tmp", New: "a", Err: errors.New("no such file or directory")}

	cases := []struct {
		name string
		goos string
		err  error
		want bool
	}{
		{name: "nil error on windows", goos: "windows", err: nil, want: false},
		{name: "permission on linux", goos: "linux", err: fs.ErrPermission, want: false},
		{name: "access denied on darwin", goos: "darwin", err: accessDenied, want: false},
		{name: "permission on windows", goos: "windows", err: fs.ErrPermission, want: true},
		{name: "link error access denied on windows", goos: "windows", err: accessDenied, want: true},
		{name: "link error sharing violation on windows", goos: "windows", err: sharingViolation, want: true},
		{name: "non-transient link error on windows", goos: "windows", err: nonTransient, want: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isTransientSnapshotRenameErr(tc.goos, tc.err); got != tc.want {
				t.Fatalf("isTransientSnapshotRenameErr(%q, %v) = %v, want %v", tc.goos, tc.err, got, tc.want)
			}
		})
	}
}
