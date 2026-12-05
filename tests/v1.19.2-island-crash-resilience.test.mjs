import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import { ContextModeStore } from "../context/lib/store.js";
import {
  attachIslandChild,
  clearIslandRestoreState,
  closePopoutCompanionServer,
  closeRuntimeStore,
  handlePopoutMutation,
  maybeRestorePersistedIsland,
  readIslandRestoreState,
  reconcileAppSessionOverrides,
  saveIslandRestoreState
} from "../sidecars/dashboard/server.mjs";
import {
  openPopoutCompanionWindow,
  sanitizeIslandLogPath
} from "../sidecars/dashboard/popout-window.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const POPOUT_ISLAND_WIN_SCRIPT = path.join(REPO_ROOT, "sidecars", "dashboard", "popout-island-win.ps1");

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function makeFakeChild() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  return child;
}

function runProcessExitCode(cmd, args, { env, timeoutMs = 25_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error(`Process timed out after ${timeoutMs}ms\nstdout=${stdout}\nstderr=${stderr}`));
    }, timeoutMs);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

test("1. openPopoutCompanionWindow passes parentPid & validated crashLogPath strictly via env, never argv", async () => {
  assert.equal(sanitizeIslandLogPath("C:\\Temp\\agy-island.log", "win32"), "C:\\Temp\\agy-island.log");
  assert.equal(sanitizeIslandLogPath("/tmp/agy-island.log", "darwin"), "/tmp/agy-island.log");
  assert.equal(sanitizeIslandLogPath("\\\\fileserver\\share\\crash.log", "win32"), "");
  assert.equal(sanitizeIslandLogPath("//fileserver/share/crash.log", "win32"), "");
  assert.equal(sanitizeIslandLogPath("//fileserver/share/crash.log", "darwin"), "");
  assert.equal(sanitizeIslandLogPath("relative\\crash.log", "win32"), "");
  assert.equal(sanitizeIslandLogPath("relative/crash.log", "darwin"), "");
  assert.equal(sanitizeIslandLogPath("C:\\Temp\\..\\evil.log", "win32"), "");
  assert.equal(sanitizeIslandLogPath("/tmp/../evil.log", "darwin"), "");
  assert.equal(sanitizeIslandLogPath("C:\\Temp\\bad\npath.log", "win32"), "");
  assert.equal(sanitizeIslandLogPath("C:\\Temp\\bad\x00path.log", "win32"), "");

  let captured = null;
  const fakeSpawn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    const c = makeFakeChild();
    queueMicrotask(() => c.emit("spawn"));
    return c;
  };

  const validRes = await openPopoutCompanionWindow("http://127.0.0.1:45678/?popout=1", {
    platform: "win32",
    preferredBrowser: "island",
    parentPid: 42424,
    crashLogPath: "C:\\Temp\\agy-island-crash.log",
    apiToken: "secret-tok-123",
    env: { SystemRoot: "C:\\Windows" },
    existsSync: () => true,
    spawnFn: fakeSpawn
  });
  assert.equal(validRes.ok, true);
  assert.equal(validRes.mode, "island");
  assert.ok(captured, "spawnFn must be called");
  assert.equal(captured.opts.detached, false, "win32 must preserve detached: false");
  assert.equal(captured.opts.stdio, "ignore", "win32 must preserve stdio: ignore");
  assert.equal(captured.opts.windowsHide, true, "win32 must preserve windowsHide: true");
  assert.equal(captured.opts.shell, false, "win32 must preserve shell: false");
  assert.equal(captured.opts.env.AGY_DART_ISLAND_PARENT_PID, "42424");
  assert.equal(captured.opts.env.AGY_DART_ISLAND_LOG_PATH, "C:\\Temp\\agy-island-crash.log");
  const joinedArgs = captured.args.join(" ");
  assert.equal(joinedArgs.includes("42424"), false, "parentPid must never appear in argv");
  assert.equal(joinedArgs.includes("agy-island-crash.log"), false, "crashLogPath must never appear in argv");
  assert.equal(joinedArgs.includes("secret-tok-123"), false, "apiToken must never appear in argv");

  // Reject unsafe crashLogPath and invalid parentPid
  captured = null;
  await openPopoutCompanionWindow("http://127.0.0.1:45678/?popout=1", {
    platform: "win32",
    preferredBrowser: "island",
    parentPid: 1,
    crashLogPath: "\\\\evil-host\\share\\log.txt",
    env: { SystemRoot: "C:\\Windows" },
    existsSync: () => true,
    spawnFn: fakeSpawn
  });
  assert.equal(captured.opts.env.AGY_DART_ISLAND_PARENT_PID, undefined);
  assert.equal(captured.opts.env.AGY_DART_ISLAND_LOG_PATH, undefined);
});

