package config

import (
	"path/filepath"
	"runtime"
	"testing"
)

func TestSameFilePathCaseSensitiveOnPOSIX(t *testing.T) {
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		t.Skip("POSIX case-sensitive path check")
	}
	dir := t.TempDir()
	if sameFilePath(filepath.Join(dir, "Foo.json"), filepath.Join(dir, "foo.json")) {
		t.Fatalf("sameFilePath folded case on POSIX")
	}
}
