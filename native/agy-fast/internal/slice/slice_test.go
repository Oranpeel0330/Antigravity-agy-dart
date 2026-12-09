package slice_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"agy-dart/native/agy-fast/internal/index"
	"agy-dart/native/agy-fast/internal/slice"
)

func TestSliceBoundaryJunctionAndSensitiveParity(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "outside.txt"), []byte("OUTSIDE SECRET\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"secret.yaml", "secret.json", "service-account-prod.json", "serviceaccount.json"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("val=1\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "ok.txt"), []byte("line1\nline2\nline3\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	ws, err := index.BuildWorkspace(root, 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}

	// Valid slice
	res, err := slice.Read(ws, slice.Request{Cwd: root, Path: "ok.txt", Ranges: []slice.Range{{Start: 2, End: 3}}})
	if err != nil || len(res.Segments) != 1 || len(res.Segments[0].Lines) != 2 || res.Segments[0].Lines[0] != "line2" {
		t.Fatalf("valid slice failed: res=%+v err=%v", res, err)
	}

	// Sensitive parity
	for _, name := range []string{"secret.yaml", "secret.json", "service-account-prod.json", "serviceaccount.json"} {
		if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: name, Ranges: []slice.Range{{Start: 1, End: 1}}, DenySensitive: true}); err == nil {
			t.Fatalf("expected sensitive file %s denied in slice.Read", name)
		}
	}

	// Directory link escape (Windows mklink /J requires no admin; POSIX os.Symlink).
	linkPath := filepath.Join(root, "jx")
	var linkErr error
	if runtime.GOOS == "windows" {
		linkErr = exec.Command("cmd", "/c", "mklink", "/J", linkPath, outside).Run()
		t.Cleanup(func() { _ = exec.Command("cmd", "/c", "rmdir", linkPath).Run() })
	} else {
		linkErr = os.Symlink(outside, linkPath)
	}
	if linkErr != nil {
		t.Fatalf("failed to create directory link for boundary test: %v", linkErr)
	}
	if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: "jx/outside.txt", Ranges: []slice.Range{{Start: 1, End: 1}}}); err == nil {
		t.Fatal("expected boundary escape error for junction/symlink")
	}
}
