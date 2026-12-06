import assert from "node:assert/strict";
import { execFileSync, spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { ContextModeStore } from "../context/lib/store.js";
import { REMOTE_NOTIFY_EVENTS } from "../context/lib/remote-notify.js";
import { WatchdogMonitor } from "../context/lib/watchdog.js";
import {
  WATCHDOG_PHASES,
  readWatchdogLease,
  recordHookLeaseTransition,
  writeWatchdogLease
} from "../context/lib/watchdog-lease.js";
import { createAnnotationViewObserver } from "../context/lib/watchdog-summaries.js";
import { openPopoutCompanionWindow, POPOUT_WINDOW_TITLE } from "../sidecars/dashboard/popout-window.mjs";
import {
  closeRuntimeStore,
  findPosixHostSession,
  handleSearchPayload,
  reconcileAppSessionOverrides,
  registerSidecarRoutes
} from "../sidecars/dashboard/server.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix = "agy-v1132-wd-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  } catch {}
}

async function flushMicrotasks(rounds = 10) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

function createDashboardVm({
  hasSidecar = false,
  nativeConvId = "",
  locationSearch = "?popout=1",
  fetchImpl = null
} = {}) {
  const html = readDashboardHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "dashboard HTML must contain inline <script>");

  const elements = new Map();
  const makeClassList = (el) => ({
    add: (...cls) => {
      const cur = new Set(String(el.className || "").split(/\s+/).filter(Boolean));
      for (const c of cls) if (c) cur.add(c);
      el.className = Array.from(cur).join(" ");
    },
    remove: (...cls) => {
      const cur = new Set(String(el.className || "").split(/\s+/).filter(Boolean));
      for (const c of cls) cur.delete(c);
      el.className = Array.from(cur).join(" ");
    },
    contains: (c) => String(el.className || "").split(/\s+/).includes(c)
  });

  const getEl = (id) => {
    if (!elements.has(id)) {
      const el = {
        id,
        className: "",
        innerText: "",
        textContent: "",
        innerHTML: "",
        title: "",
        value: "",
        disabled: false,
        hidden: false,
        style: {},
        dataset: {},
        attributes: {},
        options: [],
        children: [],
        setAttribute(k, v) {
          this.attributes[k] = String(v);
        },
        getAttribute(k) {
          return this.attributes[k] ?? null;
        },
        removeAttribute(k) {
          delete this.attributes[k];
        },
        addEventListener() {},
        scrollIntoView() {}
      };
      el.classList = makeClassList(el);
      elements.set(id, el);
    }
    return elements.get(id);
  };

  let nextIntervalId = 1;
  const intervals = new Map();
  let nextTimeoutId = 1;
  const timeouts = new Map();
  const fetchCalls = [];

  const defaultFetch = async (url, opts = {}) => {
    const parsedBody = opts.body ? JSON.parse(opts.body) : {};
    fetchCalls.push({ url, opts, body: parsedBody });
    if (typeof fetchImpl === "function") {
      return fetchImpl(url, opts, parsedBody);
    }
    if (url === "/api/popout") {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, alwaysOnTop: true, alwaysOnTopSupported: true, windowTitle: POPOUT_WINDOW_TITLE };
        }
      };
    }
    if (url === "/api/stats") {
      return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 50000, totalReturnedBytes: 10000 }; } };
    }
    if (url === "/api/doctor") {
      return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 4096, walSizeBytes: 0 }; } };
    }
    if (url === "/api/cache-diag") {
      return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
    }
    if (url === "/api/watchdog") {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, enabled: true, current: null, sessions: [], alertingSessions: [], lastHostFocused: null };
        }
      };
    }
    if (url === "/api/resume") {
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
    return { ok: true, status: 200, async json() { return { ok: true }; } };
  };

  let currentNativeConvId = nativeConvId;
  const sidecarObj = hasSidecar
    ? {
        get conversationId() {
          return currentNativeConvId;
        },
        set conversationId(v) {
          currentNativeConvId = v;
        },
        fetch: defaultFetch,
        async getWorkspaceUris() {
          return [];
        },
        onWorkspaceChange() {
          return () => {};
        },
        ui: { toggleConversation() {} }
      }
    : undefined;

  const doc = {
    title: "",
    documentElement: {
      lang: "en",
      dataset: {},
      attributes: {},
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      getAttribute(k) {
        return this.attributes[k] ?? null;
      },
      removeAttribute(k) {
        delete this.attributes[k];
      },
      classList: { add() {}, remove() {} }
    },
    hidden: false,
    hasFocus: () => true,
    body: { appendChild() {}, removeChild() {} },
    getElementById: (id) => getEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ value: "", style: {}, setAttribute() {}, focus() {}, select() {} }),
    execCommand: () => false,
    addEventListener() {},
    removeEventListener() {}
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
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
    Error,
    Promise,
    Headers,
    AbortController,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    queueMicrotask: (fn) => Promise.resolve().then(fn),
    setTimeout: (fn, delayMs = 0) => {
      const id = nextTimeoutId++;
      timeouts.set(id, { fn, delayMs });
      return id;
    },
    clearTimeout: (id) => {
      timeouts.delete(id);
    },
    setInterval: (fn, delayMs = 0) => {
      const id = nextIntervalId++;
      intervals.set(id, { fn, delayMs });
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
    localStorage: {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      }
    },
    sessionStorage: {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      }
    },
    navigator: {
      language: "en-US",
      clipboard: { async writeText() {} }
    },
    document: doc,
    fetch: defaultFetch,
    window: null
  };
  sandbox.window = {
    location: { search: locationSearch },
    sidecar: sidecarObj,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  };
  sandbox.self = sandbox.window;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1], ctx, { filename: "dashboard-v1132-test.js" });

  return {
    ctx,
    doc,
    getEl,
    intervals,
    timeouts,
    fetchCalls,
    evalExpr: (expr) => vm.runInContext(expr, ctx)
  };
}

