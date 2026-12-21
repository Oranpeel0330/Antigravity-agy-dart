import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

import { getConfigSnapshot, resetConfigCache } from "../context/lib/config.js";
import {
  QUOTA_META_KEY,
  QUOTA_ROUTE,
  createQuotaCoordinator,
  parseAgyUsageOutput,
  resolveAgyBinary,
  validateQuotaRequest
} from "../sidecars/dashboard/quota-fetcher.mjs";
import {
  ISLAND_STATE_ROUTE,
  ISLAND_STREAM_ROUTE,
  POPOUT_ROUTE,
  closeRuntimeStore,
  createStandaloneServer,
  registerSidecarRoutes
} from "../sidecars/dashboard/server.mjs";
import { openPopoutCompanionWindow } from "../sidecars/dashboard/popout-window.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const POPOUT_ISLAND_WIN_SCRIPT = path.join(REPO_ROOT, "sidecars", "dashboard", "popout-island-win.ps1");

const SAMPLE_USAGE_JSON = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t52%\t2026-12-08T06:04:12Z\n",
  duration_seconds: 0,
  num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.5228830575942993,
              reset_time: "2026-12-08T06:04:12Z"
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.9417678117752075,
              reset_time: "2026-12-05T13:27:22Z"
            }
          ]
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z"
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z"
            }
          ]
        }
      ]
    }
  }
});

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

function httpRequest(baseUrl, method, route, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(route, baseUrl);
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

async function withIsolatedRuntimeEnv(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-quota-test-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  closeRuntimeStore();
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  try {
    return await fn({ tmpDir, dbPath, cfgPath });
  } finally {
    closeRuntimeStore();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("1. parseAgyUsageOutput parses official Gemini & 3P buckets, levels, epoch resets, and failure modes", () => {
  const nowMs = Date.parse("2026-12-05T10:21:00Z");
  const ok = parseAgyUsageOutput(SAMPLE_USAGE_JSON, { nowMs });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "ok");
  assert.equal(ok.fetchedAt, nowMs);
  assert.equal(ok.gemini.fiveHour.remainingPct, 94);
  assert.equal(ok.gemini.fiveHour.remainingPctExact, 94.2);
  assert.equal(ok.gemini.fiveHour.level, "ok");
  assert.equal(ok.gemini.fiveHour.resetAtMs, Date.parse("2026-12-05T13:27:22Z"));
  assert.equal(ok.gemini.weekly.remainingPct, 52);
  assert.equal(ok.gemini.weekly.remainingPctExact, 52.3);
  assert.equal(ok.gemini.weekly.level, "ok");
  assert.equal(ok.thirdParty.fiveHour.remainingPct, 100);
  assert.equal(ok.thirdParty.fiveHour.resetAtMs, 0, "1970-01-01 sentinel must normalize to 0");
  assert.equal(ok.thirdParty.fiveHour.resetTime, "");

  // Warn (<=20%) and Critical (<=5%) threshold classification + leading diagnostic prefix tolerance
  const lowPayload = `warning: minor notice\n${JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", window: "5h", remaining_fraction: 0.2, reset_time: "2026-12-05T13:00:00Z" },
              { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.049, reset_time: "2026-12-08T00:00:00Z" }
            ]
          }
        ]
      }
    }
  })}`;
  const lowRes = parseAgyUsageOutput(lowPayload, { nowMs });
  assert.equal(lowRes.ok, true);
  assert.equal(lowRes.gemini.fiveHour.level, "warn");
  assert.equal(lowRes.gemini.weekly.level, "critical");

  // API key / enterprise / empty / invalid JSON edge cases
  const apiKeyRes = parseAgyUsageOutput(
    JSON.stringify({ status: "ERROR", error: "GEMINI_API_KEY has no account quota" })
  );
  assert.equal(apiKeyRes.ok, false);
  assert.equal(apiKeyRes.status, "unavailable");

  const emptyGroups = parseAgyUsageOutput(
    JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [] } } })
  );
  assert.equal(emptyGroups.ok, false);
  assert.equal(emptyGroups.status, "unavailable");

  assert.equal(parseAgyUsageOutput("").status, "error");
  assert.equal(parseAgyUsageOutput("not-json-at-all").status, "error");

  // Request payload validation
  assert.equal(validateQuotaRequest({}).ok, true);
  assert.equal(validateQuotaRequest({ refresh: true }).refresh, true);
  assert.equal(validateQuotaRequest({ refresh: true, reason: "reset_crossed" }).reason, "reset_crossed");
  assert.equal(validateQuotaRequest({ refresh: true, reason: "invalid" }).ok, false);
  assert.equal(validateQuotaRequest({ refresh: "yes" }).ok, false);
  assert.equal(validateQuotaRequest({ extra: 1 }).ok, false);
  assert.equal(validateQuotaRequest(null).ok, false);
});

