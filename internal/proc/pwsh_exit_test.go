package proc

import (
	"context"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestResolveWindowsPwshBinaryRejectsUntrustedRoots(t *testing.T) {
	var probed []string
	stat := func(p string) (os.FileInfo, error) {
		probed = append(probed, p)
		return nil, os.ErrNotExist
	}
	got := ResolveWindowsPwshBinary([]string{
		`ProgramW6432=\\evil\share`,
		`ProgramFiles=..\relative\dir`,
		`PROGRAMFILES=C:\Program Files;evil`,
	}, stat)
	if got != "" {
		t.Fatalf("expected empty path when all roots miss, got %q", got)
	}
	for _, p := range probed {
		if strings.Contains(p, `\\evil`) || strings.Contains(p, `..`) || strings.Contains(p, `;evil`) {
			t.Fatalf("probed untrusted root: %q", p)
		}
	}
}

func TestStagePowerShellNonTerminatingErrorExitsNonZero(t *testing.T) {
	if runtime.GOOS != "windows" {
		if _, err := ResolvePowerShellBinary(true, nil); err != nil {
			t.Skip("pwsh not installed on non-windows")
		}
	}
	spec, cleanup, err := StagePowerShellScriptWithOptions(
		"Get-Item 'definitely_missing_agy_dart_file_987654321'",
		nil,
		t.TempDir(),
		true,
		nil,
	)
	if err != nil {
		t.Fatalf("StagePowerShellScriptWithOptions: %v", err)
	}
	defer cleanup()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	res, _ := Run(ctx, spec)
	if res.ExitCode == 0 {
		t.Fatalf("expected non-zero exit code for non-terminating PS error, got 0 (stdout=%q stderr=%q)", res.Stdout.String(), res.Stderr.String())
	}
}