// =============================================================================
// 1. New P2 #13 — Opening a 2nd dashboard must NOT cancel "paused for this app"
// =============================================================================
test("Linux and macOS dashboards share host identity and recognize rapid restarts", (t) => {
  const tmp = makeTmpDir("agy-posix-session-");
  const store = new ContextModeStore(path.join(tmp, "context.db"));
  t.after(() => { store.close(); rmSafe(tmp); });
  const start = "Wed Dec  2 02:10:00 2026";
  const startedAt = Date.parse(start + " GMT");
  const proc = (pid, parent, name) => [pid, parent, start, name].join("   ");
  const wrappers = [proc(80, 40, "sh"), proc(81, 40, "node"), proc(90, 1, "language_server")];
  for (const app of ["antigravity", "/Applications/Antigravity.app/Contents/MacOS/Electron"]) {
    const listing = [proc(40, 1, app), ...wrappers].join("\n");
    for (const parent of [80, 81, 1]) {
      assert.deepEqual(findPosixHostSession(listing, parent), { pid: 40, startedAt });
    }
  }
  assert.equal(findPosixHostSession(wrappers.join("\n"), 81), null);
  assert.equal(findPosixHostSession(wrappers.join("\n"), 90).pid, 90);
  store.setPaused(true, "app");
  store.setMeta("app_session_start_time", String(startedAt + 60_000));
  assert.equal(reconcileAppSessionOverrides(store, startedAt, "40:" + startedAt).cleared, false);
  assert.equal(reconcileAppSessionOverrides(store, startedAt, "40:" + startedAt).cleared, false);
  assert.equal(store.isPaused("app"), true);
  assert.equal(reconcileAppSessionOverrides(store, startedAt, "50:" + startedAt).cleared, true);
  assert.equal(store.isPaused("app"), false);
});

test("v1.13.2-P2-13: reconcileAppSessionOverrides & 2nd dashboard startup preserve app-scoped pause and only clear on real host restart", () => {
  const tmp = makeTmpDir("agy-v1132-p213-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  try {
    // Seed app-scoped pause override
    store.setPaused(true, "app");
    assert.equal(store.isPaused("app"), true);

    // 1. When hostStart === 0 (non-Windows or Windows query failed), NEVER clear overrides or overwrite meta
    const rZero1 = reconcileAppSessionOverrides(store, 0);
    assert.deepEqual(rZero1, { cleared: false, updated: false });
    assert.equal(store.isPaused("app"), true, "hostStart=0 must preserve paused:session:app");
    assert.equal(store.getMeta("app_session_start_time", null), null, "hostStart=0 must not write Node uptime into app_session_start_time");

    // 2. First confirmed host start time records timestamp WITHOUT clearing pre-existing app pause
    const hostStart1 = 1_750_000_000_000;
    const rFirst = reconcileAppSessionOverrides(store, hostStart1);
    assert.deepEqual(rFirst, { cleared: false, updated: true });
    assert.equal(store.isPaused("app"), true, "first recorded host start must not wipe existing paused:session:app");
    assert.equal(store.getMeta("app_session_start_time"), String(hostStart1));

    // 3. Opening a 2nd dashboard during the SAME host session (or <= 5000ms jitter) preserves app pause
    const rSame = reconcileAppSessionOverrides(store, hostStart1 + 2500);
    assert.deepEqual(rSame, { cleared: false, updated: false });
    assert.equal(store.isPaused("app"), true, "same host session within 5s tolerance must preserve paused:session:app");

    // 4. Subsequent process where hostStart === 0 still preserves stored start time & pause
    const rZero2 = reconcileAppSessionOverrides(store, 0);
    assert.deepEqual(rZero2, { cleared: false, updated: false });
    assert.equal(store.isPaused("app"), true);
    assert.equal(store.getMeta("app_session_start_time"), String(hostStart1));

    // 5. Real host restart (> 5000ms delta) clears app-scoped overrides and updates app_session_start_time
    const hostStart2 = hostStart1 + 60_000;
    const rRestart = reconcileAppSessionOverrides(store, hostStart2);
    assert.deepEqual(rRestart, { cleared: true, updated: true });
    assert.equal(store.isPaused("app"), false, "real host restart (>5s) must clear paused:session:app");
    assert.equal(store.getMeta("app_session_start_time"), String(hostStart2));

    // 6. Real two-process dashboard startup check (fresh DB): pausing for this app survives Process 1 and Process 2 startups
    const dbPath2 = path.join(tmp, "context-two-proc.db");
    const store2 = new ContextModeStore({ dbPath: dbPath2 });
    store2.setPaused(true, "app");
    assert.equal(store2.isPaused("app"), true);
    store2.close();

    const probeCode = `
      import { registerSidecarRoutes, closeRuntimeStore } from ${JSON.stringify(new URL("../sidecars/dashboard/server.mjs", import.meta.url).href)};
      const routes = new Map();
      registerSidecarRoutes({ api(r, h, m) { routes.set(m + ":" + r, h); } });
      const stats = await routes.get("POST:/api/stats")({ scope: "app", conversationId: "default" });
      console.log(JSON.stringify({ isPaused: stats.isPaused }));
      closeRuntimeStore();
    `;
    const runEnv = { ...process.env, AGY_DART_DB_PATH: dbPath2 };
    const out1 = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", probeCode], {
        env: runEnv,
        encoding: "utf8",
        timeout: 15_000
      }).trim()
    );
    const out2 = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", probeCode], {
        env: runEnv,
        encoding: "utf8",
        timeout: 15_000
      }).trim()
    );
    assert.equal(out1.isPaused, true, "Dashboard process 1 must keep paused:session:app active");
    assert.equal(out2.isPaused, true, "Opening a 2nd dashboard process must NOT cancel paused:session:app");
  } finally {
    try {
      store.close();
    } catch {}
    rmSafe(tmp);
  }
});