test("2. resolveAgyBinary resolves explicit override, PATH, and Windows/Posix standard install fallbacks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bin-resolve-"));
  try {
    const winDir = path.join(tmpDir, "LocalApp", "agy", "bin");
    fs.mkdirSync(winDir, { recursive: true });
    const fakeWinExe = path.join(winDir, "agy.exe");
    fs.writeFileSync(fakeWinExe, "stub", "utf8");

    const fromLocalApp = resolveAgyBinary({
      env: { PATH: "", LOCALAPPDATA: path.join(tmpDir, "LocalApp") },
      platform: "win32",
      homedir: tmpDir
    });
    assert.equal(path.normalize(fromLocalApp), path.normalize(fakeWinExe));

    const fromOverride = resolveAgyBinary({
      env: { AGY_DART_AGY_BIN: fakeWinExe, PATH: "" },
      platform: "win32",
      homedir: tmpDir
    });
    assert.equal(path.normalize(fromOverride), path.normalize(fakeWinExe));

    // %LOCALAPPDATA%\Programs\agy\agy.exe fallback
    const programsLocalApp = path.join(tmpDir, "ProgramsLocalApp");
    const programsDir = path.join(programsLocalApp, "Programs", "agy");
    fs.mkdirSync(programsDir, { recursive: true });
    const fakeProgramsExe = path.join(programsDir, "agy.exe");
    fs.writeFileSync(fakeProgramsExe, "stub", "utf8");
    const fromPrograms = resolveAgyBinary({
      env: { PATH: "", LOCALAPPDATA: programsLocalApp },
      platform: "win32",
      homedir: path.join(tmpDir, "EmptyHome1")
    });
    assert.equal(path.normalize(fromPrograms), path.normalize(fakeProgramsExe));

    // ~/.gemini/bin/agy.exe fallback
    const geminiHome = path.join(tmpDir, "GeminiHome");
    const geminiBinDir = path.join(geminiHome, ".gemini", "bin");
    fs.mkdirSync(geminiBinDir, { recursive: true });
    const fakeGeminiExe = path.join(geminiBinDir, "agy.exe");
    fs.writeFileSync(fakeGeminiExe, "stub", "utf8");
    const fromGeminiBin = resolveAgyBinary({
      env: { PATH: "", LOCALAPPDATA: path.join(tmpDir, "NoLocalApp") },
      platform: "win32",
      homedir: geminiHome
    });
    assert.equal(path.normalize(fromGeminiBin), path.normalize(fakeGeminiExe));

    // ~/.local/bin/agy.exe fallback
    const localBinHome = path.join(tmpDir, "LocalBinHome");
    const localBinDir = path.join(localBinHome, ".local", "bin");
    fs.mkdirSync(localBinDir, { recursive: true });
    const fakeLocalBinExe = path.join(localBinDir, "agy.exe");
    fs.writeFileSync(fakeLocalBinExe, "stub", "utf8");
    const fromLocalBin = resolveAgyBinary({
      env: { PATH: "", LOCALAPPDATA: path.join(tmpDir, "NoLocalApp") },
      platform: "win32",
      homedir: localBinHome
    });
    assert.equal(path.normalize(fromLocalBin), path.normalize(fakeLocalBinExe));

    // Lowercase env.path support (and strict win32 agy.exe-only — NEVER .cmd!)
    const lowerPathDir = path.join(tmpDir, "LowerPathBin");
    fs.mkdirSync(lowerPathDir, { recursive: true });
    const fakeLowerPathExe = path.join(lowerPathDir, "agy.exe");
    fs.writeFileSync(fakeLowerPathExe, "stub", "utf8");
    const fromLowerPath = resolveAgyBinary({
      env: { path: lowerPathDir },
      platform: "win32",
      homedir: path.join(tmpDir, "NoHome")
    });
    assert.equal(path.normalize(fromLowerPath), path.normalize(fakeLowerPathExe));

    const cmdOnlyDir = path.join(tmpDir, "CmdOnlyBin");
    fs.mkdirSync(cmdOnlyDir, { recursive: true });
    fs.writeFileSync(path.join(cmdOnlyDir, "agy.cmd"), "@echo off\r\n", "utf8");
    const cmdIgnored = resolveAgyBinary({
      env: { path: cmdOnlyDir, LOCALAPPDATA: path.join(tmpDir, "NoLocalApp") },
      platform: "win32",
      homedir: path.join(tmpDir, "NoHome")
    });
    assert.equal(cmdIgnored, "", "win32 resolveAgyBinary must NEVER resolve .cmd shims");

    // Posix ~/.gemini/bin/agy fallback
    const posixHome = "/fake-posix-home";
    const expectedPosixBin = path.join(posixHome, ".gemini", "bin", "agy");
    const fromPosixGemini = resolveAgyBinary({
      env: { path: "" },
      platform: "linux",
      homedir: posixHome,
      statSync: (p) => {
        if (p === expectedPosixBin) return { isFile: () => true };
        throw new Error("ENOENT");
      },
      accessSync: () => {}
    });
    assert.equal(fromPosixGemini, expectedPosixBin);

    const missing = resolveAgyBinary({
      env: { PATH: "", LOCALAPPDATA: path.join(tmpDir, "NonExistent") },
      platform: "win32",
      homedir: path.join(tmpDir, "NoHome")
    });
    assert.equal(missing, "");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("3. createQuotaCoordinator enforces single-flight, 3m activity throttle, reset-crossing refresh, persistence, and degradation", async () => {
  const metaMap = new Map();
  const fakeStore = {
    getMeta: (k, def = "") => (metaMap.has(k) ? metaMap.get(k) : def),
    setMeta: (k, v) => metaMap.set(k, v)
  };

  let clockMs = Date.parse("2026-12-05T10:21:00Z");
  let execCalls = 0;
  let releasePending = null;
  const updateReasons = [];

  const coord = createQuotaCoordinator({
    getExistingRuntimeStore: () => fakeStore,
    onUpdated: (reason) => updateReasons.push(reason),
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    nowFn: () => clockMs,
    autoCooldownMs: 180_000,
    manualCooldownMs: 8_000,
    allowInTest: true,
    execFileFn: () => {
      execCalls += 1;
      return new Promise((resolve) => {
        releasePending = () => resolve({ err: null, stdout: SAMPLE_USAGE_JSON, stderr: "" });
      });
    }
  });

  // Single-flight deduplication: two concurrent manual refreshes trigger only 1 execFile
  const p1 = coord.refresh({ reason: "manual" });
  const p2 = coord.refresh({ reason: "manual" });
  assert.equal(execCalls, 1);
  assert.equal(coord.getSnapshot().refreshing, true);
  releasePending();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.available, true);
  assert.equal(r1.refreshing, false, "settled refresh() must return refreshing: false");
  assert.equal(r2.refreshing, false, "deduped refresh() must return refreshing: false");
  assert.equal(r2.gemini.fiveHour.remainingPct, 94);
  assert.equal(r2.gemini.weekly.remainingPct, 52);
  assert.ok(metaMap.has(QUOTA_META_KEY), "successful quota fetch must persist to SQLite meta");

  // Idle check: alternating /api/stats and /api/island-state signatures across separate sourceKeys triggers 0 fetches
  assert.equal(coord.maybeTriggerOnActivity("conv-1:1:1000:17", "stats"), false);
  assert.equal(coord.maybeTriggerOnActivity("conv-1:1:1000:IDLE", "island"), false);
  clockMs += 10 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    assert.equal(coord.maybeTriggerOnActivity("conv-1:1:1000:17", "stats"), false);
    assert.equal(coord.maybeTriggerOnActivity("conv-1:1:1000:IDLE", "island"), false);
  }
  assert.equal(execCalls, 1, "multi-source idle polling must never ping-pong into a quota refresh");

  // Activity change on one source after 3m cooldown triggers background refresh
  assert.equal(coord.maybeTriggerOnActivity("conv-1:2:2500:18", "stats"), true);
  assert.equal(execCalls, 2);
  releasePending();
  await new Promise((r) => setTimeout(r, 15));

  // Client reset_crossed POST before reset boundary or inside 3m cooldown must NOT bypass server throttle
  clockMs += 30_000;
  await coord.refresh({ reason: "reset_crossed" });
  assert.equal(execCalls, 2, "reset_crossed refresh before boundary must be ignored");
  assert.equal(coord.maybeTriggerOnActivity("conv-1:3:4000:19", "stats"), false);
  assert.equal(execCalls, 2);

  // Reset boundary crossing triggers refresh once and enforces 3m cooldown on repeat reset_crossed calls
  clockMs = Date.parse("2026-12-05T13:28:00Z"); // Past gemini-5h reset_time (13:27:22Z)
  assert.equal(coord.maybeTriggerOnActivity("conv-1:3:4000:19", "stats"), true);
  assert.equal(execCalls, 3);
  releasePending();
  await new Promise((r) => setTimeout(r, 15));
  clockMs += 60_000;
  await coord.refresh({ reason: "reset_crossed" });
  assert.equal(execCalls, 3, "repeat reset_crossed within 3m cooldown must stay throttled");

  // Fresh coordinator rehydrates persisted snapshot immediately from store meta
  const coord2 = createQuotaCoordinator({
    getExistingRuntimeStore: () => fakeStore,
    resolveBinaryFn: () => "",
    nowFn: () => clockMs,
    allowInTest: true
  });
  const rehydrated = coord2.getSnapshot();
  assert.equal(rehydrated.available, true);
  assert.equal(rehydrated.gemini.fiveHour.remainingPct, 94);

  // Unavailable (exit code 2 / API key) hides quota cleanly and clears persisted meta
  const unavailMeta = new Map([[QUOTA_META_KEY, metaMap.get(QUOTA_META_KEY)]]);
  const unavailCoord = createQuotaCoordinator({
    getExistingRuntimeStore: () => ({
      getMeta: (k, def = "") => (unavailMeta.has(k) ? unavailMeta.get(k) : def),
      setMeta: (k, v) => unavailMeta.set(k, v)
    }),
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    allowInTest: true,
    execFileFn: async () => ({
      err: Object.assign(new Error("exit 2"), { code: 2 }),
      stdout: "",
      stderr: "GEMINI_API_KEY has no account quota"
    })
  });
  const unavailRes = await unavailCoord.refresh({ reason: "manual" });
  assert.equal(unavailRes.available, false);
  assert.equal(unavailRes.refreshing, false);
  assert.equal(unavailRes.status, "unavailable");
  assert.equal(unavailMeta.get(QUOTA_META_KEY), "", "unavailable transition must clear persisted quota cache");

  // Missing binary degrades cleanly to hidden not_installed
  const missingCoord = createQuotaCoordinator({
    resolveBinaryFn: () => "",
    allowInTest: true
  });
  const missingRes = await missingCoord.refresh({ reason: "manual" });
  assert.equal(missingRes.available, false);
  assert.equal(missingRes.status, "not_installed");
  assert.ok(updateReasons.length >= 2);
});

