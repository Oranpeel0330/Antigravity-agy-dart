package config

import (
	"os"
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

func TestUnknownSensitiveFileGuardFailsClosedToDeny(t *testing.T) {
	home := t.TempDir()
	cfgDir := filepath.Join(home, ".agy-dart")
	if err := os.MkdirAll(cfgDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), []byte(`{"sensitiveFileGuard":"bogus-typo"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	snapFile := Load(MapEnv{HomeDir: home, CwdDir: home})
	if snapFile.SensitiveFileGuard != "deny" || snapFile.SourceOf("sensitiveFileGuard") != SourceFile {
		t.Fatalf("expected file typo sensitiveFileGuard to fail closed to deny (SourceFile), got %q (%v)", snapFile.SensitiveFileGuard, snapFile.SourceOf("sensitiveFileGuard"))
	}
	envTmp := t.TempDir()
	snapEnv := Load(MapEnv{
		HomeDir: envTmp,
		CwdDir:  envTmp,
		Vars:    map[string]string{"AGY_DART_SENSITIVE_FILE_GUARD": "bogus-env"},
	})
	if snapEnv.SensitiveFileGuard != "deny" || snapEnv.SourceOf("sensitiveFileGuard") != SourceEnv {
		t.Fatalf("expected env typo sensitiveFileGuard to fail closed to deny (SourceEnv), got %q (%v)", snapEnv.SensitiveFileGuard, snapEnv.SourceOf("sensitiveFileGuard"))
	}
}