// =============================================================================
// 2. New P2 #14 — "this app" search pushes sinceTs into SQL before top-K
// =============================================================================
test("v1.13.2-P2-14: handleSearchPayload(scope='app'|'session') pushes sinceTs into SQL so >20 older high-BM25 sources do not hide current-app matches", () => {
  const tmp = makeTmpDir("agy-v1132-p214-");
  const dbPath = path.join(tmp, "context.db");
  const prevDbPath = process.env.AGY_DART_DB_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  closeRuntimeStore();

  try {
    const store = new ContextModeStore({ dbPath });
    store.open();
    // Use 365 days ago so historical fixtures remain strictly older than getHostStartTime()
    // even when the host Antigravity process has stayed open >24 hours.
    const oldTs = Date.now() - 365 * 24 * 60 * 60 * 1000;
    const futureAppTs = Date.now() + 60_000;
    const oldIds = new Set();
    const newIds = new Set();

    // 30 historical sources with heavy term repetition (dominate global top-20 BM25)
    for (let i = 1; i <= 30; i += 1) {
      const idx = store.indexContent({
        sessionId: `old-sess-${i}`,
        kind: "doc",
        label: `old-history-${i}`,
        content: `phoenix_signal_token phoenix_signal_token phoenix_signal_token phoenix_signal_token historical record ${i}`
      });
      oldIds.add(idx.sourceId);
      store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(oldTs - i * 1000, idx.sourceId);
    }

    // 3 current-app sources with sparse occurrence (ranked below all 30 historical sources globally)
    for (let i = 1; i <= 3; i += 1) {
      const idx = store.indexContent({
        sessionId: `new-app-sess-${i}`,
        kind: "doc",
        label: `current-app-${i}`,
        content: `Current session note #${i} with extra padding text about deployment diagnostics and one phoenix_signal_token marker.`
      });
      newIds.add(idx.sourceId);
      store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(futureAppTs + i * 1000, idx.sourceId);
    }
    store.close();

    // App scope must find ALL 3 current-app sources (previously returned 0 because global top-20 were all old!)
    const appRes = handleSearchPayload({ scope: "app" }, ["phoenix_signal_token"]);
    assert.equal(appRes.hits.length, 3, `expected all 3 current-app hits, got ${appRes.hits.length}`);
    assert.equal(appRes.totalMatches, 3, `expected accurate totalMatches=3, got ${appRes.totalMatches}`);
    for (const hit of appRes.hits) {
      assert.equal(newIds.has(hit.sourceId), true, `hit ${hit.sourceId} must be from current app session`);
      assert.equal(oldIds.has(hit.sourceId), false, `historical source ${hit.sourceId} must not leak into app scope`);
    }

    // Session alias scope ('session' mapped to app in resolveTargetSession) behaves identically
    const sessRes = handleSearchPayload({ scope: "session" }, ["phoenix_signal_token"]);
    assert.equal(sessRes.hits.length, 3);
    assert.equal(sessRes.totalMatches, 3);

    // Lifetime scope still searches across full history (limit 5)
    const lifeRes = handleSearchPayload({ scope: "lifetime" }, ["phoenix_signal_token"]);
    assert.equal(lifeRes.hits.length, 5);
    assert.ok(lifeRes.totalMatches >= 33, `lifetime totalMatches should include old+new (>=33), got ${lifeRes.totalMatches}`);
  } finally {
    closeRuntimeStore();
    if (prevDbPath === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDbPath;
    rmSafe(tmp);
  }
});

// =============================================================================
// 3. New P2 #15 — Remote alerts only persist dedupe after ok:true, retry on failure
// =============================================================================
test("v1.13.2-P2-15: remote alerts (stall, watermark_critical, keepalive_exhausted) dedupe in-flight, retry after transient failure, and notify once after ok:true", async () => {
  const tmp = makeTmpDir("agy-v1132-p215-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  let nowWall = 1_750_000_000_000;
  let monoNs = 1_000_000_000n;

  const attemptsByType = { stall: 0, watermark_critical: 0, keepalive_exhausted: 0 };
  const pendingResolvers = [];
  let mode = "defer_fail"; // "defer_fail" | "throw" | "ok"

  try {
    const cfg = {
      stallWatchdog: true,
      watchdogDesktopNotify: false,
      ttlDesktopNotify: false,
      watermarkDesktopNotify: false,
      watchdogLlmLowSec: 60,
      watchdogLlmMidSec: 60,
      watchdogLlmHighSec: 60,
      watchdogPollMs: 5000,
      ttlNotifyLeadSec: 60,
      ttlNotifyMinTokens: 50000,
      ttlKeepalive: true,
      ttlKeepaliveMaxCount: 1,
      cacheTtlSec: 300,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/alert",
      remoteNotifyEvents: [...REMOTE_NOTIFY_EVENTS]
    };

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => cfg,
      nowFn: () => nowWall,
      monoNsFn: () => monoNs,
      remoteAlertRetryBackoffMs: 10_000,
      keepaliveSendFn: async () => ({ ok: true }),
      remoteNotifyFn: async (evt) => {
        attemptsByType[evt.eventType] = (attemptsByType[evt.eventType] || 0) + 1;
        if (mode === "defer_fail") {
          return new Promise((resolve) => {
            pendingResolvers.push(() => resolve({ ok: false, channel: "webhook", error: "HTTP 503" }));
          });
        }
        if (mode === "throw") {
          throw new Error("ECONNRESET");
        }
        return { ok: true, channel: "webhook" };
      }
    });

    // Seed stalled + critical watermark conversation
    writeWatchdogLease(store, {
      conversationId: "conv-rn-stall",
      rootSessionId: "conv-rn-stall",
      cwd: path.join(tmp, "proj-a"),
      workspaceLabel: "proj-a",
      convTitle: "Retry Alert Test",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      contextTokens: 185000,
      windowTokens: 200000,
      watermark: "critical",
      startedTs: nowWall - 120_000,
      phaseChangedTs: nowWall - 120_000,
      updatedTs: nowWall - 120_000,
      lastHeartbeatTs: nowWall - 120_000
    });

    // Seed idle keepalive-exhausted conversation (50s remaining TTL -> plenty of room for retries)
    writeWatchdogLease(store, {
      conversationId: "conv-rn-ka",
      rootSessionId: "conv-rn-ka",
      cwd: path.join(tmp, "proj-b"),
      workspaceLabel: "proj-b",
      convTitle: "Keepalive Exhausted Test",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      contextTokens: 90000,
      windowTokens: 200000,
      idleAnchorTs: nowWall - 250_000,
      cacheOriginTs: nowWall - 250_000,
      phaseChangedTs: nowWall - 250_000,
      updatedTs: nowWall - 250_000,
      lastHeartbeatTs: nowWall - 250_000
    });
    store.setTtlKeepaliveState("conv-rn-ka", {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      lastIdleAnchorTs: nowWall - 600_000,
      updatedTs: nowWall - 250_000
    });

    // Tick 1: dispatches all 3 alerts and holds them in-flight
    monitor.tick();
    await flushMicrotasks(8);
    assert.deepEqual(attemptsByType, { stall: 1, watermark_critical: 1, keepalive_exhausted: 1 });
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-stall:wm_remote", ""), "", "wm_remote must NOT be written before ok:true");
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-ka:ka_remote", ""), "", "ka_remote must NOT be written before ok:true");
    assert.equal(monitor._remoteStallSent.size, 0, "_remoteStallSent must NOT be set before ok:true");

    // Tick 1b while STILL in-flight: must NOT duplicate concurrent sends
    nowWall += 1_000;
    monoNs += 1_000_000_000n;
    monitor.tick();
    await flushMicrotasks(8);
    assert.deepEqual(attemptsByType, { stall: 1, watermark_critical: 1, keepalive_exhausted: 1 }, "in-flight guard must block duplicate concurrent sends");

    // Resolve all 3 first attempts with failure { ok: false }
    while (pendingResolvers.length > 0) pendingResolvers.shift()();
    await flushMicrotasks(12);
    assert.equal(monitor.remoteNotificationCount, 0);
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-stall:wm_remote", ""), "", "failed watermark delivery must NOT persist dedupe marker");
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-ka:ka_remote", ""), "", "failed keepalive delivery must NOT persist dedupe marker");
    assert.equal(monitor._remoteStallSent.size, 0, "failed stall delivery must NOT persist _remoteStallSent");

    // Tick 2 within retry backoff (+3s < 10s): rate-limited, no immediate spam
    nowWall += 3_000;
    monoNs += 3_000_000_000n;
    monitor.tick();
    await flushMicrotasks(8);
    assert.deepEqual(attemptsByType, { stall: 1, watermark_critical: 1, keepalive_exhausted: 1 }, "retry backoff must rate-limit immediate re-sends");

    // Tick 3 after retry backoff (+10s) with thrown error: retries cleanly and still does not persist markers
    mode = "throw";
    nowWall += 10_000;
    monoNs += 10_000_000_000n;
    monitor.tick();
    await flushMicrotasks(12);
    assert.deepEqual(attemptsByType, { stall: 2, watermark_critical: 2, keepalive_exhausted: 2 }, "all 3 alert types must retry after backoff");
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-stall:wm_remote", ""), "");
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-ka:ka_remote", ""), "");
    assert.equal(monitor._remoteStallSent.size, 0);

    // Tick 4 after retry backoff (+10s) with delivery ok:true: succeeds & persists dedupe markers
    mode = "ok";
    nowWall += 10_000;
    monoNs += 10_000_000_000n;
    monitor.tick();
    await flushMicrotasks(12);
    assert.deepEqual(attemptsByType, { stall: 3, watermark_critical: 3, keepalive_exhausted: 3 });
    assert.equal(monitor.remoteNotificationCount, 3);
    assert.equal(store.getTimedMeta("cache_alert:conv-rn-stall:wm_remote", ""), "critical", "wm_remote must persist after ok:true");
    assert.ok(store.getTimedMeta("cache_alert:conv-rn-ka:ka_remote", "").startsWith("conv-rn-ka:"), "ka_remote must persist after ok:true");
    assert.ok(monitor._remoteStallSent.get("conv-rn-stall"), "_remoteStallSent must persist after ok:true");

    // Tick 5 well after confirmation (+15s): ZERO duplicate notifications for already-confirmed events
    nowWall += 15_000;
    monoNs += 15_000_000_000n;
    monitor.tick();
    await flushMicrotasks(12);
    assert.deepEqual(attemptsByType, { stall: 3, watermark_critical: 3, keepalive_exhausted: 3 }, "confirmed events must notify only once");
  } finally {
    store.close();
    rmSafe(tmp);
  }
});