test("4. config.js supports quotaWatch default true + config.json & AGY_DART_DISABLE_QUOTA_WATCH overrides", async () => {
  await withIsolatedRuntimeEnv(async ({ cfgPath }) => {
    const defSnap = getConfigSnapshot({ env: { AGY_DART_CONFIG_PATH: cfgPath } });
    assert.equal(defSnap.values.quotaWatch, true);
    assert.equal(defSnap.sources.quotaWatch, "default");

    fs.writeFileSync(cfgPath, JSON.stringify({ quotaWatch: false }), "utf8");
    resetConfigCache();
    const fileSnap = getConfigSnapshot({ env: { AGY_DART_CONFIG_PATH: cfgPath } });
    assert.equal(fileSnap.values.quotaWatch, false);
    assert.equal(fileSnap.sources.quotaWatch, "config");

    const envDisable = getConfigSnapshot({
      env: { AGY_DART_CONFIG_PATH: cfgPath, AGY_DART_QUOTA_WATCH: "1", AGY_DART_DISABLE_QUOTA_WATCH: "1" }
    });
    assert.equal(envDisable.values.quotaWatch, false);
    assert.equal(envDisable.sources.quotaWatch, "env");
  });
});

test("5. Sidecar HTTP & SidecarApp enforce POST-only /api/quota auth/CSRF and push quota via /api/island-stream SSE", async () => {
  await withIsolatedRuntimeEnv(async () => {
    let pct5h = 88;
    const mockCoord = createQuotaCoordinator({
      resolveBinaryFn: () => "C:\\fake\\agy.exe",
      allowInTest: true,
      manualCooldownMs: 0,
      execFileFn: async () => ({
        err: null,
        stdout: JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Gemini Models",
                  buckets: [
                    { id: "gemini-5h", window: "5h", remaining_fraction: pct5h / 100, reset_time: "2026-12-05T13:27:22Z" },
                    { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.42, reset_time: "2026-12-08T06:04:12Z" }
                  ]
                }
              ]
            }
          }
        }),
        stderr: ""
      })
    });

    const server = createStandaloneServer({
      safetyRemotePollMs: 0,
      quotaCoordinator: mockCoord
    });
    const csrf = server._agyDartCsrfToken;
    const { baseUrl } = await listenEphemeral(server);
    let sseReq = null;
    try {
      // Security: GET rejected with 405, missing token rejected with 403, bad content-type with 415, bad body with 400
      const getRes = await httpRequest(baseUrl, "GET", QUOTA_ROUTE, {
        headers: { "X-Agy-Dart-Token": csrf }
      });
      assert.equal(getRes.status, 405);
      assert.equal(getRes.headers.allow, "POST");

      const noTokRes = await httpRequest(baseUrl, "POST", QUOTA_ROUTE, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: true })
      });
      assert.equal(noTokRes.status, 403);

      const badCtRes = await httpRequest(baseUrl, "POST", QUOTA_ROUTE, {
        headers: { "X-Agy-Dart-Token": csrf, "Content-Type": "text/plain" },
        body: "{}"
      });
      assert.equal(badCtRes.status, 415);

      const badBodyRes = await httpRequest(baseUrl, "POST", QUOTA_ROUTE, {
        headers: { "X-Agy-Dart-Token": csrf, "Content-Type": "application/json" },
        body: JSON.stringify({ bogus: 1 })
      });
      assert.equal(badBodyRes.status, 400);

      // Connect SSE listener before triggering quota refresh
      const sseEvents = [];
      const u = new URL(`${ISLAND_STREAM_ROUTE}?autoFollow=1`, baseUrl);
      await new Promise((resolve, reject) => {
        sseReq = http.request(
          {
            hostname: u.hostname,
            port: u.port,
            path: u.pathname + u.search,
            method: "GET",
            headers: { "X-Agy-Dart-Token": csrf }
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
          }
        );
        sseReq.on("error", reject);
        sseReq.end();
      });

      assert.equal(sseEvents[0].quota.available, false);

      // Trigger manual POST /api/quota refresh and verify /api/stats, /api/island-state, and SSE push
      const postRes = await httpRequest(baseUrl, "POST", QUOTA_ROUTE, {
        headers: { "X-Agy-Dart-Token": csrf, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: true })
      });
      assert.equal(postRes.status, 200);
      assert.equal(postRes.json.ok, true);
      assert.equal(postRes.json.quota.available, true);
      assert.equal(postRes.json.quota.refreshing, false, "POST /api/quota must settle with refreshing: false");
      assert.equal(postRes.json.quota.gemini.fiveHour.remainingPct, 88);

      // Wait briefly for SSE frame pushed by notifyIslandSubscribers
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline && !sseEvents.some((e) => e.quota?.gemini?.fiveHour?.remainingPct === 88)) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(
        sseEvents.some((e) => e.quota?.available === true && e.quota?.gemini?.fiveHour?.remainingPct === 88),
        "SSE /api/island-stream must immediately push refreshed quota"
      );

      const stateRes = await httpRequest(baseUrl, "GET", `${ISLAND_STATE_ROUTE}?autoFollow=1`, {
        headers: { "X-Agy-Dart-Token": csrf }
      });
      assert.equal(stateRes.status, 200);
      assert.equal(stateRes.json.quota.available, true);
      assert.equal(stateRes.json.quota.gemini.weekly.remainingPct, 42);

      const statsRes = await httpRequest(baseUrl, "POST", "/api/stats", {
        headers: { "X-Agy-Dart-Token": csrf, "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "conversation" })
      });
      assert.equal(statsRes.status, 200);
      assert.equal(statsRes.json.quota.available, true);
      assert.equal(statsRes.json.quota.gemini.fiveHour.remainingPct, 88);

      // SidecarApp POST-only registration check
      const registered = new Map();
      const fakeApp = {
        config: { conversationId: "conv-sc" },
        api(route, handler, method) {
          registered.set(route, { handler, method });
        }
      };
      registerSidecarRoutes(fakeApp, { quotaCoordinator: mockCoord });
      assert.equal(registered.get(QUOTA_ROUTE)?.method, "POST");
      pct5h = 77;
      const scRes = await registered.get(QUOTA_ROUTE).handler({ refresh: true });
      assert.equal(scRes.ok, true);
      assert.equal(scRes.quota.refreshing, false);
      assert.equal(scRes.quota.gemini.fiveHour.remainingPct, 77);
    } finally {
      try {
        sseReq?.destroy();
      } catch {}
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
    }
  });
});

