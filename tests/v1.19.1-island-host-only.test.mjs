import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

import {
  ISLAND_STATE_ROUTE,
  ISLAND_STREAM_ROUTE,
  POPOUT_ROUTE,
  closeRuntimeStore,
  createStandaloneServer
} from "../sidecars/dashboard/server.mjs";
import { openPopoutCompanionWindow } from "../sidecars/dashboard/popout-window.mjs";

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

function httpRequest(baseUrl, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test("1. Dynamic Island hostOnly toggle defaults ON, validates/persists via SQLite, pushes SSE, and propagates env-only", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-host-only-"));
  const dbPath = path.join(tmpDir, "context.db");
  const prevDb = process.env.AGY_DART_DB_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  closeRuntimeStore();

  let server1 = null;
  let server2 = null;
  let sseReq = null;
  try {
    let openReceivedHostOnly = null;
    server1 = createStandaloneServer({
      safetyRemotePollMs: 0,
      popoutOptions: {
        platform: "win32",
        openWindowFn: async (url, opts) => {
          openReceivedHostOnly = opts.hostOnly;
          return {
            ok: true,
            launched: true,
            focusedExisting: false,
            url,
            mode: "island",
            browser: "wpf-island",
            alwaysOnTopSupported: true,
            alwaysOnTop: true
          };
        }
      }
    });
    const { baseUrl: url1 } = await listenEphemeral(server1);
    const csrf1 = server1._agyDartCsrfToken;
    const jsonHeaders1 = { "X-Agy-Dart-Token": csrf1, "Content-Type": "application/json" };

    // Default hostOnly must be true
    const statusInit = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders1,
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(statusInit.status, 200);
    assert.equal(statusInit.json.ok, true);
    assert.equal(statusInit.json.hostOnly, true, "hostOnly must default to true");

    // Non-boolean enabled must fail validation with HTTP 400
    const badToggle = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders1,
      body: JSON.stringify({ action: "setHostOnly", enabled: "off" })
    });
    assert.equal(badToggle.status, 400);

    // open forwards persisted hostOnly=true
    const openRes1 = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders1,
      body: JSON.stringify({ action: "open", focusExisting: false })
    });
    assert.equal(openRes1.status, 200);
    assert.equal(openReceivedHostOnly, true);

    // Subscribe to /api/island-stream SSE before toggling
    const sseEvents = [];
    const u1 = new URL(`${ISLAND_STREAM_ROUTE}?autoFollow=1`, url1);
    await new Promise((resolve, reject) => {
      sseReq = http.request(
        {
          hostname: u1.hostname,
          port: u1.port,
          path: u1.pathname + u1.search,
          method: "GET",
          headers: { "X-Agy-Dart-Token": csrf1 }
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          let buf = "";
          res.on("data", (chunk) => {
            buf += chunk.toString("utf8");
            let idx;
            while ((idx = buf.indexOf("\n\n")) >= 0) {
              const frame = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
              if (dataLine) {
                sseEvents.push(JSON.parse(dataLine.slice(6)));
                if (sseEvents.length === 1) resolve();
              }
            }
          });
          res.on("end", () => {
            if (sseEvents.length === 0) reject(new Error("SSE closed before initial snapshot"));
          });
        }
      );
      sseReq.on("error", reject);
      sseReq.end();
    });
    assert.equal(sseEvents[0].status.hostOnly, true);

    // Toggle OFF -> SSE pushes immediately
    const toggleOff = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders1,
      body: JSON.stringify({ action: "setHostOnly", enabled: false })
    });
    assert.equal(toggleOff.status, 200);
    assert.equal(toggleOff.json.ok, true);
    assert.equal(toggleOff.json.hostOnly, false);

    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && !sseEvents.some((e) => e.status?.hostOnly === false)) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(
      sseEvents.some((e) => e.status?.hostOnly === false),
      "SSE /api/island-stream must immediately push status.hostOnly=false"
    );

    // openPopoutCompanionWindow propagates AGY_DART_ISLAND_HOST_ONLY via env only (never argv)
    const spawned = [];
    const fakeSpawn = (_cmd, args, opts) => {
      spawned.push({ args, env: opts?.env || {} });
      return { pid: 23456, once: (ev, fn) => { if (ev === "spawn") queueMicrotask(fn); }, off() {}, unref() {} };
    };
    await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
      platform: "win32",
      hostOnly: false,
      spawnFn: fakeSpawn,
      existsSync: () => true
    });
    await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
      platform: "win32",
      hostOnly: true,
      spawnFn: fakeSpawn,
      existsSync: () => true
    });
    assert.equal(spawned[0].env.AGY_DART_ISLAND_HOST_ONLY, "0");
    assert.equal(spawned[1].env.AGY_DART_ISLAND_HOST_ONLY, "1");
    assert.equal(spawned[0].args.join(" ").includes("HOST_ONLY"), false, "hostOnly must never leak in argv");

    // Restart server against the SAME SQLite DB -> hostOnly=false must persist
    sseReq.destroy();
    sseReq = null;
    server1.closeAllConnections?.();
    await new Promise((resolve) => server1.close(resolve));
    server1 = null;
    closeRuntimeStore();

    let openReceivedAfterRestart = null;
    server2 = createStandaloneServer({
      safetyRemotePollMs: 0,
      popoutOptions: {
        platform: "win32",
        openWindowFn: async (url, opts) => {
          openReceivedAfterRestart = opts.hostOnly;
          return {
            ok: true,
            launched: true,
            focusedExisting: false,
            url,
            mode: "island",
            browser: "wpf-island",
            alwaysOnTopSupported: true,
            alwaysOnTop: true
          };
        }
      }
    });
    const { baseUrl: url2 } = await listenEphemeral(server2);
    const csrf2 = server2._agyDartCsrfToken;
    const jsonHeaders2 = { "X-Agy-Dart-Token": csrf2, "Content-Type": "application/json" };

    const statusAfterRestart = await httpRequest(url2, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders2,
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(statusAfterRestart.status, 200);
    assert.equal(statusAfterRestart.json.hostOnly, false, "hostOnly=false must persist across restart");

    const stateAfterRestart = await httpRequest(url2, "GET", `${ISLAND_STATE_ROUTE}?autoFollow=1`, {
      headers: { "X-Agy-Dart-Token": csrf2 }
    });
    assert.equal(stateAfterRestart.json.status.hostOnly, false);

    await httpRequest(url2, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders2,
      body: JSON.stringify({ action: "open", focusExisting: false })
    });
    assert.equal(openReceivedAfterRestart, false, "open after restart must forward persisted hostOnly=false");

    const toggleOn = await httpRequest(url2, "POST", POPOUT_ROUTE, {
      headers: jsonHeaders2,
      body: JSON.stringify({ action: "setHostOnly", enabled: true })
    });
    assert.equal(toggleOn.status, 200);
    assert.equal(toggleOn.json.hostOnly, true);
  } finally {
    try {
      sseReq?.destroy();
    } catch {}
    if (server1?.listening) {
      server1.closeAllConnections?.();
      await new Promise((resolve) => server1.close(resolve));
    }
    if (server2?.listening) {
      server2.closeAllConnections?.();
      await new Promise((resolve) => server2.close(resolve));
    }
    closeRuntimeStore();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("2. Windows WPF Dynamic Island compiles Win32 foreground hook, matches host paths, fits Row 0, toggles cleanly, and hides/restores ShowDialog window", async () => {
  const serverSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "dashboard", "server.mjs"), "utf8");
  const cliOpenMatch = serverSrc.match(/const runCliOpen = openPopoutCompanionWindow\([\s\S]*?\)\.then\(/);
  assert.ok(cliOpenMatch, "standalone CLI --popout branch must exist in server.mjs");
  assert.ok(
    cliOpenMatch[0].includes("hostOnly: resolvePopoutHostOnly()"),
    "standalone CLI --popout branch must forward persisted hostOnly preference"
  );

  const winBuf = fs.readFileSync(POPOUT_ISLAND_WIN_SCRIPT);
  assert.equal(winBuf[0] === 0xef && winBuf[1] === 0xbb && winBuf[2] === 0xbf, true, "UTF-8 BOM must be preserved");
  const winSrc = winBuf.toString("utf8");
  assert.ok(winSrc.includes('x:Name="HostOnlyBtn"') && winSrc.includes("SetWinEventHook") && winSrc.includes("SetOverlayVisible"));
  assert.ok(winSrc.includes("AGY_DART_ISLAND_HOST_ONLY") && winSrc.includes("setHostOnly") && winSrc.includes('ShowActivated="False"'));
  for (const forbidden of ["Microsoft YaHei", "Segoe UI", "Consolas", "Arial", "Helvetica", "PingFang", "SimSun", "SimHei"]) {
    assert.equal(winSrc.includes(forbidden), false, `must not contain forbidden font: ${forbidden}`);
  }

  if (process.platform !== "win32") return;

  const popoutBodies = [];
  const mockServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (req.headers["x-agy-dart-token"] !== "tok-hostonly-wpf") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (reqUrl.pathname === POPOUT_ROUTE && req.method === "POST") {
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        popoutBodies.push(parsed);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, hostOnly: Boolean(parsed?.enabled), prefsSeq: popoutBodies.length }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  const { baseUrl } = await listenEphemeral(mockServer);
  try {
    const runWpfHarness = async (initHostOnlyEnv, tailLines) => {
      const harness = [
        "$ErrorActionPreference = 'Stop'",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "$src = [System.IO.File]::ReadAllText($env:TARGET_PS1, [System.Text.Encoding]::UTF8)",
        "$idx = $src.LastIndexOf('[void]$window.ShowDialog()')",
        "if ($idx -lt 0) { throw 'SHOWDIALOG_NOT_FOUND' }",
        "$headless = $src.Substring(0, $idx) -replace 'Local\\\\AgyDartCompanionIsland', ('Local\\AgyDartHostOnlyTest' + [Guid]::NewGuid().ToString('N').Substring(0,8))",
        "$tail = @'",
        ...tailLines,
        "'@",
        "Invoke-Expression ($headless + \"`n\" + $tail)"
      ].join("\n");
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-STA", "-Command", harness],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 35_000,
          env: {
            ...process.env,
            TARGET_PS1: POPOUT_ISLAND_WIN_SCRIPT,
            AGY_DART_ISLAND_API_BASE: baseUrl,
            AGY_DART_ISLAND_TOKEN: "tok-hostonly-wpf",
            AGY_DART_ISLAND_LANG: "zh",
            AGY_DART_ISLAND_HOST_ONLY: initHostOnlyEnv,
            AGY_DART_ISLAND_DEMO: "0"
          }
        }
      );
      return stdout;
    };

    // Harness 0: PowerShell 5.1 AST syntax check (0 parse errors)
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
    assert.ok(astOut.includes("AST_OK"), "popout-island-win.ps1 must pass PowerShell 5.1 AST parser with 0 errors");

    // Harness 1: Path matching matrix, Row 0 true worst-case width (ZH AutoFollow=true & EN AutoFollow=false with UpdateLayout), toggle UI + menu + bilingual + POST setHostOnly
    const out1 = await runWpfHarness("1", [
      "$state.QuotaAvailable = $true; $state.ShowQuota = $true; $state.KeepaliveMax = 20; $state.KeepaliveOn = $false; $state.AutoFollow = $true",
      "Apply-StaticThemeAndLang $true",
      "Apply-VisualState $true",
      "Recalibrate-CardHeight",
      "$pAgy = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Users\\Admin\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe')",
      "$pAgyIde = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Program Files\\Antigravity IDE\\Antigravity IDE.exe')",
      "$pElec = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('D:\\apps\\Antigravity\\electron.exe')",
      "$pBare = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('Antigravity')",
      "$pChrome = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')",
      "$pEdge = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')",
      "$pCode = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Program Files\\Microsoft VS Code\\Code.exe')",
      "$pNotepad = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('C:\\Users\\dev\\antigravity\\notepad.exe')",
      "$pEmpty = [AgyDartIsland.IslandWin32]::IsHostProcessImagePath('')",
      "$row0 = $el['ExpandedView'].Children[0]",
      "$inf = New-Object System.Windows.Size([double]::PositiveInfinity, [double]::PositiveInfinity)",
      "$row0.Measure($inf); $row0.Arrange((New-Object System.Windows.Rect($row0.DesiredSize))); $row0.UpdateLayout(); $row0.Measure($inf)",
      "$row0Zh = [Math]::Ceiling($row0.DesiredSize.Width)",
      "$menuHeaderZh = [string]$script:miHostOnly.Header",
      "$tipOnZh = [string]$el['HostOnlyBtn'].ToolTip",
      "$bgOn = [string]$el['HostOnlyBtn'].Background",
      "$state.Lang = 'en'; $state.AutoFollow = $false; Apply-VisualState $true",
      "$row0.Measure($inf); $row0.Arrange((New-Object System.Windows.Rect($row0.DesiredSize))); $row0.UpdateLayout(); $row0.Measure($inf)",
      "$row0En = [Math]::Ceiling($row0.DesiredSize.Width)",
      "$menuHeaderEn = [string]$script:miHostOnly.Header",
      "$state.Lang = 'zh'; $state.AutoFollow = $true; Apply-VisualState $true",
      "$initChecked = [bool]$script:miHostOnly.IsChecked",
      "Set-IslandHostOnly $false $true",
      "$offChecked = [bool]$script:miHostOnly.IsChecked",
      "$bgOff = [string]$el['HostOnlyBtn'].Background",
      "$tipOffZh = [string]$el['HostOnlyBtn'].ToolTip",
      "Set-IslandHostOnly $true $true",
      "$backChecked = [bool]$script:miHostOnly.IsChecked",
      "$script:frame = New-Object System.Windows.Threading.DispatcherFrame",
      "$script:tWait = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tWait.Interval = [TimeSpan]::FromMilliseconds(450)",
      "$script:tWait.Add_Tick({ $script:tWait.Stop(); $script:frame.Continue = $false })",
      "$script:tWait.Start()",
      "[System.Windows.Threading.Dispatcher]::PushFrame($script:frame)",
      "try { [AgyDartIsland.IslandWin32]::DetachWindow() } catch {}",
      "try { $netClient.Stop() } catch {}",
      "try { $spring.Dispose() } catch {}",
      "try { $singleMutex.ReleaseMutex() } catch {}",
      "try { $singleMutex.Dispose() } catch {}",
      "Write-Output ('HOST_ONLY_OK|' + $pAgy + '|' + $pAgyIde + '|' + $pElec + '|' + $pBare + '|' + $pChrome + '|' + $pEdge + '|' + $pCode + '|' + $pNotepad + '|' + $pEmpty + '|' + $row0Zh + '|' + $row0En + '|' + $initChecked + '|' + $offChecked + '|' + $backChecked + '|' + ($bgOn -ne $bgOff) + '|' + ($tipOnZh -ne $tipOffZh) + '|' + ($menuHeaderZh -ne $menuHeaderEn))"
    ]);

    const line1 = out1.split(/\r?\n/).find((l) => l.startsWith("HOST_ONLY_OK|"));
    assert.ok(line1, `WPF hostOnly harness 1 failed:\n${out1}`);
    const [
      ,
      pAgy,
      pAgyIde,
      pElec,
      pBare,
      pChrome,
      pEdge,
      pCode,
      pNotepad,
      pEmpty,
      row0Zh,
      row0En,
      initChecked,
      offChecked,
      backChecked,
      bgChanged,
      tipChanged,
      menuLangChanged
    ] = line1.split("|");

    assert.equal(pAgy, "True", "Antigravity.exe must match");
    assert.equal(pAgyIde, "True", "Antigravity IDE.exe must match");
    assert.equal(pElec, "True", "Electron under Antigravity dir must match");
    assert.equal(pBare, "True", "bare Antigravity process name fallback must match");
    assert.equal(pChrome, "False", "Chrome must NOT match");
    assert.equal(pEdge, "False", "Edge must NOT match");
    assert.equal(pCode, "False", "VS Code must NOT match");
    assert.equal(pNotepad, "False", "unrelated exe inside an antigravity folder must NOT match");
    assert.equal(pEmpty, "False", "empty path must NOT match");
    assert.ok(Number(row0Zh) >= 285 && Number(row0Zh) <= 322, `Row 0 ZH worst-case width must be measured accurately and fit in 322 DIP (got ${row0Zh})`);
    assert.ok(Number(row0En) > Number(row0Zh) && Number(row0En) <= 322, `Row 0 EN worst-case width must re-measure wider than ZH and fit in 322 DIP (got EN=${row0En}, ZH=${row0Zh})`);
    assert.equal(initChecked, "True");
    assert.equal(offChecked, "False");
    assert.equal(backChecked, "True");
    assert.equal(bgChanged, "True", "HostOnlyBtn highlight brush must change between ON and OFF");
    assert.equal(tipChanged, "True", "HostOnlyBtn tooltip must change between ON and OFF");
    assert.equal(menuLangChanged, "True", "context menu header must localize on lang switch");

    const setHostCalls = popoutBodies.filter((b) => b && b.action === "setHostOnly");
    assert.equal(setHostCalls.length, 2, `expected 2 setHostOnly POSTs, got ${JSON.stringify(setHostCalls)}`);
    assert.equal(setHostCalls[0].enabled, false);
    assert.equal(setHostCalls[1].enabled, true);

    // Harness 2: Boot with AGY_DART_ISLAND_HOST_ONLY=0 + live ShowDialog hide/restore via SetOverlayVisible
    const out2 = await runWpfHarness("0", [
      "$window.Left = -2400; $window.Top = -2400",
      "$script:visSeq = @()",
      "$script:step = 0",
      "$script:tVis = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tVis.Interval = [TimeSpan]::FromMilliseconds(110)",
      "$script:tVis.Add_Tick({",
      "  $script:step++",
      "  if ($script:step -eq 1) {",
      "    $script:visSeq += ('INIT:' + $state.HostOnly + ':' + $script:miHostOnly.IsChecked + ':' + [AgyDartIsland.IslandWin32]::IsOverlayVisible($window))",
      "    [void][AgyDartIsland.IslandWin32]::SetOverlayVisible($window, $false, $false)",
      "    $script:visSeq += ('HIDDEN:' + [AgyDartIsland.IslandWin32]::IsOverlayVisible($window))",
      "  } elseif ($script:step -eq 2) {",
      "    $script:visSeq += ('STILL_HIDDEN:' + [AgyDartIsland.IslandWin32]::IsOverlayVisible($window))",
      "    [void][AgyDartIsland.IslandWin32]::SetOverlayVisible($window, $true, $true)",
      "    $script:visSeq += ('SHOWN:' + [AgyDartIsland.IslandWin32]::IsOverlayVisible($window))",
      "  } elseif ($script:step -eq 3) {",
      "    $script:tVis.Stop()",
      "    $window.Close()",
      "  }",
      "})",
      "$window.Add_Loaded({ $window.Left = -2400; $window.Top = -2400; $script:tVis.Start() })",
      "[void]$window.ShowDialog()",
      "Write-Output ('LIVE_OVERLAY_OK|' + ($script:visSeq -join '|'))"
    ]);

    const line2 = out2.split(/\r?\n/).find((l) => l.startsWith("LIVE_OVERLAY_OK|"));
    assert.ok(line2, `WPF live overlay harness 2 failed:\n${out2}`);
    assert.ok(line2.includes("INIT:False:False:True"), `boot with AGY_DART_ISLAND_HOST_ONLY=0 must start visible in global mode: ${line2}`);
    assert.ok(line2.includes("HIDDEN:False"), `SetOverlayVisible(false) must hide Win32 overlay: ${line2}`);
    assert.ok(line2.includes("STILL_HIDDEN:False"), `ShowDialog must stay alive while hidden: ${line2}`);
    assert.ok(line2.includes("SHOWN:True"), `SetOverlayVisible(true) must restore overlay cleanly: ${line2}`);
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((resolve) => mockServer.close(resolve));
  }
});
