package proc

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestPowerShellPoolReuseExitCodesCwdAndTimeout(t *testing.T) {
	if runtime.GOOS != "windows" {
		if _, err := ResolvePowerShellBinary(true, nil); err != nil {
			t.Skip("pwsh not installed on non-windows")
		}
	}
	defer ClosePowerShellPool()

	dirA := t.TempDir()
	dirB := t.TempDir()

	// 1. Basic stdout + cwd check in dirA
	res1, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Write-Output ((Get-Location).Path)",
		Dir:        dirA,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err != nil || res1.ExitCode != 0 {
		t.Fatalf("run1 failed: exit=%d err=%v stderr=%q", res1.ExitCode, err, res1.Stderr.String())
	}
	if !strings.EqualFold(strings.TrimSpace(res1.Stdout.String()), filepath.Clean(dirA)) {
		t.Fatalf("run1 cwd = %q, want %q", strings.TrimSpace(res1.Stdout.String()), dirA)
	}

	// 2. Second call in dirB verifies cwd re-anchoring and pooled reuse
	res2, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Write-Output ((Get-Location).Path); [Console]::Error.WriteLine('err-line-2')",
		Dir:        dirB,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err != nil || res2.ExitCode != 0 {
		t.Fatalf("run2 failed: exit=%d err=%v stderr=%q", res2.ExitCode, err, res2.Stderr.String())
	}
	if !strings.EqualFold(strings.TrimSpace(res2.Stdout.String()), filepath.Clean(dirB)) {
		t.Fatalf("run2 cwd = %q, want %q", strings.TrimSpace(res2.Stdout.String()), dirB)
	}
	if !strings.Contains(res2.Stderr.String(), "err-line-2") {
		t.Fatalf("run2 stderr = %q, want err-line-2", res2.Stderr.String())
	}

	// 3. Explicit non-zero exit code must propagate AND keep worker reusable
	res3, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Write-Output 'boom'; exit 7",
		Dir:        dirA,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err == nil || res3.ExitCode != 7 {
		t.Fatalf("run3 exit=%d err=%v, want exit 7", res3.ExitCode, err)
	}
	if !strings.Contains(res3.Stdout.String(), "boom") {
		t.Fatalf("run3 stdout = %q, want boom", res3.Stdout.String())
	}

	// 4. Non-terminating error must return non-zero
	res4, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Get-Item 'definitely-nonexistent-agy-pool-file-12345'",
		Dir:        dirA,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err == nil || res4.ExitCode == 0 {
		t.Fatalf("run4 non-terminating error should fail, got exit=%d err=%v", res4.ExitCode, err)
	}

	// 5. Timeout kills poisoned worker; subsequent call recovers cleanly
	res5, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Start-Sleep -Seconds 30",
		Dir:        dirA,
		PreferPwsh: true,
		Timeout:    300 * time.Millisecond,
	})
	if !res5.TimedOut || err == nil {
		t.Fatalf("run5 should time out, got timedOut=%v err=%v", res5.TimedOut, err)
	}

	// 6. Recovery after timeout
	marker := filepath.Join(dirA, "recovered.txt")
	res6, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "Set-Content -LiteralPath " + quotePSLiteral(marker) + " -Value 'ok'; Write-Output 'recovered'",
		Dir:        dirA,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err != nil || res6.ExitCode != 0 || strings.TrimSpace(res6.Stdout.String()) != "recovered" {
		t.Fatalf("run6 recovery failed: exit=%d err=%v stdout=%q stderr=%q", res6.ExitCode, err, res6.Stdout.String(), res6.Stderr.String())
	}
	if _, statErr := os.Stat(marker); statErr != nil {
		t.Fatalf("run6 marker file missing: %v", statErr)
	}
}