test("6. Dashboard HTML/CSS/i18n/app.js renders topbar Gemini quota card, popout strip, bilingual tooltips, and hides cleanly when unavailable", async () => {
  const html = readDashboardHtml();
  assert.ok(html.includes('id="quota-header-card"'), "topbar must include #quota-header-card");
  assert.ok(html.includes('class="topbar-controls-stack"'), "topbar must wrap right controls in .topbar-controls-stack");
  assert.ok(html.includes('id="popout-quota-strip"'), "popout view must include #popout-quota-strip");

  const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const mainScript = scriptMatches.map((m) => m[1]).find((s) => s.includes("function renderQuotaUi"));
  assert.ok(mainScript, "dashboard main script must define renderQuotaUi");

  const elements = new Map();
  const makeEl = (id, initClasses = []) => {
    const classes = new Set(initClasses);
    const attrs = new Map();
    return {
      id,
      textContent: "",
      innerText: "",
      title: "",
      style: {},
      dataset: {},
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) || ""; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener() {},
      removeEventListener() {}
    };
  };

  for (const id of [
    "quota-manual-refresh", "quota-header-card", "quota-row-5h", "quota-label-5h", "quota-bar-5h", "quota-pct-5h", "quota-reset-5h",
    "quota-row-wk", "quota-label-wk", "quota-bar-wk", "quota-pct-wk", "quota-reset-wk",
    "popout-quota-strip", "popout-quota-col-5h", "popout-quota-label-5h", "popout-quota-bar-5h", "popout-quota-val-5h",
    "popout-quota-col-wk", "popout-quota-label-wk", "popout-quota-bar-wk", "popout-quota-val-wk"
  ]) {
    elements.set(id, makeEl(id, id === "quota-header-card" || id === "popout-quota-strip" ? ["hidden"] : []));
  }

  const fetchCalls = [];
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    Error,
    Headers,
    URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      hidden: false,
      documentElement: makeEl("html"),
      body: makeEl("body"),
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    window: {
      location: { search: "", href: "http://127.0.0.1:8765/" },
      addEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} })
    },
    fetch: (url, opts) => {
      fetchCalls.push({ url, opts });
      if (url !== "/api/quota") return new Promise(() => {});
      const mockNow = Date.now();
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          quota: {
            available: true,
            status: "ok",
            refreshing: false,
            fetchedAt: mockNow,
            stale: false,
            gemini: {
              fiveHour: { remainingPct: 18, remainingPctExact: 18.4, resetAtMs: mockNow + 3 * 3600_000, level: "warn", disabled: false },
              weekly: { remainingPct: 4, remainingPctExact: 4.2, resetAtMs: mockNow + 67 * 3600_000, level: "critical", disabled: false }
            },
            thirdParty: {
              fiveHour: { remainingPct: 100, disabled: false },
              weekly: { remainingPct: 95, disabled: false }
            }
          }
        })
      });
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  // Bilingual key parity check in i18n dictionary
  const { enKeys, zhKeys } = vm.runInContext(
    "({ enKeys: Object.keys(I18N.en).sort(), zhKeys: Object.keys(I18N.zh).sort() })",
    sandbox
  );
  assert.deepEqual(zhKeys, enKeys, "I18N en and zh dictionaries must keep strict key parity");

  // Hidden when unavailable
  const manual = elements.get("quota-manual-refresh");
  sandbox.renderQuotaUi({ available: false, manualOnly: true });
  assert.equal(manual.classList.contains("hidden"), false);
  sandbox.renderQuotaUi({ available: false });
  assert.equal(manual.classList.contains("hidden"), true);
  assert.match(html, /id="quota-manual-refresh"[^>]*onclick="refreshQuotaData\(true\)"/);

  sandbox.renderQuotaUi({ available: false, status: "not_installed", gemini: null });
  assert.equal(elements.get("quota-header-card").classList.contains("hidden"), true);
  assert.equal(elements.get("popout-quota-strip").classList.contains("hidden"), true);

  // Render warn/critical Gemini quota in Chinese & verify widths, countdowns, levels, and 3P tooltip ref
  const nowMs = Date.parse("2026-12-05T10:21:00Z");
  vm.runInContext("currentLang = 'zh';", sandbox);
  sandbox.renderQuotaUi(
    {
      available: true,
      status: "ok",
      refreshing: false,
      fetchedAt: nowMs,
      stale: false,
      gemini: {
        fiveHour: { remainingPct: 18, remainingPctExact: 18.4, resetAtMs: Date.parse("2026-12-05T13:27:00Z"), level: "warn", disabled: false },
        weekly: { remainingPct: 4, remainingPctExact: 4.2, resetAtMs: Date.parse("2026-12-08T05:21:00Z"), level: "critical", disabled: false }
      },
      thirdParty: {
        fiveHour: { remainingPct: 100, disabled: false },
        weekly: { remainingPct: 95, disabled: false }
      }
    },
    { nowMs }
  );

  assert.equal(elements.get("quota-header-card").classList.contains("hidden"), false);
  assert.equal(elements.get("quota-header-card").getAttribute("data-level"), "critical");
  assert.equal(elements.get("quota-row-5h").getAttribute("data-level"), "warn");
  assert.equal(elements.get("quota-bar-5h").style.width, "18%");
  assert.equal(elements.get("quota-pct-5h").textContent, "18%");
  assert.equal(elements.get("quota-reset-5h").textContent, "3h06m");
  assert.equal(elements.get("quota-label-wk").textContent, "周");
  assert.equal(elements.get("quota-bar-wk").style.width, "4%");
  assert.equal(elements.get("quota-pct-wk").textContent, "4%");
  assert.equal(elements.get("quota-reset-wk").textContent, "2d19h");
  assert.equal(elements.get("popout-quota-val-5h").textContent, "18% · 3h06m");
  assert.equal(elements.get("popout-quota-val-wk").textContent, "4% · 2d19h");
  assert.ok(elements.get("quota-header-card").title.includes("Claude / GPT"), "tooltip must include 3P reference");

  // Manual click triggers POST /api/quota { refresh: true, reason: "manual" }
  await sandbox.refreshQuotaData(true);
  assert.ok(
    fetchCalls.some(
      (c) =>
        c.url === "/api/quota" &&
        c.opts?.method === "POST" &&
        c.opts?.body === '{"refresh":true,"reason":"manual"}'
    ),
    "refreshQuotaData(true) must POST /api/quota with { refresh: true, reason: 'manual' }"
  );
  assert.equal(elements.get("quota-header-card").classList.contains("is-refreshing"), false);

  // Non-manual reset_crossed call sends reason: "reset_crossed" (honoring server throttle)
  await sandbox.refreshQuotaData(false);
  assert.ok(
    fetchCalls.some(
      (c) =>
        c.url === "/api/quota" &&
        c.opts?.method === "POST" &&
        c.opts?.body === '{"refresh":true,"reason":"reset_crossed"}'
    ),
    "refreshQuotaData(false) must send reason: 'reset_crossed'"
  );

  // CSS cascade & side-by-side flex-basis invariants (Macaron & Sakura Light preserve warn/critical tint)
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const macBaseIdx = css.indexOf('[data-palette="macaron"] .quota-header-card {');
  const macWarnIdx = css.indexOf('[data-palette="macaron"] .quota-header-card[data-level="warn"]');
  const macCritIdx = css.indexOf('[data-palette="macaron"] .quota-header-card[data-level="critical"]');
  assert.ok(macBaseIdx > 0 && macWarnIdx > macBaseIdx && macCritIdx > macBaseIdx, "Macaron warn/critical overrides must follow base card rule");
  const sakWarnIdx = css.indexOf('[data-palette="sakura"][data-theme="light"] .quota-header-card[data-level="warn"]');
  const sakCritIdx = css.indexOf('[data-palette="sakura"][data-theme="light"] .quota-header-card[data-level="critical"]');
  assert.ok(sakWarnIdx > 0 && sakCritIdx > 0, "Sakura Light must explicitly style warn/critical quota card");
  assert.ok(
    css.includes('.topbar > .topbar-row:nth-of-type(2):has(> #quota-header-card:not(.hidden)) .topbar-controls-stack'),
    "visible quota card must stack right controls cleanly into 2 aligned rows without crushing .topbar-pills"
  );
  assert.ok(
    css.includes('@media (max-width: 569px)') && css.includes('grid-template-columns: repeat(2, minmax(0, 1fr));'),
    "narrow side panel breakpoint must morph quota card into a slim 2-column horizontal bar"
  );

  // Island/popout showQuota=false hides #popout-quota-strip in ?popout=1 mode without hiding Sidecar #quota-header-card
  vm.runInContext("popoutShowQuota = false; window.location.search = '?popout=1'; renderQuotaUi();", sandbox);
  assert.equal(elements.get("popout-quota-strip").classList.contains("hidden"), true, "popout strip must hide when popoutShowQuota is false");
  assert.equal(elements.get("quota-header-card").classList.contains("hidden"), false, "Sidecar header card must stay unaffected by popoutShowQuota");
  vm.runInContext("popoutShowQuota = true; renderQuotaUi();", sandbox);
  assert.equal(elements.get("popout-quota-strip").classList.contains("hidden"), false, "popout strip must reappear when popoutShowQuota is true");
});