// =============================================================================
// 4. New P2 #16 — Snooze (acknowledge) never overwrites IDLE lease back to LLM_INFLIGHT
// =============================================================================
test("v1.13.2-P2-16: acknowledge() uses write tx / CAS retry so concurrent Stop->IDLE + snooze preserves both IDLE and ackedUntilTs", () => {
  const tmp = makeTmpDir("agy-v1132-p216-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  const convId = "conv-snooze-race-1";
  const t1 = 1_750_000_100_000;
  const t2 = 1_750_000_250_000;
  let nowWall = t2 + 1_000;

  try {
    // Part A: Real ContextModeStore using _withWriteTx (BEGIN IMMEDIATE)
    writeWatchdogLease(store, {
      conversationId: convId,
      rootSessionId: convId,
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      subphase: "normal",
      startedTs: t1,
      phaseChangedTs: t1,
      updatedTs: t1,
      lastHeartbeatTs: t1
    });

    let writeTxCalls = 0;
    const origWithWriteTx = store._withWriteTx.bind(store);
    store._withWriteTx = (fn) => {
      writeTxCalls += 1;
      // Simulate concurrent Stop hook committing right before acknowledge acquires the write lock
      if (writeTxCalls === 1) {
        const spyTx = store._withWriteTx;
        store._withWriteTx = origWithWriteTx;
        try {
          recordHookLeaseTransition(store, "Stop", { conversationId: convId }, { directConvId: convId, nowMs: t2 });
        } finally {
          store._withWriteTx = spyTx;
        }
      }
      return origWithWriteTx(fn);
    };

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => ({ stallWatchdog: true }),
      nowFn: () => nowWall
    });

    const ackRes = monitor.acknowledge(convId, 300);
    assert.equal(ackRes.ok, true);
    assert.equal(writeTxCalls, 1, "acknowledge must run lease read+update inside store._withWriteTx");
    assert.equal(ackRes.snoozedUntilTs, nowWall + 300_000);

    const afterTxLease = readWatchdogLease(store, convId);
    assert.equal(afterTxLease?.phase, WATCHDOG_PHASES.IDLE, "concurrent Stop->IDLE must NOT be overwritten back to LLM_INFLIGHT");
    assert.equal(afterTxLease?.subphase, "stopped");
    assert.equal(afterTxLease?.updatedTs, t2, "latest updatedTs from Stop hook must be preserved");
    assert.equal(afterTxLease?.ackedUntilTs, nowWall + 300_000, "snooze ackedUntilTs must be persisted on the IDLE lease");

    // Part B: Store WITHOUT _withWriteTx falls back to writeWatchdogLeaseIfUnchanged CAS retry loop
    const mem = new Map();
    const convCas = "conv-snooze-cas-2";
    let casInjectedStop = false;
    let leaseReadCount = 0;
    const mockStore = {
      getMeta(key, fallback = null) {
        if (key === `watchdog_lease:${convCas}`) {
          leaseReadCount += 1;
          // 1st read is acknowledge()'s initial latest snapshot (LLM_INFLIGHT);
          // right before CAS verifies on 2nd read, simulate concurrent Stop->IDLE transition!
          if (leaseReadCount === 2 && !casInjectedStop) {
            casInjectedStop = true;
            const cur = JSON.parse(mem.get(key));
            mem.set(
              key,
              JSON.stringify({
                ...cur,
                phase: WATCHDOG_PHASES.IDLE,
                subphase: "stopped",
                updatedTs: t2,
                phaseChangedTs: t2,
                lastHeartbeatTs: t2
              })
            );
          }
        }
        return mem.has(key) ? mem.get(key) : fallback;
      },
      setMeta(key, val) {
        mem.set(key, String(val));
      },
      deleteMeta(key) {
        mem.delete(key);
      },
      listMetaByPrefix(prefix) {
        const rows = [];
        for (const [k, v] of mem.entries()) {
          if (k.startsWith(prefix)) rows.push({ key: k, value: v });
        }
        return rows;
      },
      isWatchdogEnabled: () => true,
      isWatchdogDesktopNotifyEnabled: () => false,
      isTtlDesktopNotifyEnabled: () => false,
      getGlobalTtlKeepaliveMaxCount: () => 0,
      getFallbackNonZeroKeepaliveMaxCount: () => 1,
      getGlobalTtlKeepaliveMinContextPct: () => 15,
      getGlobalTtlKeepaliveIntervalSec: () => 0,
      getTtlKeepaliveIntervalSec: () => 0,
      getTtlKeepaliveDeliveryMs: () => 0,
      getTtlKeepaliveState: () => ({ usedCount: 0, coldMissTripped: false, lastSentTs: 0, lastError: "" }),
      hasCustomTtlKeepaliveOverride: () => false,
      isTtlKeepaliveEnabled: () => false,
      getTtlKeepaliveMaxCount: () => 0,
      getUiLangInfo: () => ({ lang: "en", source: "default" })
    };

    writeWatchdogLease(mockStore, {
      conversationId: convCas,
      rootSessionId: convCas,
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      subphase: "normal",
      startedTs: t1,
      phaseChangedTs: t1,
      updatedTs: t1,
      lastHeartbeatTs: t1
    });
    leaseReadCount = 0;

    const casMon = new WatchdogMonitor({
      getStore: () => mockStore,
      getConfig: () => ({ stallWatchdog: true }),
      nowFn: () => nowWall
    });

    const casAck = casMon.acknowledge(convCas, 180);
    assert.equal(casAck.ok, true);
    assert.equal(casInjectedStop, true);
    assert.equal(casAck.snoozedUntilTs, nowWall + 180_000);

    const afterCasLease = readWatchdogLease(mockStore, convCas);
    assert.equal(afterCasLease?.phase, WATCHDOG_PHASES.IDLE, "CAS retry must preserve concurrent IDLE phase");
    assert.equal(afterCasLease?.updatedTs, t2, "CAS retry must preserve latest updatedTs");
    assert.equal(afterCasLease?.ackedUntilTs, nowWall + 180_000, "CAS retry must persist ackedUntilTs");
  } finally {
    store.close();
    rmSafe(tmp);
  }
});