test("2. Island restore state persists across same-host sidecar restarts, clears on host restart, and honors fallback time bounds", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-restore-"));
  const store = new ContextModeStore(path.join(tmpDir, "context.db"));
  try {
    const hostStartA = 1_750_000_000_000;
    const hostStartB = hostStartA + 60_000;
    store.open();
    reconcileAppSessionOverrides(store, hostStartA, "host-A");

    const saved = saveIslandRestoreState(
      { theme: "mocha", palette: "sakura", lang: "en", alwaysOnTop: false },
      { store, hostStartTs: hostStartA, hostSessionId: "host-A", nowMs: hostStartA + 1000 }
    );
    assert.ok(saved);
    assert.equal(saved.theme, "mocha");
    assert.equal(saved.palette, "sakura");
    assert.equal(saved.lang, "en");
    assert.equal(saved.alwaysOnTop, false);

    // Same-host Sidecar restart: reconcileAppSessionOverrides does NOT clear
    const recSame = reconcileAppSessionOverrides(store, hostStartA + 500, "host-A");
    assert.equal(recSame.cleared, false);
    const readSame = readIslandRestoreState({
      store,
      hostStartTs: hostStartA + 500,
      hostSessionId: "host-A",
      nowMs: hostStartA + 30_000
    });
    assert.ok(readSame, "state must survive same-host sidecar restart");
    assert.equal(readSame.theme, "mocha");
    assert.equal(readSame.palette, "sakura");

    // Different hostSessionId rejected by readIslandRestoreState
    assert.equal(
      readIslandRestoreState({
        store,
        hostStartTs: hostStartA,
        hostSessionId: "host-B",
        nowMs: hostStartA + 5000
      }),
      null
    );

    // Full host restart: reconcileAppSessionOverrides invokes clearSessionOverrides() -> auto-clears :session:app
    const recRestart = reconcileAppSessionOverrides(store, hostStartB, "host-B");
    assert.equal(recRestart.cleared, true);
    assert.equal(
      readIslandRestoreState({
        store,
        hostStartTs: hostStartB,
        hostSessionId: "host-B",
        nowMs: hostStartB + 1000
      }),
      null,
      "island_restore_state:session:app must be wiped automatically by clearSessionOverrides()"
    );

    // Fallback time window when hostStartTs/hostSessionId unavailable (-60s .. +5m)
    const baseNow = 1_750_100_000_000;
    saveIslandRestoreState(
      { theme: "light", palette: "macaron", lang: "zh", alwaysOnTop: true },
      { store, hostStartTs: 0, hostSessionId: "", nowMs: baseNow }
    );
    assert.ok(
      readIslandRestoreState({ store, hostStartTs: 0, hostSessionId: "", nowMs: baseNow + 4 * 60_000 }),
      "within +5m fallback window must restore"
    );
    assert.ok(
      readIslandRestoreState({ store, hostStartTs: 0, hostSessionId: "", nowMs: baseNow - 60_000 }),
      "at -60s clock skew bound must restore"
    );
    assert.equal(
      readIslandRestoreState({ store, hostStartTs: 0, hostSessionId: "", nowMs: baseNow - 60_001 }),
      null,
      "beyond -60s reverse clock skew must be rejected"
    );
    assert.equal(
      readIslandRestoreState({ store, hostStartTs: 0, hostSessionId: "", nowMs: baseNow + 5 * 60_000 + 1 }),
      null,
      "beyond +5m fallback window must be rejected"
    );
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("3. WeakSet protects restore state across sidecar kill + closeRuntimeStore, and differentiates exit codes 0 / 11 / crash", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-lifecycle-"));
  const dbPath = path.join(tmpDir, "context.db");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const origConsoleError = console.error;
  const errLogs = [];
  console.error = (...args) => errLogs.push(args.join(" "));

  try {
    closeRuntimeStore();
    process.env.AGY_DART_DB_PATH = dbPath;

    const hostTs = 1_750_200_000_000;
    // 3a. Sidecar kills island during closePopoutCompanionServer -> closeRuntimeStore() -> async exit fires AFTER store closed
    saveIslandRestoreState(
      { theme: "mocha", palette: "unit00", lang: "zh", alwaysOnTop: true },
      { hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 500 }
    );
    const killedChild = makeFakeChild();
    attachIslandChild(killedChild, { mode: "island", browser: "wpf-island" });
    closePopoutCompanionServer();
    closeRuntimeStore();
    // Simulate delayed OS process exit firing AFTER store was closed
    killedChild.exitCode = 0;
    killedChild.emit("exit", 0, null);
    killedChild.emit("close", 0, null);

    // Clear with _runtimeStore === null must be a safe no-op (must NOT reopen SQLite)
    assert.equal(clearIslandRestoreState(), false);

    // Reopen fresh store to verify persisted state was NOT deleted by sidecar kill
    const verifyStore = new ContextModeStore(dbPath);
    try {
      const kept = readIslandRestoreState({
        store: verifyStore,
        hostStartTs: hostTs,
        hostSessionId: "h1",
        nowMs: hostTs + 2000
      });
      assert.ok(kept, "sidecar-initiated termination must preserve persisted restore state");
      assert.equal(kept.palette, "unit00");
    } finally {
      verifyStore.close();
    }

    // 3b. Active child exit code === 11 (mutex busy duplicate): preserves state, logs no error
    saveIslandRestoreState(
      { theme: "light", palette: "macaron", lang: "zh", alwaysOnTop: true },
      { hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 3000 }
    );
    const dupChild = makeFakeChild();
    attachIslandChild(dupChild, { mode: "island", browser: "wpf-island" });
    dupChild.exitCode = 11;
    dupChild.emit("exit", 11, null);
    assert.equal(errLogs.length, 0, "exit code 11 must not log an unexpected crash error");
    assert.ok(
      readIslandRestoreState({ hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 4000 }),
      "exit code 11 must preserve restore state"
    );

    // 3c. Active child exit code === 0 (user closed): clears restore state, logs no error
    const userChild = makeFakeChild();
    attachIslandChild(userChild, { mode: "island", browser: "wpf-island" });
    userChild.exitCode = 0;
    userChild.emit("exit", 0, null);
    assert.equal(errLogs.length, 0, "normal exit 0 must not log an error");
    assert.equal(
      readIslandRestoreState({ hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 5000 }),
      null,
      "user close (exit 0) must clear restore state"
    );

    // 3d. Active child unexpected crash (exit code 1): logs clean error and clears restore state
    saveIslandRestoreState(
      { theme: "light", palette: "classic", lang: "en", alwaysOnTop: true },
      { hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 6000 }
    );
    const crashChild = makeFakeChild();
    attachIslandChild(crashChild, { mode: "island", browser: "wpf-island" });
    crashChild.exitCode = 1;
    crashChild.emit("exit", 1, null);
    assert.equal(errLogs.length, 1, "unexpected non-zero exit must log diagnostic error");
    assert.ok(errLogs[0].includes("code=1"), `expected code=1 in error log: ${errLogs[0]}`);
    assert.equal(
      readIslandRestoreState({ hostStartTs: hostTs, hostSessionId: "h1", nowMs: hostTs + 7000 }),
      null,
      "unexpected crash must clear restore state to prevent crash loop"
    );

    // 3e. handlePopoutMutation forwards parentPid and switches restore state cleanly
    let seenParentPid = null;
    const openIsland = await handlePopoutMutation(
      { action: "open", theme: "mocha", palette: "sakura", lang: "en", alwaysOnTop: true },
      {
        resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:45679/?popout=1", token: "tok-1", reused: false }),
        openWindowFn: async (url, opts) => {
          seenParentPid = opts.parentPid;
          return { ok: true, launched: true, focusedExisting: false, url, mode: "island", browser: "wpf-island", alwaysOnTop: true, alwaysOnTopSupported: true };
        },
        platform: "win32"
      }
    );
    assert.equal(openIsland.ok, true);
    assert.equal(seenParentPid, process.pid, "handlePopoutMutation must pass process.pid as parentPid");
    const afterOpen = readIslandRestoreState({ nowMs: Date.now() });
    assert.ok(afterOpen, "opening island must persist restore state");
    assert.equal(afterOpen.palette, "sakura");

    // Switching back to browser app mode clears island restore state
    await handlePopoutMutation(
      { action: "open" },
      {
        resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:45679/?popout=1", token: "tok-1", reused: false }),
        openWindowFn: async (url) => ({ ok: true, launched: true, focusedExisting: false, url, mode: "app", browser: "edge", alwaysOnTop: true, alwaysOnTopSupported: true }),
        platform: "win32"
      }
    );
    assert.equal(readIslandRestoreState({ nowMs: Date.now() }), null, "switching to browser mode must clear island restore state");
  } finally {
    console.error = origConsoleError;
    closeRuntimeStore();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("4. maybeRestorePersistedIsland respects test/disable guards and restores when allowed", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-autorestore-"));
  const store = new ContextModeStore(path.join(tmpDir, "context.db"));
  try {
    const hostTs = 1_750_300_000_000;
    saveIslandRestoreState(
      { theme: "mocha", palette: "macaron", lang: "zh", alwaysOnTop: true },
      { store, hostStartTs: hostTs, hostSessionId: "h-restore", nowMs: hostTs + 1000 }
    );

    let called = 0;
    const spyOpen = async (saved) => {
      called += 1;
      return { ok: true, saved };
    };

    const r1 = await maybeRestorePersistedIsland({
      store,
      env: { NODE_TEST_CONTEXT: "child-v8" },
      hostStartTs: hostTs,
      hostSessionId: "h-restore",
      openPopoutFn: spyOpen
    });
    assert.equal(r1.attempted, false);
    assert.equal(r1.reason, "suppressed");

    const r2 = await maybeRestorePersistedIsland({
      store,
      env: { AGY_DART_TEST_SUPPRESS_POPOUT: "1" },
      hostStartTs: hostTs,
      hostSessionId: "h-restore",
      openPopoutFn: spyOpen
    });
    assert.equal(r2.attempted, false);
    assert.equal(r2.reason, "suppressed");

    const r3 = await maybeRestorePersistedIsland({
      store,
      env: { AGY_DART_DISABLE_ISLAND_AUTORESTORE: "1" },
      hostStartTs: hostTs,
      hostSessionId: "h-restore",
      openPopoutFn: spyOpen
    });
    assert.equal(r3.attempted, false);
    assert.equal(r3.reason, "suppressed");

    const r4 = await maybeRestorePersistedIsland({
      store,
      env: {},
      hostStartTs: hostTs,
      hostSessionId: "h-restore",
      isShuttingDown: () => true,
      openPopoutFn: spyOpen
    });
    assert.equal(r4.attempted, false);
    assert.equal(r4.reason, "suppressed");
    assert.equal(called, 0);

    const rOk = await maybeRestorePersistedIsland({
      store,
      env: {},
      hostStartTs: hostTs,
      hostSessionId: "h-restore",
      nowMs: hostTs + 2000,
      openPopoutFn: spyOpen
    });
    assert.equal(rOk.attempted, true);
    assert.equal(rOk.reason, "restored");
    assert.equal(called, 1);
    assert.equal(rOk.state.theme, "mocha");
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("5. Windows WPF Dynamic Island crash shield, crash log, parent-PID liveness (exit 10), and mutex grace wait (exit 11)", async () => {
  const winBuf = fs.readFileSync(POPOUT_ISLAND_WIN_SCRIPT);
  assert.equal(winBuf[0] === 0xef && winBuf[1] === 0xbb && winBuf[2] === 0xbf, true, "UTF-8 BOM must be preserved");
  const winSrc = winBuf.toString("utf8");
  const winSrcNoBom = winSrc.replace(/^\uFEFF/, "");
  const trimmedLines = winSrcNoBom.trimEnd().split(/\r?\n/);
  assert.equal(trimmedLines[trimmedLines.length - 1], "[void]$window.ShowDialog()", "last line must remain [void]$window.ShowDialog()");
  for (const forbidden of ["Microsoft YaHei", "Segoe UI", "Consolas", "Arial", "Helvetica", "PingFang", "SimSun", "SimHei"]) {
    assert.equal(winSrcNoBom.includes(forbidden), false, `must not contain forbidden font: ${forbidden}`);
  }

  if (process.platform !== "win32") return;

  // 5a. PowerShell 5.1 AST 0 errors
  const { stdout: astOut } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:TARGET_PS1,[ref]$t,[ref]$e);if($e.Count -gt 0){$e|ForEach-Object{$_.ToString()};exit 1};'AST_OK'`
    ],
    { encoding: "utf8", windowsHide: true, env: { ...process.env, TARGET_PS1: POPOUT_ISLAND_WIN_SCRIPT } }
  );
  assert.ok(astOut.includes("AST_OK"), "popout-island-win.ps1 must pass PS 5.1 AST with 0 errors");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-wpf-crash-"));
  const mockServer = http.createServer((req, res) => {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false }));
  });
  const { baseUrl } = await listenEphemeral(mockServer);

  try {
    // 5b. Dispatcher unhandled exception survival + crash log write + live parent PID ignores 15 Handle-NetError calls
    const crashLog = path.join(tmpDir, "island-crash.log");
    const uniqueMutex1 = `Local\\AgyDartCrashShield_${Date.now()}_1`;
    const harness1 = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$src = [System.IO.File]::ReadAllText($env:TARGET_PS1, [System.Text.Encoding]::UTF8)",
      "$idx = $src.LastIndexOf('[void]$window.ShowDialog()')",
      "if ($idx -lt 0) { throw 'SHOWDIALOG_NOT_FOUND' }",
      `$headless = ($src.Substring(0, $idx) -replace 'Local\\\\AgyDartCompanionIsland', '${uniqueMutex1}').Replace('Position-Window $DockPosition $false', '$window.Left = -2600; $window.Top = -2600')`,
      "$tail = @'",
      "$script:survived = $false",
      "$script:netBefore = 0",
      "$script:netCount = 0",
      "$script:stillLoaded = $false",
      "$script:tCheck = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tCheck.Interval = [TimeSpan]::FromMilliseconds(220)",
      "$script:tCheck.Add_Tick({",
      "  $script:tCheck.Stop()",
      "  $script:netBefore = $state.ConsecutiveErrors",
      "  for ($i = 0; $i -lt 15; $i++) { Handle-NetError }",
      "  $script:netCount = $state.ConsecutiveErrors",
      "  $script:stillLoaded = $window.IsLoaded",
      "  $script:survived = $true",
      "  $window.Close()",
      "})",
      "$window.Add_Loaded({",
      "  $window.Left = -2600; $window.Top = -2600",
      "  $window.Dispatcher.BeginInvoke([System.Action]{ throw 'SIMULATED_DISPATCHER_ERR' }) | Out-Null",
      "  $script:tCheck.Start()",
      "})",
      "[void]$window.ShowDialog()",
      "Write-Output ('SHIELD_OK|' + $script:survived + '|' + $script:netBefore + '|' + $script:netCount + '|' + $script:stillLoaded)",
      "'@",
      "Invoke-Expression ($headless + \"`n\" + $tail)"
    ].join("\n");

    const { stdout: out1, stderr: err1 } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", harness1],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 35_000,
        env: {
          ...process.env,
          TARGET_PS1: POPOUT_ISLAND_WIN_SCRIPT,
          AGY_DART_ISLAND_API_BASE: baseUrl,
          AGY_DART_ISLAND_TOKEN: "tok-crash-test",
          AGY_DART_ISLAND_PARENT_PID: String(process.pid),
          AGY_DART_ISLAND_LOG_PATH: crashLog,
          AGY_DART_ISLAND_HOST_ONLY: "0",
          AGY_DART_ISLAND_DEMO: "0"
        }
      }
    );
    assert.equal(err1.trim(), "", `WPF shield harness must produce empty stderr, got:\n${err1}`);
    const shieldLine = out1.split(/\r?\n/).find((l) => l.startsWith("SHIELD_OK|"));
    assert.ok(shieldLine, `WPF shield harness failed:\n${out1}`);
    const [, survivedStr, netBeforeStr, netCountStr, stillLoadedStr] = shieldLine.trim().split("|");
    assert.equal(survivedStr, "True", `window must survive Dispatcher exception: ${shieldLine}`);
    assert.equal(stillLoadedStr, "True", `window must stay loaded after 15 net errors while parent alive: ${shieldLine}`);
    assert.ok(Number(netCountStr) >= 15, `expected >= 15 consecutive errors, got ${shieldLine}`);
    assert.equal(Number(netCountStr) - Number(netBeforeStr), 15, `all 15 manual Handle-NetError calls must execute: ${shieldLine}`);
    assert.equal(fs.existsSync(crashLog), true, "crash log file must be created");
    const logBody = fs.readFileSync(crashLog, "utf8");
    assert.ok(logBody.includes("SIMULATED_DISPATCHER_ERR"), `crash log must contain simulated error:\n${logBody}`);

    // 5c. Dead parent PID exits proactively within ~2-4s with real exit code 10
    const shortChild = spawn(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true, stdio: "ignore" });
    const deadPid = shortChild.pid;
    await new Promise((resolve) => shortChild.once("exit", resolve));
    assert.ok(Number.isInteger(deadPid) && deadPid > 1);

    const uniqueMutex2 = `Local\\AgyDartDeadParent_${Date.now()}_2`;
    const tempPs1Dead = path.join(tmpDir, "island-dead-parent.ps1");
    const deadScriptSrc = winSrcNoBom
      .replace(/Local\\AgyDartCompanionIsland/g, uniqueMutex2)
      .replace("Position-Window $DockPosition $false", "$window.Left = -2600; $window.Top = -2600");
    fs.writeFileSync(tempPs1Dead, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(deadScriptSrc, "utf8")]));

    const t0 = Date.now();
    const deadRes = await runProcessExitCode(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-File", tempPs1Dead],
      {
        timeoutMs: 20_000,
        env: {
          ...process.env,
          AGY_DART_ISLAND_API_BASE: baseUrl,
          AGY_DART_ISLAND_TOKEN: "tok-dead-pid",
          AGY_DART_ISLAND_PARENT_PID: String(deadPid),
          AGY_DART_ISLAND_LOG_PATH: path.join(tmpDir, "dead-parent.log"),
          AGY_DART_ISLAND_HOST_ONLY: "0",
          AGY_DART_ISLAND_DEMO: "0"
        }
      }
    );
    const elapsedDead = Date.now() - t0;
    assert.equal(deadRes.stderr.trim(), "", `dead parent PID run must produce empty stderr:\n${deadRes.stderr}`);
    assert.equal(deadRes.code, 10, `dead parent PID must exit with code 10 (got ${deadRes.code}, stdout=${deadRes.stdout}, stderr=${deadRes.stderr})`);
    assert.ok(elapsedDead < 15_000, `dead parent PID must exit promptly (took ${elapsedDead}ms)`);

    // 5d. Mutex grace wait: (i) deterministic stdin handover proves WaitOne(4500) acquires lock when holder releases
    const uniqueMutexHandover = `Local\\AgyDartMutexHandover_${Date.now()}_3`;
    const tempPs1Handover = path.join(tmpDir, "island-handover.ps1");
    const handoverSrc = winSrcNoBom
      .replace(/Local\\AgyDartCompanionIsland/g, uniqueMutexHandover)
      .replace(
        "$acquired = [bool]$singleMutex.WaitOne(4500)",
        "Write-Output 'WAIT_ENTERED'; [Console]::Out.Flush(); $acquired = [bool]$singleMutex.WaitOne(4500)"
      )
      .replace(
        "[void]$window.ShowDialog()",
        "Write-Output ('HANDOVER_ACQUIRED|' + $mutexCreated + '|' + $script:ownsSingleMutex)\n$window.Close()"
      );
    fs.writeFileSync(tempPs1Handover, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(handoverSrc, "utf8")]));

    const holderReleaseCmd = [
      `$m = New-Object System.Threading.Mutex($true, '${uniqueMutexHandover}')`,
      "Write-Output 'LOCKED'",
      "[Console]::Out.Flush()",
      "[void][Console]::In.ReadLine()",
      "$m.ReleaseMutex()",
      "$m.Dispose()"
    ].join("; ");
    const holder1 = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", holderReleaseCmd], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    try {
      await new Promise((resolve, reject) => {
        let buf = "";
        let locked = false;
        holder1.stdout.on("data", (d) => {
          buf += d.toString("utf8");
          if (!locked && buf.includes("LOCKED")) {
            locked = true;
            resolve();
          }
        });
        holder1.once("exit", (code) => {
          if (!locked) reject(new Error(`holder1 exited early before LOCKED (code=${code}, out=${buf})`));
        });
        holder1.once("error", reject);
      });

      const handoverRes = await new Promise((resolve, reject) => {
        const child = spawn(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-STA", "-File", tempPs1Handover],
          {
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              ...process.env,
              AGY_DART_ISLAND_API_BASE: baseUrl,
              AGY_DART_ISLAND_DEMO: "0"
            }
          }
        );
        let stdout = "";
        let stderr = "";
        let releaseSent = false;
        child.stdout.on("data", (d) => {
          stdout += d.toString("utf8");
          if (!releaseSent && stdout.includes("WAIT_ENTERED")) {
            releaseSent = true;
            setTimeout(() => {
              try {
                holder1.stdin.write("RELEASE\n");
                holder1.stdin.end();
              } catch {}
            }, 150);
          }
        });
        child.stderr.on("data", (d) => {
          stderr += d.toString("utf8");
        });
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          reject(new Error(`handover child timed out\nstdout=${stdout}\nstderr=${stderr}`));
        }, 20_000);
        child.once("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once("exit", (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal, stdout, stderr });
        });
      });

      assert.equal(handoverRes.stderr.trim(), "", `handover must produce empty stderr:\n${handoverRes.stderr}`);
      assert.equal(handoverRes.code, 0, `second instance must acquire mutex within grace window (code=${handoverRes.code}, stderr=${handoverRes.stderr})`);
      assert.ok(handoverRes.stdout.includes("WAIT_ENTERED"), `second instance must enter WaitOne(4500), got: ${handoverRes.stdout}`);
      assert.ok(handoverRes.stdout.includes("HANDOVER_ACQUIRED|False|True"), `expected HANDOVER_ACQUIRED|False|True, got: ${handoverRes.stdout}`);
    } finally {
      try {
        holder1.kill();
      } catch {}
    }

    // (ii) Mutex held longer than 4500ms -> exits with code 11
    const uniqueMutexBusy = `Local\\AgyDartMutexBusy_${Date.now()}_4`;
    const tempPs1Busy = path.join(tmpDir, "island-busy.ps1");
    const busySrc = winSrcNoBom.replace(/Local\\AgyDartCompanionIsland/g, uniqueMutexBusy);
    fs.writeFileSync(tempPs1Busy, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(busySrc, "utf8")]));

    const holderBusyCmd = [
      `$m = New-Object System.Threading.Mutex($true, '${uniqueMutexBusy}')`,
      "Write-Output 'BUSY_LOCKED'",
      "[Console]::Out.Flush()",
      "Start-Sleep -Seconds 25",
      "$m.ReleaseMutex()",
      "$m.Dispose()"
    ].join("; ");
    const holder2 = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", holderBusyCmd], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    try {
      await new Promise((resolve, reject) => {
        let buf = "";
        let locked = false;
        holder2.stdout.on("data", (d) => {
          buf += d.toString("utf8");
          if (!locked && buf.includes("BUSY_LOCKED")) {
            locked = true;
            resolve();
          }
        });
        holder2.once("exit", (code) => {
          if (!locked) reject(new Error(`holder2 exited early before BUSY_LOCKED (code=${code}, out=${buf})`));
        });
        holder2.once("error", reject);
      });
      const busyRes = await runProcessExitCode(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-STA", "-File", tempPs1Busy],
        {
          timeoutMs: 20_000,
          env: {
            ...process.env,
            AGY_DART_ISLAND_API_BASE: baseUrl,
            AGY_DART_ISLAND_DEMO: "0"
          }
        }
      );
      assert.equal(busyRes.stderr.trim(), "", `mutex contention timeout must produce empty stderr:\n${busyRes.stderr}`);
      assert.equal(busyRes.code, 11, `mutex contention timeout must exit with code 11 (got ${busyRes.code}, stderr=${busyRes.stderr})`);
    } finally {
      try {
        holder2.kill();
      } catch {}
    }
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((resolve) => mockServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
