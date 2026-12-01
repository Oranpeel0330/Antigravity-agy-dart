/**
 * Standalone auto-follow companion window ("独立小窗") launcher and Windows
 * topmost pin + DPI-aware compact bounds controller for the agy-dart dashboard.
 *
 * Security & portability invariants:
 *   - Accepts ONLY loopback HTTP URLs (`http://127.0.0.1:<port>/...`, `localhost`, `[::1]`).
 *   - Never invokes a shell (`shell: false`, `windowsHide: true`).
 *   - Win32 window focus / resize / topmost toggling targets ONLY Chromium browser windows
 *     whose title contains `agy-dart Companion` (zero host/CDP injection).
 *   - Suppresses real OS spawns under `node --test` unless custom `spawnFn`/`execFileFn`
 *     are injected for unit testing.
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const POPOUT_WINDOW_TITLE = "agy-dart Companion";
export const DEFAULT_POPOUT_WIDTH = 320;
export const DEFAULT_POPOUT_HEIGHT = 182;
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isSafeLoopbackPopoutUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512 || /[\r\n\t\0"'<>\\`]/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:") return false;
    if (parsed.username || parsed.password) return false;
    if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) return false;
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
    return true;
  } catch {
    return false;
  }
}

export function isPopoutTestSuppressed(env = process.env) {
  return Boolean(
    env?.AGY_DART_DISABLE_OS_POPOUT === "1" ||
      (typeof env?.NODE_TEST_CONTEXT === "string" && env.NODE_TEST_CONTEXT.trim() !== "") ||
      (Array.isArray(process.execArgv) && process.execArgv.includes("--test"))
  );
}

export function clampPopoutDimensions(width = DEFAULT_POPOUT_WIDTH, height = DEFAULT_POPOUT_HEIGHT) {
  const safeW = Number.isFinite(Number(width))
    ? Math.min(960, Math.max(320, Math.floor(Number(width))))
    : DEFAULT_POPOUT_WIDTH;
  const safeH = Number.isFinite(Number(height))
    ? Math.min(1200, Math.max(150, Math.floor(Number(height))))
    : DEFAULT_POPOUT_HEIGHT;
  return { width: safeW, height: safeH };
}

export function findChromiumAppBrowser({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync
} = {}) {
  const candidates = [];
  if (platform === "win32") {
    const pf = env?.ProgramFiles || "C:\\Program Files";
    const pf86 = env?.["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localApp = env?.LOCALAPPDATA || "";
    candidates.push(
      { kind: "edge", file: path.win32.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe") },
      { kind: "edge", file: path.win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe") },
      ...(localApp ? [{ kind: "edge", file: path.win32.join(localApp, "Microsoft", "Edge", "Application", "msedge.exe") }] : []),
      { kind: "chrome", file: path.win32.join(pf, "Google", "Chrome", "Application", "chrome.exe") },
      { kind: "chrome", file: path.win32.join(pf86, "Google", "Chrome", "Application", "chrome.exe") },
      ...(localApp ? [{ kind: "chrome", file: path.win32.join(localApp, "Google", "Chrome", "Application", "chrome.exe") }] : [])
    );
  } else if (platform === "darwin") {
    candidates.push(
      { kind: "chrome", file: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { kind: "edge", file: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { kind: "brave", file: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" }
    );
  } else {
    candidates.push(
      { kind: "chrome", file: "/usr/bin/google-chrome" },
      { kind: "chrome", file: "/usr/bin/google-chrome-stable" },
      { kind: "chromium", file: "/usr/bin/chromium" },
      { kind: "chromium", file: "/usr/bin/chromium-browser" },
      { kind: "edge", file: "/usr/bin/microsoft-edge" }
    );
  }

  for (const item of candidates) {
    try {
      if (item.file && existsSync(item.file)) {
        return { executable: item.file, kind: item.kind };
      }
    } catch {}
  }
  return null;
}

export function buildPopoutLaunchSpec(
  url,
  {
    width = DEFAULT_POPOUT_WIDTH,
    height = DEFAULT_POPOUT_HEIGHT,
    platform = process.platform,
    env = process.env,
    existsSync = fs.existsSync
  } = {}
) {
  if (!isSafeLoopbackPopoutUrl(url)) {
    return null;
  }
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const browser = findChromiumAppBrowser({ platform, env, existsSync });
  if (browser) {
    return {
      cmd: browser.executable,
      args: [`--app=${url}`, `--window-size=${safeW},${safeH}`, "--new-window"],
      mode: "app",
      browser: browser.kind
    };
  }
  if (platform === "win32") {
    return {
      cmd: "explorer.exe",
      args: [url],
      mode: "browser",
      browser: "default"
    };
  }
  if (platform === "darwin") {
    return {
      cmd: "open",
      args: [url],
      mode: "browser",
      browser: "default"
    };
  }
  return {
    cmd: "xdg-open",
    args: [url],
    mode: "browser",
    browser: "default"
  };
}

export const WIN32_WINDOW_HELPER_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$targetTitle = $env:AGY_DART_POPOUT_TITLE",
  "$action = $env:AGY_DART_POPOUT_WIN_ACTION",
  "$wantPin = $env:AGY_DART_POPOUT_PIN -eq '1'",
  "$reqW = 320; [void][int]::TryParse($env:AGY_DART_POPOUT_WIDTH, [ref]$reqW)",
  "$reqH = 182; [void][int]::TryParse($env:AGY_DART_POPOUT_HEIGHT, [ref]$reqH)",
  "$waitMs = 0; [void][int]::TryParse($env:AGY_DART_POPOUT_WAIT_MS, [ref]$waitMs)",
  "if ($reqW -lt 320) { $reqW = 320 }",
  "if ($reqH -lt 150) { $reqH = 182 }",
  "if ($waitMs -lt 0) { $waitMs = 0 }",
  "if ($waitMs -gt 6000) { $waitMs = 6000 }",
  "if ([string]::IsNullOrWhiteSpace($targetTitle)) { Write-Output 'NOT_FOUND'; exit 0 }",
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Diagnostics;",
  "using System.Runtime.InteropServices;",
  "using System.Text;",
  "[StructLayout(LayoutKind.Sequential)]",
  "public struct AgyDartRect { public int Left, Top, Right, Bottom; }",
  "[StructLayout(LayoutKind.Sequential)]",
  "public struct AgyDartMonitorInfo {",
  "  public int cbSize;",
  "  public AgyDartRect rcMonitor;",
  "  public AgyDartRect rcWork;",
  "  public uint dwFlags;",
  "}",
  "public static class AgyDartPopoutWin32 {",
  "  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);",
  "  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);",
  "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsZoomed(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);",
  "  [DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr hWnd, out AgyDartRect lpRect);",
  "  [DllImport(\"user32.dll\")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);",
  "  [DllImport(\"user32.dll\")] public static extern uint GetDpiForWindow(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint dwFlags);",
  "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref AgyDartMonitorInfo lpmi);",
  "  [DllImport(\"user32.dll\")] public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, out AgyDartRect pvParam, uint fWinIni);",
  "  public static void EnableDpiAwareness() {",
  "    try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}",
  "  }",
  "  public static bool IsTopMost(IntPtr hWnd) {",
  "    return (GetWindowLong(hWnd, -20) & 0x0008) != 0;",
  "  }",
  "  public static uint GetSafeDpi(IntPtr hWnd) {",
  "    try { uint d = GetDpiForWindow(hWnd); return d >= 96 ? d : 96; } catch { return 96; }",
  "  }",
  "  public static AgyDartRect GetWorkArea(IntPtr hWnd) {",
  "    IntPtr mon = MonitorFromWindow(hWnd, 2);",
  "    if (mon != IntPtr.Zero) {",
  "      var mi = new AgyDartMonitorInfo();",
  "      mi.cbSize = Marshal.SizeOf(typeof(AgyDartMonitorInfo));",
  "      if (GetMonitorInfo(mon, ref mi)) return mi.rcWork;",
  "    }",
  "    AgyDartRect fallback = new AgyDartRect();",
  "    SystemParametersInfo(0x0030, 0, out fallback, 0);",
  "    return fallback;",
  "  }",
  "  public static IntPtr FindCompanionWindow(string expectedTitle) {",
  "    IntPtr found = IntPtr.Zero;",
  "    EnumWindows((hWnd, lParam) => {",
  "      if (!IsWindowVisible(hWnd)) return true;",
  "      var sb = new StringBuilder(512);",
  "      int len = GetWindowText(hWnd, sb, sb.Capacity);",
  "      if (len <= 0) return true;",
  "      string title = sb.ToString();",
  "      if (title.IndexOf(expectedTitle, StringComparison.OrdinalIgnoreCase) < 0) return true;",
  "      uint pid = 0;",
  "      GetWindowThreadProcessId(hWnd, out pid);",
  "      try {",
  "        string proc = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();",
  "        if (proc != \"msedge\" && proc != \"chrome\" && proc != \"chromium\" && proc != \"brave\" && proc != \"vivaldi\" && proc != \"opera\" && proc != \"arc\") return true;",
  "      } catch { return true; }",
  "      found = hWnd;",
  "      return false;",
  "    }, IntPtr.Zero);",
  "    return found;",
  "  }",
  "}",
  "'@",
  "[AgyDartPopoutWin32]::EnableDpiAwareness()",
  "$deadline = [DateTime]::UtcNow.AddMilliseconds($waitMs)",
  "$h = [AgyDartPopoutWin32]::FindCompanionWindow($targetTitle)",
  "while ($h -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline) {",
  "  Start-Sleep -Milliseconds 100",
  "  $h = [AgyDartPopoutWin32]::FindCompanionWindow($targetTitle)",
  "}",
  "if ($h -eq [IntPtr]::Zero) { Write-Output 'NOT_FOUND'; exit 0 }",
  "if ($action -eq 'focus') {",
  "  if ([AgyDartPopoutWin32]::IsIconic($h)) { [void][AgyDartPopoutWin32]::ShowWindow($h, 9) }",
  "  if ($wantPin) { [void][AgyDartPopoutWin32]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0040) }",
  "  [void][AgyDartPopoutWin32]::SetForegroundWindow($h)",
  "  Write-Output 'FOCUSED'",
  "  exit 0",
  "}",
  "if ($action -eq 'pin' -or $action -eq 'unpin') {",
  "  $after = if ($action -eq 'pin') { [IntPtr](-1) } else { [IntPtr](-2) }",
  "  $ok = [AgyDartPopoutWin32]::SetWindowPos($h, $after, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010)",
  "  $isTop = [AgyDartPopoutWin32]::IsTopMost($h)",
  "  $matched = if ($action -eq 'pin') { $isTop } else { -not $isTop }",
  "  if ($ok -and $matched) { Write-Output 'PIN_OK' } else { Write-Output 'PIN_FAIL' }",
  "  exit 0",
  "}",
  "if ($action -eq 'configure') {",
  "  function Apply-CompanionBounds([IntPtr]$hwnd) {",
  "    if ([AgyDartPopoutWin32]::IsIconic($hwnd) -or [AgyDartPopoutWin32]::IsZoomed($hwnd)) { [void][AgyDartPopoutWin32]::ShowWindow($hwnd, 9) }",
  "    $dpi = [AgyDartPopoutWin32]::GetSafeDpi($hwnd)",
  "    $scale = [double]$dpi / 96.0",
  "    $wa = [AgyDartPopoutWin32]::GetWorkArea($hwnd)",
  "    $waPhysW = [Math]::Max(320, $wa.Right - $wa.Left)",
  "    $waPhysH = [Math]::Max(150, $wa.Bottom - $wa.Top)",
  "    $waLogW = [double]$waPhysW / $scale",
  "    $waLogH = [double]$waPhysH / $scale",
  "    $maxLogW = [Math]::Max(320, [int][Math]::Floor($waLogW * 0.34))",
  "    $maxLogH = [Math]::Max(150, [int][Math]::Floor($waLogH - 28))",
  "    $logW = [Math]::Min([Math]::Max(320, $reqW), $maxLogW)",
  "    $logH = [Math]::Min([Math]::Max(150, $reqH), $maxLogH)",
  "    $physW = [int][Math]::Round($logW * $scale)",
  "    $physH = [int][Math]::Round($logH * $scale)",
  "    $margin = [int][Math]::Round(12 * $scale)",
  "    $posX = [Math]::Max($wa.Left, $wa.Right - $physW - $margin)",
  "    $posY = $wa.Top + $margin",
  "    $after = if ($wantPin) { [IntPtr](-1) } else { [IntPtr](-2) }",
  "    [void][AgyDartPopoutWin32]::SetWindowPos($hwnd, $after, $posX, $posY, $physW, $physH, 0x0040)",
  "    return @($physW, $physH)",
  "  }",
  "  $dims = Apply-CompanionBounds $h",
  "  Start-Sleep -Milliseconds 260",
  "  $rc = New-Object AgyDartRect",
  "  [void][AgyDartPopoutWin32]::GetWindowRect($h, [ref]$rc)",
  "  $curW = $rc.Right - $rc.Left",
  "  $curH = $rc.Bottom - $rc.Top",
  "  $topNow = [AgyDartPopoutWin32]::IsTopMost($h)",
  "  if ([Math]::Abs($curW - $dims[0]) -gt 16 -or [Math]::Abs($curH - $dims[1]) -gt 16 -or ($wantPin -and -not $topNow)) {",
  "    [void](Apply-CompanionBounds $h)",
  "    $topNow = [AgyDartPopoutWin32]::IsTopMost($h)",
  "  }",
  "  if ($topNow) { Write-Output 'CONFIG_OK_PINNED' } else { Write-Output 'CONFIG_OK_UNPINNED' }",
  "  exit 0",
  "}",
  "Write-Output 'NOOP'"
].join("\n");

function runWin32WindowAction(
  action,
  {
    title = POPOUT_WINDOW_TITLE,
    platform = process.platform,
    execFileFn = execFile,
    env = process.env,
    timeoutMs = 3500,
    extraEnv = null
  } = {}
) {
  if (platform !== "win32") {
    return Promise.resolve({ ok: false, supported: false, output: "UNSUPPORTED" });
  }
  if (execFileFn === execFile && isPopoutTestSuppressed(env)) {
    return Promise.resolve({ ok: true, supported: true, suppressedInTest: true, output: "NOT_FOUND" });
  }
  const cleanTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 120) : POPOUT_WINDOW_TITLE;
  return new Promise((resolve) => {
    try {
      execFileFn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", WIN32_WINDOW_HELPER_PS],
        {
          encoding: "utf8",
          timeout: timeoutMs,
          windowsHide: true,
          env: {
            ...env,
            ...(extraEnv || {}),
            AGY_DART_POPOUT_TITLE: cleanTitle,
            AGY_DART_POPOUT_WIN_ACTION: action
          }
        },
        (err, stdout) => {
          if (err) {
            resolve({ ok: false, supported: true, error: String(err.message || err), output: "" });
            return;
          }
          resolve({ ok: true, supported: true, output: String(stdout || "").trim() });
        }
      );
    } catch (err) {
      resolve({ ok: false, supported: true, error: String(err?.message || err), output: "" });
    }
  });
}

export async function focusExistingPopoutWindow(options = {}) {
  const { alwaysOnTop = false, ...rest } = options || {};
  const res = await runWin32WindowAction("focus", {
    ...rest,
    extraEnv: {
      AGY_DART_POPOUT_PIN: alwaysOnTop ? "1" : "0"
    }
  });
  return {
    ok: res.ok,
    supported: res.supported,
    focused: res.output === "FOCUSED",
    ...(res.suppressedInTest ? { suppressedInTest: true } : {}),
    ...(res.error ? { error: res.error } : {})
  };
}

export async function setPopoutWindowAlwaysOnTop(enabled, options = {}) {
  const action = enabled ? "pin" : "unpin";
  const res = await runWin32WindowAction(action, {
    timeoutMs: 4500,
    ...options,
    extraEnv: {
      AGY_DART_POPOUT_WAIT_MS: "1000"
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, pinned: false, error: "always_on_top_unsupported_platform" };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, pinned: Boolean(enabled), found: false, suppressedInTest: true };
  }
  if (!res.ok) {
    return { ok: false, supported: true, pinned: false, found: false, error: res.error || "win32_pin_failed" };
  }
  if (res.output === "NOT_FOUND") {
    return { ok: false, supported: true, pinned: false, found: false, error: "popout_window_not_found" };
  }
  const applied = res.output === "PIN_OK";
  return {
    ok: applied,
    supported: true,
    pinned: applied ? Boolean(enabled) : false,
    found: true,
    ...(applied ? {} : { error: "set_window_pos_failed" })
  };
}

export async function configurePopoutWindow({
  title = POPOUT_WINDOW_TITLE,
  width = DEFAULT_POPOUT_WIDTH,
  height = DEFAULT_POPOUT_HEIGHT,
  alwaysOnTop = true,
  waitMs = 4500,
  platform = process.platform,
  execFileFn = execFile,
  env = process.env
} = {}) {
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const safeWait = Number.isFinite(Number(waitMs)) ? Math.min(6000, Math.max(0, Math.floor(Number(waitMs)))) : 4500;
  const res = await runWin32WindowAction("configure", {
    title,
    platform,
    execFileFn,
    env,
    timeoutMs: safeWait + 4000,
    extraEnv: {
      AGY_DART_POPOUT_WIDTH: String(safeW),
      AGY_DART_POPOUT_HEIGHT: String(safeH),
      AGY_DART_POPOUT_PIN: alwaysOnTop ? "1" : "0",
      AGY_DART_POPOUT_WAIT_MS: String(safeWait)
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, pinned: false, found: false };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, pinned: Boolean(alwaysOnTop), found: false, suppressedInTest: true };
  }
  if (!res.ok) {
    return { ok: false, supported: true, pinned: false, found: false, error: res.error || "win32_configure_failed" };
  }
  if (res.output === "NOT_FOUND") {
    return { ok: false, supported: true, pinned: false, found: false, error: "popout_window_not_found" };
  }
  if (res.output === "CONFIG_OK_PINNED" || res.output === "CONFIG_OK_UNPINNED") {
    return {
      ok: true,
      supported: true,
      pinned: res.output === "CONFIG_OK_PINNED",
      found: true
    };
  }
  return { ok: false, supported: true, pinned: false, found: false, error: "win32_configure_unexpected_output" };
}

export async function openPopoutCompanionWindow(
  url,
  {
    width = DEFAULT_POPOUT_WIDTH,
    height = DEFAULT_POPOUT_HEIGHT,
    title = POPOUT_WINDOW_TITLE,
    focusExisting = true,
    focusPin = undefined,
    alwaysOnTop = true,
    configureAfterLaunch = true,
    platform = process.platform,
    env = process.env,
    existsSync = fs.existsSync,
    spawnFn = spawn,
    execFileFn = execFile
  } = {}
) {
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const spec = buildPopoutLaunchSpec(url, { width: safeW, height: safeH, platform, env, existsSync });
  if (!spec) {
    return { ok: false, launched: false, error: "invalid_loopback_popout_url" };
  }
  const alwaysOnTopSupported = platform === "win32";
  const wantPin = alwaysOnTopSupported && Boolean(alwaysOnTop);
  const wantFocusPin = alwaysOnTopSupported && Boolean(focusPin !== undefined ? focusPin : alwaysOnTop);

  if (spawnFn === spawn && isPopoutTestSuppressed(env)) {
    return {
      ok: true,
      launched: false,
      focusedExisting: false,
      suppressedInTest: true,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported,
      alwaysOnTop: wantPin
    };
  }

  if (focusExisting && platform === "win32") {
    const focusRes = await focusExistingPopoutWindow({
      title,
      alwaysOnTop: wantFocusPin,
      platform,
      execFileFn,
      env
    });
    if (focusRes.focused) {
      return {
        ok: true,
        launched: false,
        focusedExisting: true,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported,
        ...(wantFocusPin ? { alwaysOnTop: true } : {})
      };
    }
  }

  try {
    const child = spawnFn(spec.cmd, spec.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false
    });
    child?.on?.("error", () => {});
    child?.unref?.();

    let configured = false;
    let appliedAlwaysOnTop = false;
    if (alwaysOnTopSupported && configureAfterLaunch) {
      const cfg = await configurePopoutWindow({
        title,
        width: safeW,
        height: safeH,
        alwaysOnTop: wantPin,
        platform,
        execFileFn,
        env
      });
      configured = Boolean(cfg.ok);
      appliedAlwaysOnTop = Boolean(cfg.ok && cfg.pinned);
    }

    return {
      ok: true,
      launched: true,
      focusedExisting: false,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported,
      alwaysOnTop: appliedAlwaysOnTop,
      configured
    };
  } catch (err) {
    return {
      ok: false,
      launched: false,
      focusedExisting: false,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported,
      alwaysOnTop: false,
      error: String(err?.message || err || "popout_launch_failed")
    };
  }
}