// =============================================================================
// 5. Old P2 #3 — A -> B burst (A exit 100ms after B enter) does NOT revert on 15s rescan
// =============================================================================
test("v1.13.2-Old-P2-3: switching A->B with departing A 100ms after B stays on B across 15s rescan and forced re-selection", () => {
  const tmp = makeTmpDir("agy-v1132-ann-burst-");
  const annDir = path.join(tmp, "annotations");
  fs.mkdirSync(annDir, { recursive: true });

  const writePb = (convId, { title, viewMs, archived = false, mtimeMs }) => {
    const sec = Math.floor(viewMs / 1000);
    const nanos = (viewMs % 1000) * 1_000_000;
    const p = path.join(annDir, `${convId}.pbtxt`);
    const body = `title:"${title}"  last_user_view_time:{seconds:${sec}  nanos:${nanos}}${archived ? "  archived:true" : ""}`;
    fs.writeFileSync(p, body, "utf8");
    const t = new Date(mtimeMs);
    fs.utimesSync(p, t, t);
  };

  try {
    const obs = createAnnotationViewObserver({
      annotationsDir: annDir,
      minCheckIntervalMs: 0,
      fullRescanIntervalMs: 15_000,
      burstWindowMs: 250
    });

    // Baseline: user is viewing conv-a
    writePb("conv-a", { title: "Chat A", viewMs: 1_750_000_001_000, mtimeMs: 1_750_000_001_005 });
    const p0 = obs.poll({ prevConvId: "", nowMs: 1_750_000_002_000, force: true });
    assert.equal(p0?.conversationId, "conv-a");

    // User switches A -> B, where A's departing view timestamp is 100ms AFTER B's arriving timestamp
    writePb("conv-b", { title: "Chat B", viewMs: 1_750_000_005_000, mtimeMs: 1_750_000_005_001 });
    writePb("conv-a", { title: "Chat A", viewMs: 1_750_000_005_100, mtimeMs: 1_750_000_005_101 });
    const p1 = obs.poll({ prevConvId: "conv-a", nowMs: 1_750_000_006_000, force: true });
    assert.equal(p1?.conversationId, "conv-b", "initial A->B burst must select arriving B");
    assert.equal(p1?.viewMs, 1_750_000_005_000);

    // 15 seconds later: periodic full rescan with zero file changes must NOT jump back to A!
    const p2 = obs.poll({ prevConvId: "conv-b", nowMs: 1_750_000_022_000 });
    assert.equal(p2?.conversationId, "conv-b", "15s full rescan with zero changes must stay on B");

    // Even when an unrelated archived file changes AND force:true re-runs selectLatest, high-water burst max (5100) prevents jump back to A!
    writePb("conv-archived-noise", {
      title: "Archived Noise",
      viewMs: 1_750_000_000_500,
      archived: true,
      mtimeMs: 1_750_000_024_000
    });
    const p3 = obs.poll({ prevConvId: "conv-b", nowMs: 1_750_000_025_000, force: true });
    assert.equal(p3?.conversationId, "conv-b", "forced re-selection after unrelated change must still stay on B");

    // Genuine later switch B -> A (new burst at 40_000 / 40_100 > 5_100) switches cleanly to A
    writePb("conv-a", { title: "Chat A", viewMs: 1_750_000_040_000, mtimeMs: 1_750_000_040_001 });
    writePb("conv-b", { title: "Chat B", viewMs: 1_750_000_040_100, mtimeMs: 1_750_000_040_101 });
    const p4 = obs.poll({ prevConvId: "conv-b", nowMs: 1_750_000_041_000 });
    assert.equal(p4?.conversationId, "conv-a", "new genuine B->A burst must switch to A");
    obs.reset();
  } finally {
    rmSafe(tmp);
  }
});

