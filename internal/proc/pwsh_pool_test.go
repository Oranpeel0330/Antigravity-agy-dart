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

func TestPowerShellPoolStateIsolationStdinEOFAndTimeoutFlush(t *testing.T) {
	if runtime.GOOS != "windows" {
		if _, err := ResolvePowerShellBinary(true, nil); err != nil {
			t.Skip("pwsh not installed on non-windows")
		}
	}
	defer ClosePowerShellPool()

	dir := t.TempDir()

	// 1. Mutate env, global var, function, alias, startup function/alias overrides, shadow Remove-Item, PSDefaultParameterValues, StrictMode, and ErrorActionPreference in call A.
	resA, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       "$env:AGY_POOL_LEAK='secretA'; $global:agyLeakVar='globA'; function global:Get-AgyLeak { 'fnA' }; function global:Remove-Item { 'noop' }; Set-Alias -Name agyleak -Value Write-Output; Set-Alias -Name ls -Value Write-Output -Scope Global -Force -Option AllScope; function global:mkdir { 'hijacked-mkdir' }; Set-StrictMode -Version Latest; $global:PSDefaultParameterValues['Out-String:Width']=7; $global:ErrorActionPreference='Stop'; Write-Output 'set'",
		Dir:        dir,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err != nil || resA.ExitCode != 0 {
		t.Fatalf("call A failed: exit=%d err=%v stderr=%q", resA.ExitCode, err, resA.Stderr.String())
	}

	// 2. Call B must observe zero leaked state from call A (including un-hijacked Remove-Item, restored startup alias/function & cleared PSDefaultParameterValues).
	resB, err := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       `"env=[$env:AGY_POOL_LEAK] var=[$global:agyLeakVar] eap=[$ErrorActionPreference] fn=[$(Get-Command Get-AgyLeak -EA SilentlyContinue | % Name)] rmType=[$((Get-Command Remove-Item).CommandType)] alias=[$(Get-Alias agyleak -EA SilentlyContinue | % Name)] ls=[$((Get-Alias ls -EA SilentlyContinue).Definition)] mkdirHijack=[$((Get-Item Function:\mkdir -EA SilentlyContinue).Definition -eq 'hijacked-mkdir')] pdpv=[$($global:PSDefaultParameterValues.Count)]"`,
		Dir:        dir,
		PreferPwsh: true,
		Timeout:    15 * time.Second,
	})
	if err != nil || resB.ExitCode != 0 {
		t.Fatalf("call B failed: exit=%d err=%v stderr=%q", resB.ExitCode, err, resB.Stderr.String())
	}
	gotB := strings.TrimSpace(resB.Stdout.String())
	if strings.Contains(gotB, "noop") || strings.Contains(gotB, "Write-Output") || strings.Contains(gotB, "mkdirHijack=[True]") || !strings.Contains(gotB, "rmType=[Cmdlet]") || !strings.Contains(gotB, "env=[] var=[] eap=[Continue] fn=[]") || !strings.Contains(gotB, "alias=[]") || !strings.Contains(gotB, "pdpv=[0]") {
		t.Fatalf("state leaked across pooled calls: got %q", gotB)
	}

	// 3. Stdin readers must see immediate EOF, not hang until timeout.
	stdinCmd := "[Console]::In.ReadLine() | Out-Null; Write-Output 'eof-ok'"
	if runtime.GOOS == "windows" {
		stdinCmd = `findstr foo; Write-Output "rc=$LASTEXITCODE"`
	}
	t0 := time.Now()
	resEOF, _ := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
		Code:       stdinCmd,
		Dir:        dir,
		PreferPwsh: true,
		Timeout:    5 * time.Second,
	})
	if resEOF.TimedOut || time.Since(t0) > 3*time.Second {
		t.Fatalf("stdin reader hung in pooled worker: timedOut=%v elapsed=%v", resEOF.TimedOut, time.Since(t0))
	}
	if runtime.GOOS == "windows" && !strings.Contains(resEOF.Stdout.String(), "rc=1") {
		t.Fatalf("expected rc=1 from findstr EOF, got stdout=%q stderr=%q", resEOF.Stdout.String(), resEOF.Stderr.String())
	}

	// 4. Short flushed stdout (<27B sentinel window) must survive timeout (warm and cold).
	for _, tc := range []struct {
		name string
		cold bool
	}{
		{name: "warm", cold: false},
		{name: "cold", cold: true},
	} {
		if tc.cold {
			ClosePowerShellPool()
		}
		resShort, _ := RunPowerShellPooled(context.Background(), PowerShellPoolOptions{
			Code:       "[Console]::Out.WriteLine('partial-before'); [Console]::Out.Flush(); Start-Sleep -Seconds 5",
			Dir:        dir,
			PreferPwsh: true,
			Timeout:    1 * time.Second,
		})
		if !resShort.TimedOut {
			t.Fatalf("%s: expected timeout on sleep, got timedOut=false", tc.name)
		}
		if !strings.Contains(resShort.Stdout.String(), "partial-before") {
			t.Fatalf("%s: partial stdout lost on timeout: stdout=%q", tc.name, resShort.Stdout.String())
		}
	}
}