test("7. Windows WPF Dynamic Island compiles C# 5.0 + XAML with QuotaRow, recalibrates height on quota arrival, and posts /api/quota", async () => {
  const winBuf = fs.readFileSync(POPOUT_ISLAND_WIN_SCRIPT);
  assert.equal(winBuf[0] === 0xef && winBuf[1] === 0xbb && winBuf[2] === 0xbf, true, "UTF-8 BOM preserved");
  const winSrc = winBuf.toString("utf8");
  assert.ok(winSrc.includes('x:Name="QuotaRow"') && winSrc.includes("Quota5hFill") && winSrc.includes("QuotaWkFill"));
  assert.ok(winSrc.includes("Request-QuotaRefreshAsync") && winSrc.includes("/api/quota"));

  if (process.platform !== "win32") return;

  let quotaPostHits = 0;
  const mockServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (req.headers["x-agy-dart-token"] !== "tok-quota-wpf") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (reqUrl.pathname === QUOTA_ROUTE && req.method === "POST") {
        quotaPostHits += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        const bodyPayload =
          quotaPostHits === 1
            ? {
                ok: true,
                quota: {
                  available: true,
                  refreshing: false,
                  fetchedAt: Date.now(),
                  stale: false,
                  gemini: {
                    fiveHour: { remainingPct: 61, resetAtMs: Date.now() + 7200_000, level: "ok", disabled: false },
                    weekly: { remainingPct: 19, resetAtMs: Date.now() + 172800_000, level: "warn", disabled: false }
                  }
                }
              }
            : {
                ok: true,
                quota: {
                  available: true,
                  refreshing: false,
                  fetchedAt: Date.now(),
                  stale: false,
                  gemini: {
                    fiveHour: { remainingPct: 0, resetAtMs: 0, level: "critical", disabled: true },
                    weekly: { remainingPct: 55, resetAtMs: Date.now() + 172800_000, level: "ok", disabled: false }
                  }
                }
              };
        res.end(JSON.stringify(bodyPayload));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  const { baseUrl } = await listenEphemeral(mockServer);
  try {
    const harness = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$src = [System.IO.File]::ReadAllText($env:TARGET_PS1, [System.Text.Encoding]::UTF8)",
      "$idx = $src.LastIndexOf('[void]$window.ShowDialog()')",
      "if ($idx -lt 0) { throw 'SHOWDIALOG_NOT_FOUND' }",
      "$headless = $src.Substring(0, $idx) -replace 'Local\\\\AgyDartCompanionIsland', ('Local\\AgyDartQuotaTest' + [Guid]::NewGuid().ToString('N').Substring(0,8))",
      "$tail = @'",
      "Apply-StaticThemeAndLang $true",
      "Apply-VisualState $true",
      "Recalibrate-CardHeight",
      "$baseCardH = $script:CARD_H",
      "$visBefore = [string]$el['QuotaRow'].Visibility",
      "$nowMs = [int64][Math]::Floor(([DateTime]::UtcNow - $script:UnixEpochUtc).TotalMilliseconds)",
      "$snapObj = @{",
      "  ok = $true; hasUsage = $true; contextTokens = 50000; windowTokens = 200000; contextPct = 25; watermark = 'ok'; ttlRemainingSec = 210; ttlMaxSec = 300;",
      "  keepalive = @{ enabled = $false; usedCount = 0; maxCount = 1 };",
      "  quota = @{ available = $true; refreshing = $false; stale = $false; fetchedAt = $nowMs; gemini = @{",
      "    fiveHour = @{ remainingPct = 18; resetAtMs = ($nowMs + 11160000); level = 'warn' };",
      "    weekly = @{ remainingPct = 4; resetAtMs = ($nowMs + 241200000); level = 'critical' }",
      "  } }",
      "}",
      "Apply-IslandSnapshotJson ($snapObj | ConvertTo-Json -Compress -Depth 8)",
      "$visAfter = [string]$el['QuotaRow'].Visibility",
      "$quotaCardH = $script:CARD_H",
      "$txt5h = [string]$el['Quota5hValue'].Text",
      "$txtWk = [string]$el['QuotaWkValue'].Text",
      "$script:stage = 1",
      "$script:firstPost5h = -1",
      "$script:firstPostWk = -1",
      "$script:frame = New-Object System.Windows.Threading.DispatcherFrame",
      "$script:tDone = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tDone.Interval = [TimeSpan]::FromMilliseconds(60)",
      "$script:tDone.Add_Tick({",
      "  if ($script:stage -eq 1 -and $state.Quota5hPct -eq 61 -and $state.QuotaWkPct -eq 19 -and -not $state.QuotaRefreshing) {",
      "    $script:firstPost5h = $state.Quota5hPct",
      "    $script:firstPostWk = $state.QuotaWkPct",
      "    $script:stage = 2",
      "    Request-QuotaRefreshAsync",
      "  } elseif ($script:stage -eq 2 -and $state.QuotaWkPct -eq 55 -and $state.Quota5hPct -eq -1) {",
      "    $script:tDone.Stop()",
      "    $script:tFail.Stop()",
      "    $script:frame.Continue = $false",
      "  }",
      "})",
      "$script:tFail = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tFail.Interval = [TimeSpan]::FromMilliseconds(15000)",
      "$script:tFail.Add_Tick({ $script:tFail.Stop(); $script:tDone.Stop(); $script:frame.Continue = $false })",
      "$script:tDone.Start(); $script:tFail.Start()",
      "Request-QuotaRefreshAsync",
      "[System.Windows.Threading.Dispatcher]::PushFrame($script:frame)",
      "$vis5hDisabled = [string]$el['Quota5hCol'].Visibility",
      "try { $netClient.Stop() } catch {}",
      "try { $spring.Dispose() } catch {}",
      "try { $singleMutex.ReleaseMutex() } catch {}",
      "try { $singleMutex.Dispose() } catch {}",
      "Write-Output ('QUOTA_WPF_OK|' + $visBefore + '|' + $visAfter + '|' + $baseCardH + '|' + $quotaCardH + '|' + $txt5h + '|' + $txtWk + '|' + $script:firstPost5h + '|' + $script:firstPostWk + '|' + $vis5hDisabled + '|' + $state.QuotaWkPct)",
      "'@",
      "Invoke-Expression ($headless + \"`n\" + $tail)"
    ].join("\n");

    const { stdout: out } = await execFileAsync(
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
          AGY_DART_ISLAND_TOKEN: "tok-quota-wpf",
          AGY_DART_ISLAND_LANG: "zh",
          AGY_DART_ISLAND_DEMO: "0"
        }
      }
    );

    const line = out.split(/\r?\n/).find((l) => l.startsWith("QUOTA_WPF_OK|"));
    assert.ok(line, `WPF quota harness failed:\n${out}`);
    const [, visBefore, visAfter, baseH, quotaH, txt5h, txtWk, post5h, postWk, vis5hDisabled, secondWk] = line.split("|");
    assert.equal(visBefore, "Collapsed", "QuotaRow must start Collapsed when unavailable");
    assert.equal(visAfter, "Visible", "QuotaRow must become Visible on quota arrival");
    assert.ok(Number(quotaH) > Number(baseH), `Expanded card height must grow when QuotaRow appears (${baseH} -> ${quotaH})`);
    assert.ok(txt5h.startsWith("18% · "), `5h value should format pct + countdown: ${txt5h}`);
    assert.ok(txtWk.startsWith("4% · "), `weekly value should format pct + countdown: ${txtWk}`);
    assert.equal(post5h, "61");
    assert.equal(postWk, "19");
    assert.equal(vis5hDisabled, "Collapsed", "disabled: true bucket from POST /api/quota must collapse its column");
    assert.equal(secondWk, "55");
    assert.equal(quotaPostHits, 2, "two consecutive Request-QuotaRefreshAsync calls must both POST /api/quota");
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test("8. Dynamic Island quota toggle persists via /api/popout setShowQuota, syncs SSE/env, and toggles cleanly in live WPF", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-island-quota-toggle-"));
  const dbPath = path.join(tmpDir, "context.db");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevDisable = process.env.AGY_DART_DISABLE_QUOTA_WATCH;
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_DISABLE_QUOTA_WATCH = "0";
  closeRuntimeStore();

  let server1 = null;
  let server2 = null;
  let sseReq = null;
  try {
    // 1. Standalone server #1: default showQuota=true, validation, persistence, and SSE push
    const mockCoord = createQuotaCoordinator({
      env: { ...process.env, AGY_DART_AGY_BIN: "agy-mock" },
      existsSync: (p) => p === "agy-mock",
      execFileFn: (_bin, _args, _opts, cb) => cb(null, SAMPLE_USAGE_JSON, "")
    });
    server1 = createStandaloneServer({ quotaCoordinator: mockCoord });
    const { baseUrl: url1 } = await listenEphemeral(server1);
    const csrf1 = server1._agyDartCsrfToken;

    const statusInit = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: { "X-Agy-Dart-Token": csrf1, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(statusInit.status, 200);
    assert.equal(statusInit.json.showQuota, true, "showQuota must default to true");

    const badToggle = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: { "X-Agy-Dart-Token": csrf1, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setShowQuota", enabled: "no" })
    });
    assert.equal(badToggle.status, 400, "non-boolean enabled must be rejected with HTTP 400");

    // Attach SSE client before toggling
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
            if (sseEvents.length === 0) reject(new Error("SSE stream closed before first snapshot"));
          });
        }
      );
      sseReq.on("error", reject);
      sseReq.end();
    });
    assert.equal(sseEvents[0].status.showQuota, true);

    const toggleOff = await httpRequest(url1, "POST", POPOUT_ROUTE, {
      headers: { "X-Agy-Dart-Token": csrf1, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setShowQuota", enabled: false })
    });
    assert.equal(toggleOff.status, 200);
    assert.equal(toggleOff.json.ok, true);
    assert.equal(toggleOff.json.showQuota, false);

    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && !sseEvents.some((e) => e.status?.showQuota === false)) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(
      sseEvents.some((e) => e.status?.showQuota === false),
      "SSE /api/island-stream must immediately push status.showQuota=false"
    );

    // 2. Verify openPopoutCompanionWindow propagates AGY_DART_ISLAND_SHOW_QUOTA
    const spawnedEnvs = [];
    const fakeSpawn = (_cmd, _args, opts) => {
      spawnedEnvs.push(opts?.env || {});
      return { pid: 12345, once: (ev, fn) => { if (ev === "spawn") queueMicrotask(fn); }, off() {}, unref() {} };
    };
    await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
      platform: "win32",
      showQuota: false,
      spawnFn: fakeSpawn,
      existsSync: () => true
    });
    await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
      platform: "win32",
      showQuota: true,
      spawnFn: fakeSpawn,
      existsSync: () => true
    });
    assert.equal(spawnedEnvs[0]?.AGY_DART_ISLAND_SHOW_QUOTA, "0");
    assert.equal(spawnedEnvs[1]?.AGY_DART_ISLAND_SHOW_QUOTA, "1");

    // 3. Restart server against the SAME SQLite DB -> showQuota=false must persist
    sseReq.destroy();
    sseReq = null;
    server1.closeAllConnections?.();
    await new Promise((resolve) => server1.close(resolve));
    server1 = null;
    closeRuntimeStore();

    server2 = createStandaloneServer({ quotaCoordinator: mockCoord });
    const { baseUrl: url2 } = await listenEphemeral(server2);
    const csrf2 = server2._agyDartCsrfToken;
    const statusAfterRestart = await httpRequest(url2, "POST", POPOUT_ROUTE, {
      headers: { "X-Agy-Dart-Token": csrf2, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(statusAfterRestart.status, 200);
    assert.equal(statusAfterRestart.json.showQuota, false, "showQuota=false must persist across restart in SQLite meta");

    const stateAfterRestart = await httpRequest(url2, "GET", `${ISLAND_STATE_ROUTE}?autoFollow=1`, {
      headers: { "X-Agy-Dart-Token": csrf2 }
    });
    assert.equal(stateAfterRestart.json.status.showQuota, false);

    // Toggle back ON and verify persisted recovery
    const toggleOn = await httpRequest(url2, "POST", POPOUT_ROUTE, {
      headers: { "X-Agy-Dart-Token": csrf2, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setShowQuota", enabled: true })
    });
    assert.equal(toggleOn.status, 200);
    assert.equal(toggleOn.json.showQuota, true);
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
    if (prevDisable === undefined) delete process.env.AGY_DART_DISABLE_QUOTA_WATCH;
    else process.env.AGY_DART_DISABLE_QUOTA_WATCH = prevDisable;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. Live Windows WPF runtime check: button/menu toggle, CARD_H shrink/grow, Row 0 width <= 322, and AGY_DART_ISLAND_SHOW_QUOTA=0 boot
  if (process.platform !== "win32") return;

  const popoutBodies = [];
  const mockServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (req.headers["x-agy-dart-token"] !== "tok-toggle-wpf") {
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
        res.end(JSON.stringify({ ok: true, showQuota: Boolean(parsed?.enabled), prefsSeq: popoutBodies.length }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  const { baseUrl } = await listenEphemeral(mockServer);
  try {
    const runWpfHarness = async (initShowQuotaEnv, tailLines) => {
      const harness = [
        "$ErrorActionPreference = 'Stop'",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "$src = [System.IO.File]::ReadAllText($env:TARGET_PS1, [System.Text.Encoding]::UTF8)",
        "$idx = $src.LastIndexOf('[void]$window.ShowDialog()')",
        "if ($idx -lt 0) { throw 'SHOWDIALOG_NOT_FOUND' }",
        "$headless = $src.Substring(0, $idx) -replace 'Local\\\\AgyDartCompanionIsland', ('Local\\AgyDartQuotaToggleTest' + [Guid]::NewGuid().ToString('N').Substring(0,8))",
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
            AGY_DART_ISLAND_TOKEN: "tok-toggle-wpf",
            AGY_DART_ISLAND_LANG: "zh",
            AGY_DART_ISLAND_SHOW_QUOTA: initShowQuotaEnv,
            AGY_DART_ISLAND_DEMO: "0"
          }
        }
      );
      return stdout;
    };

    const out1 = await runWpfHarness("1", [
      "Apply-StaticThemeAndLang $true",
      "Apply-VisualState $true",
      "Recalibrate-CardHeight",
      "$btnBefore = [string]$el['QuotaToggleBtn'].Visibility",
      "$nowMs = [int64][Math]::Floor(([DateTime]::UtcNow - $script:UnixEpochUtc).TotalMilliseconds)",
      "$snapObj = @{",
      "  ok = $true; hasUsage = $true; contextTokens = 50000; windowTokens = 200000; contextPct = 25; watermark = 'ok'; ttlRemainingSec = 210; ttlMaxSec = 300;",
      "  keepalive = @{ enabled = $false; usedCount = 0; maxCount = 20 };",
      "  status = @{ alwaysOnTop = $true; showQuota = $true; prefsSeq = 0 };",
      "  quota = @{ available = $true; refreshing = $false; stale = $false; fetchedAt = $nowMs; gemini = @{",
      "    fiveHour = @{ remainingPct = 82; resetAtMs = ($nowMs + 11160000); level = 'ok' };",
      "    weekly = @{ remainingPct = 51; resetAtMs = ($nowMs + 241200000); level = 'ok' }",
      "  } }",
      "}",
      "Apply-IslandSnapshotJson ($snapObj | ConvertTo-Json -Compress -Depth 8)",
      "$btnOn = [string]$el['QuotaToggleBtn'].Visibility",
      "$rowOn = [string]$el['QuotaRow'].Visibility",
      "$menuOn = [bool]$script:miShowQuota.IsChecked",
      "$hOn = $script:CARD_H",
      "# Measure Row 0 width in ZH and EN with worst-case 2-digit keepalive count (x20)",
      "$row0 = $el['ExpandedView'].Children[0]",
      "$row0.Measure((New-Object System.Windows.Size([double]::PositiveInfinity, [double]::PositiveInfinity)))",
      "$row0WZh = [Math]::Ceiling($row0.DesiredSize.Width)",
      "$state.Lang = 'en'; $state.AutoFollow = $false; Apply-VisualState $true",
      "$row0.Measure((New-Object System.Windows.Size([double]::PositiveInfinity, [double]::PositiveInfinity)))",
      "$row0WEn = [Math]::Ceiling($row0.DesiredSize.Width)",
      "$state.Lang = 'zh'; $state.AutoFollow = $true; Apply-VisualState $true",
      "# Toggle OFF via shared handler (same path as QuotaToggleBtn.Click)",
      "Set-IslandShowQuota $false $true",
      "$rowOff = [string]$el['QuotaRow'].Visibility",
      "$btnOff = [string]$el['QuotaToggleBtn'].Visibility",
      "$menuOff = [bool]$script:miShowQuota.IsChecked",
      "$hOff = $script:CARD_H",
      "# Toggle back ON",
      "Set-IslandShowQuota $true $true",
      "$rowBack = [string]$el['QuotaRow'].Visibility",
      "$hBack = $script:CARD_H",
      "$script:frame = New-Object System.Windows.Threading.DispatcherFrame",
      "$script:tWait = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tWait.Interval = [TimeSpan]::FromMilliseconds(450)",
      "$script:tWait.Add_Tick({ $script:tWait.Stop(); $script:frame.Continue = $false })",
      "$script:tWait.Start()",
      "[System.Windows.Threading.Dispatcher]::PushFrame($script:frame)",
      "try { $netClient.Stop() } catch {}",
      "try { $spring.Dispose() } catch {}",
      "try { $singleMutex.ReleaseMutex() } catch {}",
      "try { $singleMutex.Dispose() } catch {}",
      "Write-Output ('TOGGLE_OK|' + $btnBefore + '|' + $btnOn + '|' + $rowOn + '|' + $menuOn + '|' + $hOn + '|' + $row0WZh + '|' + $row0WEn + '|' + $rowOff + '|' + $btnOff + '|' + $menuOff + '|' + $hOff + '|' + $rowBack + '|' + $hBack)"
    ]);

    const line1 = out1.split(/\r?\n/).find((l) => l.startsWith("TOGGLE_OK|"));
    assert.ok(line1, `WPF toggle harness 1 failed:\n${out1}`);
    const [, btnBefore, btnOn, rowOn, menuOn, hOn, row0WZh, row0WEn, rowOff, btnOff, menuOff, hOff, rowBack, hBack] =
      line1.split("|");
    assert.equal(btnBefore, "Collapsed", "QuotaToggleBtn must hide when QuotaAvailable is false");
    assert.equal(btnOn, "Visible", "QuotaToggleBtn must show once quota becomes available");
    assert.equal(rowOn, "Visible");
    assert.equal(menuOn, "True");
    assert.ok(Number(row0WZh) <= 322, `Row 0 ZH width must fit in 322 DIP card (got ${row0WZh})`);
    assert.ok(Number(row0WEn) <= 322, `Row 0 EN width must fit in 322 DIP card (got ${row0WEn})`);
    assert.equal(rowOff, "Collapsed", "toggling OFF must collapse QuotaRow");
    assert.equal(btnOff, "Visible", "QuotaToggleBtn must stay visible when toggled OFF so user can re-enable");
    assert.equal(menuOff, "False", "context menu IsChecked must stay synced");
    assert.ok(Number(hOff) < Number(hOn), `CARD_H must shrink when QuotaRow collapses (${hOn} -> ${hOff})`);
    assert.equal(rowBack, "Visible", "toggling back ON must restore QuotaRow");
    assert.equal(Number(hBack), Number(hOn), `CARD_H must restore to ${hOn} when toggled back ON (got ${hBack})`);

    const setShowCalls = popoutBodies.filter((b) => b && b.action === "setShowQuota");
    assert.equal(setShowCalls.length, 2, `expected 2 setShowQuota POSTs, got ${JSON.stringify(setShowCalls)}`);
    assert.equal(setShowCalls[0].enabled, false);
    assert.equal(setShowCalls[1].enabled, true);

    // Boot with AGY_DART_ISLAND_SHOW_QUOTA=0 -> stays collapsed on quota arrival until toggled ON
    const out2 = await runWpfHarness("0", [
      "Apply-StaticThemeAndLang $true",
      "Apply-VisualState $true",
      "Recalibrate-CardHeight",
      "$nowMs = [int64][Math]::Floor(([DateTime]::UtcNow - $script:UnixEpochUtc).TotalMilliseconds)",
      "$snapObj = @{",
      "  ok = $true; hasUsage = $true; contextTokens = 50000; windowTokens = 200000; contextPct = 25; watermark = 'ok'; ttlRemainingSec = 210; ttlMaxSec = 300;",
      "  keepalive = @{ enabled = $false; usedCount = 0; maxCount = 1 };",
      "  status = @{ alwaysOnTop = $true; showQuota = $false; prefsSeq = 0 };",
      "  quota = @{ available = $true; refreshing = $false; stale = $false; fetchedAt = $nowMs; gemini = @{",
      "    fiveHour = @{ remainingPct = 70; resetAtMs = ($nowMs + 11160000); level = 'ok' };",
      "    weekly = @{ remainingPct = 40; resetAtMs = ($nowMs + 241200000); level = 'ok' }",
      "  } }",
      "}",
      "Apply-IslandSnapshotJson ($snapObj | ConvertTo-Json -Compress -Depth 8)",
      "$rowInitOff = [string]$el['QuotaRow'].Visibility",
      "$btnInitOff = [string]$el['QuotaToggleBtn'].Visibility",
      "$menuInitOff = [bool]$script:miShowQuota.IsChecked",
      "$hInitOff = $script:CARD_H",
      "Set-IslandShowQuota $true $false",
      "$rowAfterOn = [string]$el['QuotaRow'].Visibility",
      "$hAfterOn = $script:CARD_H",
      "try { $netClient.Stop() } catch {}",
      "try { $spring.Dispose() } catch {}",
      "try { $singleMutex.ReleaseMutex() } catch {}",
      "try { $singleMutex.Dispose() } catch {}",
      "Write-Output ('BOOT_OFF_OK|' + $rowInitOff + '|' + $btnInitOff + '|' + $menuInitOff + '|' + $hInitOff + '|' + $rowAfterOn + '|' + $hAfterOn)"
    ]);
    const line2 = out2.split(/\r?\n/).find((l) => l.startsWith("BOOT_OFF_OK|"));
    assert.ok(line2, `WPF boot-off harness failed:\n${out2}`);
    const [, rowInitOff, btnInitOff, menuInitOff, hInitOff, rowAfterOn, hAfterOn] = line2.split("|");
    assert.equal(rowInitOff, "Collapsed", "AGY_DART_ISLAND_SHOW_QUOTA=0 must keep QuotaRow collapsed on arrival");
    assert.equal(btnInitOff, "Visible", "QuotaToggleBtn must still be visible when quota is available");
    assert.equal(menuInitOff, "False");
    assert.equal(rowAfterOn, "Visible");
    assert.ok(Number(hAfterOn) > Number(hInitOff));
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test("9. Issue #17: quota probes disable agy auto-updater via env and classify eligibility denials as unavailable (untruncated)", async () => {
  const eligibilityMsg =
    "Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location.";
  const longStderr = `${"prefix ".repeat(20)}Your account is not currently available in your location.`;

  const jsonEligibility = parseAgyUsageOutput(
    JSON.stringify({
      status: "ERROR",
      error: eligibilityMsg
    })
  );
  assert.equal(jsonEligibility.ok, false);
  assert.equal(jsonEligibility.status, "unavailable");
  assert.equal(jsonEligibility.reason, "no_account_quota");

  const longJsonEligibility = parseAgyUsageOutput(
    JSON.stringify({
      status: "ERROR",
      error: longStderr
    })
  );
  assert.equal(longJsonEligibility.ok, false);
  assert.equal(longJsonEligibility.status, "unavailable");
  assert.equal(longJsonEligibility.reason, "no_account_quota");
  assert.equal(longJsonEligibility.error.length, 120, "display error must preserve 120-char cap after untruncated match");

  let capturedOpts = null;
  let clockMs = Date.parse("2026-12-07T07:00:00Z");
  let calls = 0;
  const metaMap = new Map([[QUOTA_META_KEY, JSON.stringify({ fetchedAt: clockMs - 1000, gemini: { fiveHour: { remainingFraction: 0.5 } } })]]);
  const coord = createQuotaCoordinator({
    getExistingRuntimeStore: () => ({
      getMeta: (k, def = "") => (metaMap.has(k) ? metaMap.get(k) : def),
      setMeta: (k, v) => metaMap.set(k, v)
    }),
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    nowFn: () => clockMs,
    env: {
      PATH: "C:\\fake",
      AGY_CLI_DISABLE_AUTO_UPDATE: "false",
      agy_cli_disable_auto_update: "false"
    },
    errorBackoffMs: 60_000,
    unavailableBackoffMs: 300_000,
    allowInTest: true,
    execFileFn: async (_bin, _args, opts) => {
      calls += 1;
      capturedOpts = opts;
      return {
        err: Object.assign(new Error("exit 1"), { code: 1 }),
        stdout: calls === 1 ? JSON.stringify({ status: "ERROR", error: eligibilityMsg }) : "",
        stderr: calls === 1 ? `error: ${eligibilityMsg}` : longStderr
      };
    }
  });

  const first = await coord.refresh({ reason: "startup", force: true });
  assert.equal(first.available, false);
  assert.equal(first.status, "unavailable");
  assert.equal(metaMap.get(QUOTA_META_KEY), "", "unavailable result must clear persisted quota cache");
  assert.equal(capturedOpts?.windowsHide, true);
  assert.equal(capturedOpts?.env?.PATH, "C:\\fake");
  assert.equal(capturedOpts?.env?.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
  assert.equal(
    Object.prototype.hasOwnProperty.call(capturedOpts?.env || {}, "agy_cli_disable_auto_update"),
    false,
    "case-variant AGY_CLI_DISABLE_AUTO_UPDATE keys must be normalized so child process strictly receives 'true'"
  );

  // Seed baseline activity signature so the +90s call has activityChanged=true and exercises backoff
  assert.equal(coord.maybeTriggerOnActivity("conv-a:1:500:0", "stats"), false);

  // Past errorBackoffMs (60s) but within unavailableBackoffMs (300s): must NOT retry at 90s
  clockMs += 90_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-a:2:1000:1", "stats"), false);
  assert.equal(calls, 1, "ineligible account must observe 5m unavailable backoff, not 60s error backoff");

  // Past 300s backoff: retries and also catches >120-char stderr refusal without JSON stdout
  clockMs += 220_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-a:3:1500:2", "stats"), true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(calls, 2);
  assert.equal(coord.getSnapshot().status, "unavailable");
});