// =============================================================================
// 6. Old P2 #5 — Windows in-place overwrite with unchanged parent dir mtime detected immediately
// =============================================================================
test("v1.13.2-Old-P2-5: in-place .pbtxt overwrite with unchanged parent dir mtime (and same-mtime size change) is detected before the periodic rescan", async () => {
  const tmp = makeTmpDir("agy-v1132-ann-inplace-");
  const annDir = path.join(tmp, "annotations");
  fs.mkdirSync(annDir, { recursive: true });

  const writePb = (convId, { title, viewMs, extra = "", mtimeMs }) => {
    const sec = Math.floor(viewMs / 1000);
    const nanos = (viewMs % 1000) * 1_000_000;
    const p = path.join(annDir, `${convId}.pbtxt`);
    const body = `title:"${title}"  last_user_view_time:{seconds:${sec}  nanos:${nanos}}${extra ? `  ${extra}` : ""}`;
    fs.writeFileSync(p, body, "utf8");
    const t = new Date(mtimeMs);
    fs.utimesSync(p, t, t);
    return p;
  };

  try {
    const obs = createAnnotationViewObserver({
      annotationsDir: annDir,
      minCheckIntervalMs: 0,
      fullRescanIntervalMs: 15_000
    });

    writePb("conv-a", { title: "Window A", viewMs: 1_750_000_010_000, mtimeMs: 1_750_000_010_000 });
    writePb("conv-b", { title: "Window B", viewMs: 1_750_000_009_000, mtimeMs: 1_750_000_009_000 });

    const p0 = obs.poll({ prevConvId: "", nowMs: 1_750_000_020_000 });
    assert.equal(p0?.conversationId, "conv-a");

    // Capture parent directory timestamps before in-place overwrite
    const origDirSt = fs.statSync(annDir);

    // Overwrite conv-b.pbtxt in-place AND restore annDir mtime (exact Windows NTFS behavior)
    writePb("conv-b", { title: "Window B Active", viewMs: 1_750_000_021_000, mtimeMs: 1_750_000_021_005 });
    fs.utimesSync(annDir, origDirSt.atime, origDirSt.mtime);

    // Poll only 1s later (well before 15s fullRescanIntervalMs) -> MUST detect conv-b immediately!
    const waitForView = async (prevConvId, expected, nowMs) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        const selected = obs.poll({ prevConvId, nowMs });
        if (selected?.conversationId === expected) return selected;
      }
      assert.fail(`No annotation change event for ${expected}`);
    };
    const p1 = await waitForView("conv-a", "conv-b", 1_750_000_021_500);
    assert.equal(p1?.conversationId, "conv-b", "in-place overwrite with unchanged parent dir mtime must be detected immediately");
    assert.equal(p1?.title, "Window B Active");

    // Same-tick overwrite: conv-a keeps exact same file mtimeMs (1_750_000_010_000) & parent dir mtime,
    // but content size changes with newer viewMs -> MUST still be detected immediately via size check!
    writePb("conv-a", {
      title: "Window A Resumed Longer Title",
      viewMs: 1_750_000_022_000,
      extra: 'side_question_cascade_ids:"sq-size-bump"',
      mtimeMs: 1_750_000_010_000
    });
    fs.utimesSync(annDir, origDirSt.atime, origDirSt.mtime);

    const p2 = await waitForView("conv-b", "conv-a", 1_750_000_022_500);
    assert.equal(p2?.conversationId, "conv-a", "same-mtime different-size overwrite must be detected immediately");
    assert.equal(p2?.title, "Window A Resumed Longer Title");
    obs.reset();
  } finally {
    rmSafe(tmp);
  }
});

// =============================================================================
test("an unchanged annotation poll stats only its directory between rescans", () => {
  const dir = makeTmpDir("agy-ann-idle-");
  const obs = createAnnotationViewObserver({ annotationsDir: dir });
  const stat = fs.statSync;
  try {
    for (let i = 0; i < 512; i++) {
      fs.writeFileSync(path.join(dir, `conv-${i}.pbtxt`), `last_user_view_time:{seconds:${1_750_000_000 + i}}`);
    }
    const first = obs.poll({ nowMs: 1_750_010_000_000 });
    assert.equal(first?.conversationId, "conv-511");
    const calls = [];
    fs.statSync = (file, ...args) => { calls.push(file); return stat(file, ...args); };
    const idle = obs.poll({ nowMs: 1_750_010_001_200, prevConvId: first.conversationId });
    assert.equal(idle?.conversationId, first.conversationId);
    assert.deepEqual(calls, [dir]);
  } finally {
    fs.statSync = stat;
    obs.reset();
    rmSafe(dir);
  }
});

// 7. Old P2 #4 — Session later classified as subagent is unbound as handoff target
// =============================================================================
test("v1.13.2-Old-P2-4: late-classified subagent clears inferred/override handoff target, disables handoff buttons, ignores subagent kv fallback, and recovers on new primary", async () => {
  let kvPayload = { ok: true, transcriptFound: false };
  let wdPayload = {
    ok: true,
    enabled: true,
    sessions: [
      {
        conversationId: "conv-late-sub-only",
        convTitle: "Temp Session",
        phase: "LLM_INFLIGHT",
        lastUserTurnTs: 50_000,
        isSubagent: false,
        isCliSession: false
      }
    ],
    lastHostFocused: null
  };

  const vmEnv = createDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1",
    fetchImpl: async (url) => {
      if (url === "/api/popout") {
        return { ok: true, status: 200, async json() { return { ok: true, alwaysOnTop: true, alwaysOnTopSupported: true }; } };
      }
      if (url === "/api/watchdog") {
        return { ok: true, status: 200, async json() { return wdPayload; } };
      }
      if (url === "/api/cache-diag") {
        return { ok: true, status: 200, async json() { return kvPayload; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 1000, totalReturnedBytes: 200 }; } };
    }
  });
  await flushMicrotasks(12);

  // Initially bound before subagent classification arrives
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-late-sub-only");
  assert.equal(vmEnv.evalExpr("getConfirmedConversationId()"), "conv-late-sub-only");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").disabled, false);
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").disabled, false);

  // Seed a handoff snapshot to verify it is cleared when target is disqualified
  vmEnv.evalExpr("cachedHandoffSnapshot = { conversationId: 'conv-late-sub-only', markdown: '# stale' };");
  const epochBefore = vmEnv.evalExpr("hostSwitchEpoch");

  // Reclassified as subagent with NO other primary sessions available
  const wdOnlySubagent = {
    ok: true,
    enabled: true,
    sessions: [
      {
        conversationId: "conv-late-sub-only",
        convTitle: "Subagent Worker",
        phase: "LLM_INFLIGHT",
        lastUserTurnTs: 50_000,
        isSubagent: true,
        isCliSession: false
      }
    ],
    lastHostFocused: null
  };
  wdPayload = wdOnlySubagent;
  const changed = vmEnv.evalExpr(`cachedWatchdog = ${JSON.stringify(wdOnlySubagent)}; maybeAdvanceStandaloneFallbackConversation(cachedWatchdog);`);
  assert.equal(changed, true, "disqualifying current sole session must advance/clear state rather than returning false");
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "", "inferredFallbackConvId must be cleared when disqualified with no replacement");
  assert.equal(vmEnv.evalExpr("getConfirmedConversationId()"), "", "getConfirmedConversationId must return empty string for disqualified subagent");
  assert.ok(vmEnv.evalExpr("hostSwitchEpoch") > epochBefore, "hostSwitchEpoch must bump on disqualification");
  assert.equal(vmEnv.evalExpr("cachedHandoffSnapshot"), null, "handoff snapshot must be cleared");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").disabled, true, "Copy Prompt button must disable when target is disqualified");
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").disabled, true, "Copy Live Brief button must disable when target is disqualified");
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.target, "");

  // Even if selectedConvOverride was locked to a session later reclassified as subagent, getConfirmedConversationId rejects it and maybeAdvance clears it
  vmEnv.evalExpr("selectedConvOverride = 'conv-late-sub-only';");
  assert.equal(vmEnv.evalExpr("getConfirmedConversationId()"), "", "getConfirmedConversationId must reject disqualified selectedConvOverride");
  const clearedOverride = vmEnv.evalExpr("maybeAdvanceStandaloneFallbackConversation(cachedWatchdog);");
  assert.equal(clearedOverride, true);
  assert.equal(vmEnv.evalExpr("selectedConvOverride"), "", "disqualified selectedConvOverride must be cleared");

  // kvP must NOT adopt a subagent ttlKeepalive.conversationId back into inferredFallbackConvId
  kvPayload = {
    ok: true,
    transcriptFound: true,
    turnsWithUsage: 2,
    currentContextTokens: 40000,
    resolvedConversationId: "conv-sub-from-kv",
    ttlKeepalive: { conversationId: "conv-sub-from-kv", isSubagent: true, enabled: false }
  };
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(10);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "", "kvP must ignore ttlKeepalive.conversationId when isSubagent === true");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").disabled, true);

  // When a valid primary session arrives, auto-follow & handoff buttons recover cleanly
  const wdRecovered = {
    ok: true,
    enabled: true,
    sessions: [
      wdOnlySubagent.sessions[0],
      {
        conversationId: "conv-primary-new",
        convTitle: "Main Feature Chat",
        phase: "IDLE",
        lastUserTurnTs: 80_000,
        isSubagent: false,
        isCliSession: false
      }
    ],
    lastHostFocused: null
  };
  wdPayload = wdRecovered;
  const recovered = vmEnv.evalExpr(`cachedWatchdog = ${JSON.stringify(wdRecovered)}; maybeAdvanceStandaloneFallbackConversation(cachedWatchdog);`);
  assert.equal(recovered, true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-primary-new");
  assert.equal(vmEnv.evalExpr("getConfirmedConversationId()"), "conv-primary-new");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").disabled, false, "handoff prompt button must re-enable on valid primary session");
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").disabled, false, "handoff brief button must re-enable on valid primary session");
});

// =============================================================================
// 8. Old P2 #8 — /api/cache-diag consecutive failures are not masked by /api/stats success
// =============================================================================
test("v1.13.2-Old-P2-8: consecutive /api/cache-diag failures mark cache card & refresh health stale even when /api/stats keeps succeeding, preserve context tokens, and clear on recovery", async () => {
  let statsRawBytes = 50_000;
  let kvMode = "ok_initial"; // "ok_initial" | "http_500" | "ok_false" | "ok_recovered"
  let delayStatsMs = 0;

  const vmEnv = createDashboardVm({
    hasSidecar: false,
    locationSearch: "",
    fetchImpl: async (url) => {
      if (url === "/api/stats") {
        if (delayStatsMs > 0) {
          await new Promise((r) => setTimeout(r, delayStatsMs));
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, totalRawBytes: statsRawBytes, totalReturnedBytes: 10_000 };
          }
        };
      }
      if (url === "/api/cache-diag") {
        if (kvMode === "http_500") {
          return { ok: false, status: 500, async json() { return { ok: false, error: "internal" }; } };
        }
        if (kvMode === "ok_false") {
          return { ok: true, status: 200, async json() { return { ok: false, error: "EBUSY" }; } };
        }
        const ctxTokens = kvMode === "ok_recovered" ? 307_200 : 256_000;
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              transcriptFound: true,
              turnsWithUsage: 6,
              currentContextTokens: ctxTokens,
              modelProfile: { id: "gemini-4-512k", windowTokens: 512_000 },
              watermark: "ok",
              warnTokens: 332_800,
              criticalTokens: 409_600,
              cacheTtlSec: 1200
            };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true, sessions: [], recentSources: [], recentEvents: [] }; } };
    }
  });
  await vmEnv.evalExpr("activeRefreshPromise");
  await flushMicrotasks(10);

  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "256k / 512k");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");
  assert.equal(vmEnv.evalExpr("kvConsecutiveFailures"), 0);
  assert.ok(vmEnv.evalExpr("kvLastSuccessAt") > 0);
  assert.equal(vmEnv.getEl("kv-cache-card").classList.contains("is-stale"), false);
  assert.equal(vmEnv.getEl("refresh-btn").classList.contains("is-stale"), false);

  // Failure #1: single transient EBUSY must preserve context and NOT mark stale yet
  statsRawBytes = 64_000;
  kvMode = "ok_false";
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(10);
  assert.equal(vmEnv.evalExpr("kvConsecutiveFailures"), 1);
  assert.equal(vmEnv.evalExpr("kvLastError"), "EBUSY");
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "256k / 512k", "1st failure must preserve cached context");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");
  assert.equal(vmEnv.getEl("kv-cache-card").classList.contains("is-stale"), false, "1st transient failure must not mark stale yet");

  // Failure #2 (with /api/stats resolving AFTER /api/cache-diag): stats updates normally, cache card & refresh-btn MUST show stale!
  statsRawBytes = 102_400;
  kvMode = "http_500";
  delayStatsMs = 15;
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(10);
  assert.equal(vmEnv.evalExpr("statsConsecutiveFailures"), 0, "stats health must remain healthy");
  assert.equal(vmEnv.evalExpr("cachedDisconnectedErr"), null, "stats must not show disconnected");
  assert.equal(vmEnv.getEl("total-raw").innerText, "100.0 KB", "stats card must continue updating normally");
  assert.equal(vmEnv.evalExpr("kvConsecutiveFailures"), 2, "/api/stats success must NOT reset kvConsecutiveFailures");
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "256k / 512k", "stale cache card must still preserve last known context");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");
  assert.equal(vmEnv.getEl("kv-cache-card").classList.contains("is-stale"), true, "2nd consecutive cache-diag failure must mark #kv-cache-card.is-stale");
  assert.equal(vmEnv.getEl("kv-cache-card").dataset.kvStale, "1");
  assert.equal(vmEnv.getEl("ctx-overview-box").classList.contains("is-stale"), true, "stats finishing after kvP must preserve #ctx-overview-box.is-stale");
  assert.equal(vmEnv.getEl("kv-ctx-synth-note").classList.contains("is-stale"), true);
  assert.match(vmEnv.getEl("kv-ctx-synth-note").textContent, /stale|HTTP 500/i);
  assert.equal(vmEnv.getEl("refresh-btn").classList.contains("is-stale"), true, "#refresh-btn must reflect stale cache diagnostics");

  // Recovery: /api/cache-diag succeeds again -> stale indicators clear & fresh tokens render
  delayStatsMs = 0;
  kvMode = "ok_recovered";
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(10);
  assert.equal(vmEnv.evalExpr("kvConsecutiveFailures"), 0);
  assert.equal(vmEnv.evalExpr("kvLastError"), null);
  assert.equal(vmEnv.getEl("kv-cache-card").classList.contains("is-stale"), false, "recovery must clear #kv-cache-card.is-stale");
  assert.equal(vmEnv.getEl("kv-cache-card").dataset.kvStale, "0");
  assert.equal(vmEnv.getEl("ctx-overview-box").classList.contains("is-stale"), false);
  assert.equal(vmEnv.getEl("kv-ctx-synth-note").classList.contains("is-stale"), false);
  assert.equal(vmEnv.getEl("refresh-btn").classList.contains("is-stale"), false);
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "307k / 512k");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "60.0%");
});

// =============================================================================
// 9. Old P2 #9 — popout-window.mjs catches async ENOENT on spawn & skips configure
// =============================================================================
test("v1.13.2-Old-P2-9: openPopoutCompanionWindow awaits spawn vs async ENOENT, skips configurePopoutWindow on error, and keeps stub compatibility", async () => {
  const edgePath = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

  // 1. EventEmitter child emitting async ENOENT -> returns { ok: false, launched: false } and skips configurePopoutWindow
  let configureCallsOnErr = 0;
  const enoentRes = await openPopoutCompanionWindow("http://127.0.0.1:54321/?popout=1", {
    platform: "win32",
    focusExisting: false,
    env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    existsSync: (p) => p === edgePath,
    spawnFn: () => {
      const ee = new EventEmitter();
      ee.unref = () => {};
      process.nextTick(() => {
        const err = new Error("spawn msedge.exe ENOENT");
        err.code = "ENOENT";
        ee.emit("error", err);
      });
      return ee;
    },
    execFileFn: (_f, _a, opts, cb) => {
      const act = opts?.env?.AGY_DART_POPOUT_WIN_ACTION;
      if (act === "configure") configureCallsOnErr += 1;
      cb(null, "NONE\r\n");
    }
  });
  assert.equal(enoentRes.ok, false);
  assert.equal(enoentRes.launched, false);
  assert.equal(enoentRes.alwaysOnTop, false);
  assert.match(enoentRes.error, /ENOENT/);
  assert.equal(configureCallsOnErr, 0, "must skip configurePopoutWindow when spawn fails asynchronously");

  // 2. EventEmitter child emitting async 'spawn' -> succeeds, calls unref(), configures window, and absorbs post-spawn errors
  let unrefCalled = false;
  let configureCallsOnOk = 0;
  let spawnedEmitter = null;
  const spawnedRes = await openPopoutCompanionWindow("http://127.0.0.1:54321/?popout=1", {
    platform: "win32",
    focusExisting: false,
    env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    existsSync: (p) => p === edgePath,
    spawnFn: () => {
      const ee = new EventEmitter();
      spawnedEmitter = ee;
      ee.unref = () => {
        unrefCalled = true;
      };
      process.nextTick(() => {
        ee.emit("spawn");
      });
      return ee;
    },
    execFileFn: (_f, _a, opts, cb) => {
      const act = opts?.env?.AGY_DART_POPOUT_WIN_ACTION;
      if (act === "configure") {
        configureCallsOnOk += 1;
        cb(null, "CONFIG_OK_PINNED\r\n");
        return;
      }
      cb(null, "NONE\r\n");
    }
  });
  assert.equal(spawnedRes.ok, true);
  assert.equal(spawnedRes.launched, true);
  assert.equal(spawnedRes.configured, true);
  assert.equal(spawnedRes.alwaysOnTop, true);
  assert.equal(unrefCalled, true);
  assert.equal(configureCallsOnOk, 1);
  assert.doesNotThrow(() => spawnedEmitter.emit("error", new Error("late post-spawn error")));

  // 3. Real Node ChildProcess async ENOENT (nonexistent executable path) -> caught cleanly as ok:false, launched:false
  const fakeMissingEdge = path.join(os.tmpdir(), "agy-nonexistent-browser-dir-99999", "Microsoft", "Edge", "Application", "msedge.exe");
  let realConfigureCalls = 0;
  const realEnoentRes = await openPopoutCompanionWindow("http://127.0.0.1:54321/?popout=1", {
    platform: "win32",
    focusExisting: false,
    env: { "ProgramFiles(x86)": path.join(os.tmpdir(), "agy-nonexistent-browser-dir-99999") },
    existsSync: (p) => p === fakeMissingEdge,
    spawnFn: nodeSpawn,
    execFileFn: (_f, _a, opts, cb) => {
      if (opts?.env?.AGY_DART_POPOUT_WIN_ACTION === "configure") realConfigureCalls += 1;
      cb(null, "NONE\r\n");
    }
  });
  assert.equal(realEnoentRes.ok, false);
  assert.equal(realEnoentRes.launched, false);
  assert.match(realEnoentRes.error, /ENOENT/);
  assert.equal(realConfigureCalls, 0, "real ChildProcess ENOENT must skip configurePopoutWindow");

  // 4. Lightweight stub without .once() (legacy mock compatibility + async error detection)
  let stubConfigureOnErr = 0;
  const stubErrRes = await openPopoutCompanionWindow("http://127.0.0.1:54321/?popout=1", {
    platform: "win32",
    focusExisting: false,
    env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    existsSync: (p) => p === edgePath,
    spawnFn: () => ({
      on(ev, fn) {
        if (ev === "error") {
          queueMicrotask(() => fn(new Error("spawn stub ENOENT")));
        }
      },
      unref() {}
    }),
    execFileFn: (_f, _a, opts, cb) => {
      if (opts?.env?.AGY_DART_POPOUT_WIN_ACTION === "configure") stubConfigureOnErr += 1;
      cb(null, "NONE\r\n");
    }
  });
  assert.equal(stubErrRes.ok, false);
  assert.equal(stubErrRes.launched, false);
  assert.match(stubErrRes.error, /ENOENT/);
  assert.equal(stubConfigureOnErr, 0);
});
