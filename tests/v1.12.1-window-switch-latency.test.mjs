import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import {
  PARSED_DIAG_CACHE_MAX_ENTRIES,
  createFastConversationMetadataHandler,
  getParsedDiagCacheEntry,
  getParsedDiagCacheSize,
  installFastSidecarMetadataRoute,
  resetParsedDiagCache,
  setParsedDiagCacheEntry
} from "../sidecars/dashboard/server.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

function createLatencyDashboardVm({
  nativeConvId = "conv-a",
  locationSearch = "",
  workspaceUris = ["file:///e%3A/work"],
  fetchImpl = null,
  initialRowWidth = 600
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

  let rowWidth = initialRowWidth;
  let resizeCb = null;
  let intersectionCb = null;
  let intersectionDisconnected = 0;
  let resizeDisconnected = 0;

  class MockResizeObserver {
    constructor(cb) {
      resizeCb = cb;
    }
    observe() {}
    disconnect() {
      resizeDisconnected += 1;
    }
  }

  class MockIntersectionObserver {
    constructor(cb) {
      intersectionCb = cb;
    }
    observe() {}
    disconnect() {
      intersectionDisconnected += 1;
    }
  }

  const topbarRowEl = {
    get clientWidth() {
      return rowWidth;
    },
    querySelector() {
      return null;
    }
  };
  const jumpStripEl = {
    closest(sel) {
      return sel === ".topbar-row" ? topbarRowEl : null;
    },
    setAttribute() {},
    getAttribute() {
      return null;
    }
  };

  let nextIntervalId = 1;
  const intervals = new Map(); // id -> { fn, delayMs }
  let nextTimeoutId = 1;
  const timeouts = new Map(); // id -> { fn, delayMs }
  const winListeners = new Map();
  const docListeners = new Map();

  const addMapListener = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const removeMapListener = (map, type, fn) => {
    map.get(type)?.delete(fn);
  };

  let currentNativeConvId = nativeConvId;
  let currentWorkspaceUris = [...workspaceUris];
  let wsChangeCb = null;
  const fetchCalls = [];

  const defaultFetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : {} });
    if (typeof fetchImpl === "function") {
      return fetchImpl(url, opts);
    }
    if (url === "/api/stats") {
      return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 1000, totalReturnedBytes: 200 }; } };
    }
    if (url === "/api/doctor") {
      return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 4096, walSizeBytes: 0 }; } };
    }
    if (url === "/api/cache-diag") {
      return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
    }
    if (url === "/api/watchdog") {
      return { ok: true, status: 200, async json() { return { ok: true, enabled: true, current: null, sessions: [], alertingSessions: [] }; } };
    }
    if (url === "/api/resume") {
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
    return { ok: true, status: 200, async json() { return { ok: true }; } };
  };

  const sidecar = {
    get conversationId() {
      return currentNativeConvId;
    },
    set conversationId(v) {
      currentNativeConvId = v;
    },
    fetch: defaultFetch,
    async getWorkspaceUris() {
      return [...currentWorkspaceUris];
    },
    onWorkspaceChange(fn) {
      wsChangeCb = fn;
      return () => {
        if (wsChangeCb === fn) wsChangeCb = null;
      };
    },
    ui: {
      toggleConversation() {}
    }
  };

  let currentNowMs = 1_700_000_000_000;
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length === 0 ? [currentNowMs] : args));
    }
    static now() {
      return currentNowMs;
    }
  }

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date: FakeDate,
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
    ResizeObserver: MockResizeObserver,
    IntersectionObserver: MockIntersectionObserver,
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
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); }
    },
    sessionStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); }
    },
    navigator: { language: "zh-CN", clipboard: { async writeText() {} } },
    document: {
      title: "",
      documentElement: { lang: "zh", dataset: {}, setAttribute() {}, classList: { add() {}, remove() {} } },
      hidden: false,
      hasFocus: () => true,
      body: { appendChild() {}, removeChild() {} },
      getElementById: (id) => getEl(id),
      querySelector: (sel) => (sel === "[data-section-jump-strip]" ? jumpStripEl : null),
      querySelectorAll: () => [],
      createElement: () => ({ value: "", style: {}, setAttribute() {}, focus() {}, select() {} }),
      execCommand: () => false,
      addEventListener: (type, fn) => addMapListener(docListeners, type, fn),
      removeEventListener: (type, fn) => removeMapListener(docListeners, type, fn)
    },
    fetch: defaultFetch,
    window: {
      innerWidth: initialRowWidth,
      location: { search: locationSearch },
      sidecar,
      addEventListener: (type, fn) => addMapListener(winListeners, type, fn),
      removeEventListener: (type, fn) => removeMapListener(winListeners, type, fn),
      requestAnimationFrame: (fn) => fn()
    }
  };
  sandbox.globalThis = sandbox;
  sandbox.window.document = sandbox.document;
  sandbox.window.AbortController = AbortController;
  sandbox.window.ResizeObserver = MockResizeObserver;
  sandbox.window.IntersectionObserver = MockIntersectionObserver;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1], ctx, { filename: "dashboard-window-switch.vm.js" });

  return {
    ctx,
    sandbox,
    elements,
    getEl,
    fetchCalls,
    intervals,
    timeouts,
    winListeners,
    docListeners,
    setNowMs(ms) {
      currentNowMs = ms;
    },
    advanceNowMs(delta) {
      currentNowMs += delta;
    },
    setNativeConvId(id) {
      currentNativeConvId = id;
    },
    setRowWidth(w) {
      rowWidth = w;
    },
    fireResize() {
      if (resizeCb) resizeCb();
    },
    fireIntersection(isIntersecting) {
      if (intersectionCb) {
        intersectionCb([{ isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }]);
      }
    },
    fireWorkspaceChange(uris) {
      currentWorkspaceUris = [...uris];
      if (wsChangeCb) wsChangeCb([...uris]);
    },
    fireWindowEvent(type, ev = {}) {
      for (const fn of winListeners.get(type) || []) fn(ev);
    },
    fireFastWatchTick() {
      for (const entry of intervals.values()) {
        if (entry.delayMs === 200) entry.fn();
      }
    },
    fireMainPollTick() {
      for (const entry of intervals.values()) {
        if (entry.delayMs === 3000) entry.fn();
      }
    },
    getObserverStats() {
      return { resizeDisconnected, intersectionDisconnected };
    }
  };
}

async function flushMicrotasks(rounds = 32) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

test("v1.12.1-1: Fast /_sidecar/get-conversation-metadata uses async HTTP fast-path, LRU cache, in-flight dedup & non-blocking CLI fallback", async () => {
  let nowMs = 1_000_000;
  let apiCalls = 0;
  let cliCalls = 0;
  let releasePendingApi = null;

  const handler = createFastConversationMetadataHandler({
    nowFn: () => nowMs,
    maxEntries: 2,
    ttlMs: 10_000,
    notFoundTtlMs: 2_000,
    getConversationFn: async (convId) => {
      apiCalls += 1;
      if (convId === "conv-slow") {
        await new Promise((resolve) => {
          releasePendingApi = resolve;
        });
        return { ok: true, found: true, projectId: "proj-slow", title: "Slow Chat", archived: false };
      }
      if (convId === "conv-missing") {
        return { ok: true, found: false };
      }
      if (convId === "conv-unsupported") {
        return { ok: false, unsupported: true };
      }
      return {
        ok: true,
        found: true,
        projectId: `proj-${convId}`,
        parentConversationId: "",
        rootConversationId: "",
        title: `Title ${convId}`,
        archived: false,
        runState: "RUN_STATE_IDLE"
      };
    },
    execFn: async (args) => {
      cliCalls += 1;
      return {
        response: {
          conversationMetadata: {
            metadata: { projectId: `cli-proj-${args[1]}` }
          }
        }
      };
    }
  });

  // Input validation rejects unsafe/missing IDs
  const badRes = await handler({ conversationId: "../escape" });
  assert.equal(badRes.error, "invalid_conversation_id");
  const unboundRes = await handler({ conversationId: "__unbound__" });
  assert.equal(unboundRes.error, "invalid_conversation_id");
  const badBody = await handler(["not-an-object"]);
  assert.ok(badBody.error);
  assert.equal(apiCalls, 0);

  // Fast-path HTTP hit returns exact preload.js envelope & caches on 2nd call
  const r1 = await handler({ conversationId: "conv-1" });
  assert.equal(r1.response.conversationMetadata.metadata.projectId, "proj-conv-1");
  assert.equal(apiCalls, 1);
  assert.equal(cliCalls, 0);

  const r1Cached = await handler({ conversationId: "conv-1" });
  assert.equal(r1Cached.response.conversationMetadata.metadata.projectId, "proj-conv-1");
  assert.equal(apiCalls, 1, "Second call within TTL must hit LRU cache without re-querying API");

  // Concurrent in-flight coalescing
  const pSlowA = handler({ conversationId: "conv-slow" });
  const pSlowB = handler({ conversationId: "conv-slow" });
  assert.equal(apiCalls, 2, "Concurrent calls for same conversationId must coalesce into 1 backend request");
  releasePendingApi();
  const [slowA, slowB] = await Promise.all([pSlowA, pSlowB]);
  assert.equal(slowA.response.conversationMetadata.metadata.projectId, "proj-slow");
  assert.equal(slowB.response.conversationMetadata.metadata.projectId, "proj-slow");

  // LRU eviction (maxEntries = 2): touch conv-1 so conv-slow is evicted when conv-missing arrives
  await handler({ conversationId: "conv-1" });
  assert.equal(apiCalls, 2);
  const miss = await handler({ conversationId: "conv-missing" });
  assert.deepEqual(miss.response.conversationMetadata.metadata, {});
  assert.equal(apiCalls, 3);
  assert.equal(cliCalls, 0, "Authoritative found=false must not spawn CLI fallback");
  assert.equal(handler.getCacheSize(), 2);

  // conv-1 must still be cached, while conv-slow was evicted
  await handler({ conversationId: "conv-1" });
  assert.equal(apiCalls, 3);

  // TTL expiry refreshes cache
  nowMs += 11_000;
  await handler({ conversationId: "conv-1" });
  assert.equal(apiCalls, 4, "Expired cache entry must re-fetch");

  // Unsupported HTTP API falls back cleanly to async execFn (never execFileSync) & caches result
  const fallbackRes = await handler({ conversationId: "conv-unsupported" });
  assert.equal(fallbackRes.response.conversationMetadata.metadata.projectId, "cli-proj-conv-unsupported");
  assert.equal(cliCalls, 1);
  await handler({ conversationId: "conv-unsupported" });
  assert.equal(cliCalls, 1, "Fallback CLI metadata must also be cached");

  // installFastSidecarMetadataRoute replaces existing POST /_sidecar/get-conversation-metadata route
  const registered = new Map();
  const mockApp = {
    api(route, fn, method) {
      registered.set(`${method}:${route}`, fn);
    }
  };
  mockApp.api("/_sidecar/get-conversation-metadata", () => {
    throw new Error("blocking execFileSync handler should be replaced");
  }, "POST");
  installFastSidecarMetadataRoute(mockApp, {
    getConversationFn: async () => ({ ok: true, found: true, projectId: "proj-installed" })
  });
  const installedHandler = registered.get("POST:/_sidecar/get-conversation-metadata");
  const installedOut = await installedHandler({ conversationId: "conv-installed" });
  assert.equal(installedOut.response.conversationMetadata.metadata.projectId, "proj-installed");
});

test("v1.12.1-2: parsedDiagCache performs true O(1) LRU eviction instead of full-cache clear", () => {
  resetParsedDiagCache();
  assert.ok(PARSED_DIAG_CACHE_MAX_ENTRIES >= 32);

  const cap = 3;
  setParsedDiagCacheEntry("k1", { mtimeMs: 1, size: 10, diag: { id: 1 } }, cap);
  setParsedDiagCacheEntry("k2", { mtimeMs: 2, size: 20, diag: { id: 2 } }, cap);
  setParsedDiagCacheEntry("k3", { mtimeMs: 3, size: 30, diag: { id: 3 } }, cap);
  assert.equal(getParsedDiagCacheSize(), 3);

  // Promote k1 to MRU; inserting k4 must evict ONLY k2 (not clear k1 and k3)
  assert.equal(getParsedDiagCacheEntry("k1")?.diag?.id, 1);
  setParsedDiagCacheEntry("k4", { mtimeMs: 4, size: 40, diag: { id: 4 } }, cap);
  assert.equal(getParsedDiagCacheSize(), 3);
  assert.equal(getParsedDiagCacheEntry("k2"), undefined, "LRU key k2 must be evicted");
  assert.equal(getParsedDiagCacheEntry("k1")?.diag?.id, 1, "Recently used k1 must remain cached");
  assert.equal(getParsedDiagCacheEntry("k3")?.diag?.id, 3, "k3 must remain cached");
  assert.equal(getParsedDiagCacheEntry("k4")?.diag?.id, 4, "Newly inserted k4 must be cached");

  resetParsedDiagCache();
});

test("v1.12.1-3: Fast 200ms host-switch watcher, container reveal observers & lifecycle teardown work without 3s blind wait", async () => {
  const vmEnv = createLatencyDashboardVm({ nativeConvId: "conv-a" });
  await flushMicrotasks();

  // Baseline initial fetch completed for conv-a
  const initialStats = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats");
  assert.equal(initialStats.length, 1);
  assert.equal(initialStats[0].body.conversationId, "conv-a");

  // 1. Watcher tick with unchanged conversationId triggers ZERO network calls
  const countBeforeIdleTick = vmEnv.fetchCalls.length;
  vmEnv.fireFastWatchTick();
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.length, countBeforeIdleTick, "200ms watcher must do zero fetches when conversationId is unchanged");

  // 2. Host switches conversationId -> 200ms watcher immediately refreshes conv-b (no 3s poll needed)
  vmEnv.setNativeConvId("conv-b");
  vmEnv.fireFastWatchTick();
  await flushMicrotasks();
  const statsAfterSwitch = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats");
  assert.equal(statsAfterSwitch.length, 2);
  assert.equal(statsAfterSwitch[1].body.conversationId, "conv-b");

  // 3. ResizeObserver 0 -> >0 reveal triggers immediate wakeup refresh; normal 500 -> 499 drag does NOT
  const countBeforeCollapse = vmEnv.fetchCalls.length;
  vmEnv.setRowWidth(0);
  vmEnv.fireResize();
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.length, countBeforeCollapse, "Collapsing to 0 width must not fetch");

  vmEnv.setRowWidth(500);
  vmEnv.fireResize();
  await flushMicrotasks();
  assert.ok(vmEnv.fetchCalls.length > countBeforeCollapse, "Revealing from 0 -> 500 width must trigger immediate wakeup refresh");

  const countAfterReveal = vmEnv.fetchCalls.length;
  vmEnv.setRowWidth(499);
  vmEnv.fireResize();
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.length, countAfterReveal, "Normal 500 -> 499 resize must NOT trigger wakeup refresh");

  // 4. IntersectionObserver hidden -> visible transition triggers immediate wakeup refresh
  vmEnv.fireIntersection(false);
  await flushMicrotasks();
  const countBeforeIoReveal = vmEnv.fetchCalls.length;
  vmEnv.fireIntersection(true);
  await flushMicrotasks();
  assert.ok(vmEnv.fetchCalls.length > countBeforeIoReveal, "IntersectionObserver hidden->visible must trigger wakeup refresh");

  // 5. Host postMessage conversation-change triggers immediate switch & refresh
  vmEnv.fireWindowEvent("message", { data: { type: "conversation-change", payload: { conversationId: "conv-msg" } } });
  await flushMicrotasks();
  const lastStats = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats").at(-1);
  assert.equal(lastStats.body.conversationId, "conv-msg");

  // 6. pagehide tears down both pollTimer and hostSwitchWatchTimer + disconnects observers & removes listeners
  assert.ok(vmEnv.intervals.size >= 2);
  vmEnv.fireWindowEvent("pagehide");
  assert.equal(vmEnv.intervals.size, 0, "pagehide must clear both 3000ms pollTimer and 200ms hostSwitchWatchTimer");
  assert.ok(vmEnv.getObserverStats().intersectionDisconnected >= 1);
  assert.equal(vmEnv.winListeners.get("popstate")?.size || 0, 0);
  assert.equal(vmEnv.winListeners.get("message")?.size || 0, 0);

  // pageshow restores cleanly without duplicate listeners
  vmEnv.fireWindowEvent("pageshow", { persisted: true });
  assert.equal(vmEnv.intervals.size, 2);
  assert.equal(vmEnv.winListeners.get("popstate")?.size, 1);
  assert.equal(vmEnv.winListeners.get("message")?.size, 1);
});

test("v1.12.1-4: Switching windows mid-flight aborts old request, preempts immediately & isStale() schedules follow-up refresh", async () => {
  const abortedSignals = [];
  const pendingByConv = new Map();

  const vmEnv = createLatencyDashboardVm({
    nativeConvId: "conv-a",
    fetchImpl: async (url, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      const cid = body.conversationId || "";
      if (opts.signal) {
        opts.signal.addEventListener("abort", () => abortedSignals.push({ url, cid }));
      }
      if (cid === "conv-a" && url === "/api/stats") {
        // Hold conv-a's second poll in flight until manually released
        const count = (pendingByConv.get("conv-a-count") || 0) + 1;
        pendingByConv.set("conv-a-count", count);
        if (count >= 2) {
          return new Promise((resolve) => {
            pendingByConv.set("conv-a-resolve", () =>
              resolve({ ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 999999, totalReturnedBytes: 0 }; } })
            );
          });
        }
      }
      if (url === "/api/stats") {
        const bytes = cid === "conv-b" ? 4096 : 1024;
        return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: bytes, totalReturnedBytes: 0 }; } };
      }
      if (url === "/api/doctor") {
        return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 4096, walSizeBytes: 0 }; } };
      }
      if (url === "/api/cache-diag") {
        return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
      }
      if (url === "/api/watchdog") {
        return { ok: true, status: 200, async json() { return { ok: true, enabled: true, current: null, sessions: [], alertingSessions: [] }; } };
      }
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();

  // Start an auto-poll for conv-a that hangs in flight
  vm.runInContext("refreshData(false);", vmEnv.ctx);
  await flushMicrotasks(2);
  assert.equal(typeof pendingByConv.get("conv-a-resolve"), "function", "conv-a auto-poll must be in flight");

  // Switch to conv-b while conv-a is STILL hung -> must abort conv-a AND fetch conv-b immediately!
  vmEnv.setNativeConvId("conv-b");
  vmEnv.fireFastWatchTick();
  await flushMicrotasks();

  assert.ok(abortedSignals.some((e) => e.cid === "conv-a" && e.url === "/api/stats"), "Stale conv-a in-flight fetch must be aborted on switch");
  assert.equal(vmEnv.getEl("total-raw").innerText, "4.0 KB", "conv-b data must render immediately without waiting for conv-a");

  // Resolving the aborted late conv-a response must NOT overwrite conv-b or show disconnected error
  pendingByConv.get("conv-a-resolve")();
  await flushMicrotasks();
  assert.equal(vmEnv.getEl("total-raw").innerText, "4.0 KB");
  assert.equal(vm.runInContext("cachedDisconnectedErr", vmEnv.ctx), null);

  // Now verify isStale() auto-followup when nativeId flips AFTER fetch starts without watcher firing first
  let resolveMidSwitch = null;
  vmEnv.sandbox.window.sidecar.fetch = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {};
    vmEnv.fetchCalls.push({ url, opts, body });
    if (body.conversationId === "conv-b" && url === "/api/stats") {
      return new Promise((resolve) => {
        resolveMidSwitch = () =>
          resolve({ ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 2048, totalReturnedBytes: 0 }; } });
      });
    }
    if (url === "/api/stats") {
      return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 8192, totalReturnedBytes: 0 }; } };
    }
    return { ok: true, status: 200, async json() { return { ok: true, enabled: true, sessions: [], alertingSessions: [], recentSources: [], recentEvents: [] }; } };
  };

  vm.runInContext("refreshData(false);", vmEnv.ctx);
  await flushMicrotasks(10);
  // Flip nativeId to conv-c right before conv-b response resolves (watcher did NOT run!)
  vmEnv.setNativeConvId("conv-c");
  resolveMidSwitch();
  await flushMicrotasks(32);

  assert.equal(vmEnv.getEl("total-raw").innerText, "8.0 KB", "isStale() must automatically trigger follow-up refresh for conv-c");
});

test("v1.12.1-5: Cross-workspace onWorkspaceChange refreshes immediately even when stale watchdog has no match and preserves pendingWorkspaceReconcile", async () => {
  let wdResponse = {
    ok: true,
    enabled: true,
    current: { conversationId: "conv-work", cwd: "e:\\work", workspaceLabel: "work", phase: "IDLE", severity: "idle" },
    sessions: [
      { conversationId: "conv-work", cwd: "e:\\work", workspaceLabel: "work", phase: "IDLE", severity: "idle", lastActivityTs: 1000 }
    ],
    alertingSessions: []
  };

  const vmEnv = createLatencyDashboardVm({
    nativeConvId: "conv-work",
    workspaceUris: ["file:///e%3A/work"],
    fetchImpl: async (url) => {
      if (url === "/api/watchdog") {
        return { ok: true, status: 200, async json() { return wdResponse; } };
      }
      if (url === "/api/stats") {
        return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 1024, totalReturnedBytes: 0 }; } };
      }
      if (url === "/api/doctor") {
        return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 4096, walSizeBytes: 0 }; } };
      }
      if (url === "/api/cache-diag") {
        return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
      }
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();

  // First switch e:\work -> e:\projB (0 sessions in projB yet -> workspaceMismatchNativeId becomes "conv-work")
  vmEnv.fireWorkspaceChange(["file:///e%3A/projB"]);
  await flushMicrotasks();
  assert.equal(vm.runInContext("getActiveConversationId()", vmEnv.ctx), "");

  // Now switch e:\projB -> e:\projC where server has a brand-new session not yet in stale cachedWatchdog!
  // Previously: workspaceMismatchNativeId was ALREADY "conv-work" and selectedConvOverride was ALREADY "",
  // so reconcile returned false and triggered ZERO refreshData() for 3 full seconds!
  wdResponse = {
    ok: true,
    enabled: true,
    current: { conversationId: "conv-projC", cwd: "e:\\projC", workspaceLabel: "projC", phase: "TOOL_RUNNING", severity: "ok" },
    sessions: [
      { conversationId: "conv-work", cwd: "e:\\work", workspaceLabel: "work", phase: "IDLE", severity: "idle", lastActivityTs: 1000 },
      { conversationId: "conv-projC", cwd: "e:\\projC", workspaceLabel: "projC", phase: "TOOL_RUNNING", severity: "ok", lastActivityTs: 5000 }
    ],
    alertingSessions: []
  };

  const wdCountBefore = vmEnv.fetchCalls.filter((c) => c.url === "/api/watchdog").length;
  vmEnv.fireWorkspaceChange(["file:///e%3A/projC"]);
  await flushMicrotasks(12);

  const wdCountAfter = vmEnv.fetchCalls.filter((c) => c.url === "/api/watchdog").length;
  assert.ok(wdCountAfter > wdCountBefore, "onWorkspaceChange must immediately fetch fresh watchdog even when stale reconcile returns false");
  assert.equal(
    vm.runInContext("getActiveConversationId()", vmEnv.ctx),
    "conv-projC",
    "Fresh watchdog response must immediately bind unique session in the new workspace"
  );
  assert.equal(vm.runInContext("pendingWorkspaceReconcile", vmEnv.ctx), false, "Fresh watchdog reconcile must clear pendingWorkspaceReconcile");
});

test("v1.12.1-6: Progressive per-card rendering paints fast stats immediately, handles wd-before-kv ordering & throttles /api/doctor on auto-polls", async () => {
  let releaseKv = null;
  let kvSlowMode = false;
  let wdDisabledMode = false;

  const vmEnv = createLatencyDashboardVm({
    nativeConvId: "conv-a",
    fetchImpl: async (url) => {
      if (url === "/api/stats") {
        return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 10240, totalReturnedBytes: 2048 }; } };
      }
      if (url === "/api/doctor") {
        return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 8192, walSizeBytes: 0 }; } };
      }
      if (url === "/api/cache-diag") {
        if (kvSlowMode) {
          return new Promise((resolve) => {
            releaseKv = () =>
              resolve({
                ok: true,
                status: 200,
                async json() {
                  return { ok: true, transcriptFound: true, conversationActive: true, currentContextTokens: 12000 };
                }
              });
          });
        }
        return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
      }
      if (url === "/api/watchdog") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, enabled: !wdDisabledMode, current: null, sessions: [], alertingSessions: [] };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();

  // Initial manual refresh fetched /api/doctor once
  assert.equal(vmEnv.fetchCalls.filter((c) => c.url === "/api/doctor").length, 1);

  // Auto-poll within 15s skips /api/doctor
  vmEnv.advanceNowMs(3000);
  vmEnv.fireMainPollTick();
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.filter((c) => c.url === "/api/doctor").length, 1, "Auto-poll within 15s must skip /api/doctor");

  // Manual refresh STILL fetches /api/doctor immediately
  vm.runInContext("refreshData(true);", vmEnv.ctx);
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.filter((c) => c.url === "/api/doctor").length, 2, "Manual refresh must still fetch /api/doctor");

  // Auto-poll after >= 15s fetches /api/doctor again
  vmEnv.advanceNowMs(16_000);
  vmEnv.fireMainPollTick();
  await flushMicrotasks();
  assert.equal(vmEnv.fetchCalls.filter((c) => c.url === "/api/doctor").length, 3, "Auto-poll after >=15s must refresh /api/doctor");

  // Progressive rendering: hold /api/cache-diag pending while /api/stats and /api/watchdog (enabled: false) resolve fast
  kvSlowMode = true;
  wdDisabledMode = true;
  vmEnv.getEl("total-raw").innerText = "STALE";
  const refreshP = vm.runInContext("refreshData(false, { forceRestart: true });", vmEnv.ctx);
  await flushMicrotasks(16);

  // /api/stats MUST already be painted BEFORE /api/cache-diag resolves!
  assert.equal(vmEnv.getEl("total-raw").innerText, "10.0 KB", "Fast /api/stats must paint without waiting for slow /api/cache-diag");
  assert.equal(typeof releaseKv, "function", "/api/cache-diag must still be pending");

  // Now resolve /api/cache-diag AFTER /api/watchdog (enabled: false) already ran -> conversationActive must be cleared!
  releaseKv();
  await refreshP;
  await flushMicrotasks();
  assert.equal(
    vm.runInContext("cachedKv.conversationActive", vmEnv.ctx),
    false,
    "Order-independent alignment: when watchdog(enabled:false) arrives before cache-diag, conversationActive must still be false"
  );
});

test("v1.12.1-7: Red-team edge cases — wakeup burst dedup, manual-load abort preemption, stats-failure card guard, bridge message security/URL precedence & metadata projectId/400", async () => {
  // 1. Metadata handler projectId env fallback + ResponseCtor HTTP 400
  class FakeResponse {
    constructor(body, opts = {}) {
      this.body = body;
      this.status = opts.status || 200;
      this.contentType = opts.contentType || "application/json";
    }
  }
  const metaHandler = createFastConversationMetadataHandler({
    env: { ANTIGRAVITY_PROJECT_ID: "proj-from-env" },
    ResponseCtor: FakeResponse,
    getConversationFn: async () => ({ ok: true, found: true, projectId: "" })
  });
  const badResp = await metaHandler({ conversationId: "../bad" });
  assert.equal(badResp instanceof FakeResponse, true);
  assert.equal(badResp.status, 400);
  const okResp = await metaHandler({ conversationId: "conv-env-fb" });
  assert.equal(okResp.response.conversationMetadata.metadata.projectId, "proj-from-env");

  // 2. Wakeup burst dedup: visibilitychange + focus + IntersectionObserver within 10ms must NOT cause back-to-back double-refresh
  let releaseWakeupStats = null;
  let holdWakeupStats = false;
  const vmWake = createLatencyDashboardVm({
    nativeConvId: "conv-wake",
    fetchImpl: async (url) => {
      if (url === "/api/stats" && holdWakeupStats) {
        holdWakeupStats = false;
        return new Promise((resolve) => {
          releaseWakeupStats = () =>
            resolve({ ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 2048, totalReturnedBytes: 0 }; } });
        });
      }
      if (url === "/api/stats") return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 2048, totalReturnedBytes: 0 }; } };
      if (url === "/api/doctor") return { ok: true, status: 200, async json() { return { status: "HEALTHY", dbSizeBytes: 4096, walSizeBytes: 0 }; } };
      if (url === "/api/cache-diag") return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: false }; } };
      if (url === "/api/watchdog") return { ok: true, status: 200, async json() { return { ok: true, enabled: true, current: null, sessions: [], alertingSessions: [] }; } };
      return { ok: true, status: 200, async json() { return { recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();
  const statsBeforeWake = vmWake.fetchCalls.filter((c) => c.url === "/api/stats").length;
  holdWakeupStats = true;
  // Simulate visibilitychange -> focus -> IntersectionObserver firing 5ms apart
  vm.runInContext("triggerWakeupRefresh();", vmWake.ctx);
  vmWake.advanceNowMs(5);
  vm.runInContext("triggerWakeupRefresh();", vmWake.ctx);
  vmWake.advanceNowMs(5);
  vm.runInContext("triggerWakeupRefresh();", vmWake.ctx);
  await flushMicrotasks(10);
  assert.equal(typeof releaseWakeupStats, "function");
  releaseWakeupStats();
  await flushMicrotasks(32);
  assert.equal(
    vmWake.fetchCalls.filter((c) => c.url === "/api/stats").length,
    statsBeforeWake + 1,
    "Coalesced wakeup events within 250ms must not trigger a back-to-back duplicate refresh"
  );

  // 3. Initial manual refreshData(true) is aborted immediately when user switches window mid-load
  let manualAborted = false;
  let releaseManualStats = null;
  let firstCall = true;
  const vmInit = createLatencyDashboardVm({
    nativeConvId: "conv-init-a",
    fetchImpl: async (url, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      if (url === "/api/stats" && body.conversationId === "conv-init-a" && firstCall) {
        firstCall = false;
        opts.signal?.addEventListener("abort", () => {
          manualAborted = true;
        });
        return new Promise((resolve) => {
          releaseManualStats = () =>
            resolve({ ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 9999, totalReturnedBytes: 0 }; } });
        });
      }
      if (url === "/api/stats") return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 5120, totalReturnedBytes: 0 }; } };
      return { ok: true, status: 200, async json() { return { ok: true, enabled: true, sessions: [], alertingSessions: [], recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks(10);
  vmInit.setNativeConvId("conv-init-b");
  vmInit.fireFastWatchTick();
  await flushMicrotasks(32);
  assert.equal(manualAborted, true, "Switching window during initial manual load must abort initial load's AbortController");
  assert.equal(vmInit.getEl("total-raw").innerText, "5.0 KB");
  releaseManualStats?.();
  await flushMicrotasks();
  assert.equal(vmInit.getEl("total-raw").innerText, "5.0 KB");

  // 4. Stats HTTP 500 blocks trailing /api/cache-diag from painting over error state
  let releaseTrailingKv = null;
  let failStatsNow = false;
  const vmErr = createLatencyDashboardVm({
    nativeConvId: "conv-err",
    fetchImpl: async (url) => {
      if (url === "/api/stats" && failStatsNow) {
        return { ok: false, status: 500, async json() { return { error: "boom" }; } };
      }
      if (url === "/api/cache-diag" && failStatsNow) {
        return new Promise((resolve) => {
          releaseTrailingKv = () =>
            resolve({ ok: true, status: 200, async json() { return { ok: true, transcriptFound: true, currentContextTokens: 77777 }; } });
        });
      }
      if (url === "/api/stats") return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 1024, totalReturnedBytes: 0 }; } };
      if (url === "/api/cache-diag") return { ok: true, status: 200, async json() { return { ok: true, transcriptFound: true, currentContextTokens: 11111 }; } };
      return { ok: true, status: 200, async json() { return { ok: true, enabled: true, sessions: [], alertingSessions: [], recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();
  assert.equal(vm.runInContext("cachedKv.currentContextTokens", vmErr.ctx), 11111);
  failStatsNow = true;
  const errRefreshP = vm.runInContext("refreshData(false, { forceRestart: true });", vmErr.ctx);
  await flushMicrotasks(16);
  assert.ok(String(vm.runInContext("cachedDisconnectedErr", vmErr.ctx) || "").includes("500"));
  releaseTrailingKv?.();
  await errRefreshP;
  await flushMicrotasks();
  assert.equal(
    vm.runInContext("cachedKv.currentContextTokens", vmErr.ctx),
    11111,
    "Trailing /api/cache-diag response must NOT paint after /api/stats failed"
  );

  // 5. Bridge postMessage rejects untrusted source & invalid IDs, overrides initial URL ?conversationId=, and yields if URL later changes
  const fakeParent = { isHostParent: true };
  const otherFrame = { isHostParent: false };
  const vmBridge = createLatencyDashboardVm({
    nativeConvId: "conv-prop",
    locationSearch: "?conversationId=conv-url-1"
  });
  vmBridge.sandbox.window.parent = fakeParent;
  await flushMicrotasks();
  assert.equal(vm.runInContext("getNativeHostConversationId()", vmBridge.ctx), "conv-url-1");

  // Untrusted source rejected
  vmBridge.fireWindowEvent("message", {
    source: otherFrame,
    data: { type: "conversation-change", payload: { conversationId: "conv-spoof" } }
  });
  assert.equal(vm.runInContext("getNativeHostConversationId()", vmBridge.ctx), "conv-url-1");

  // Reserved / unsafe ID rejected even from parent
  vmBridge.fireWindowEvent("message", {
    source: fakeParent,
    data: { type: "conversation-change", payload: { conversationId: "../escape" } }
  });
  assert.equal(vm.runInContext("getNativeHostConversationId()", vmBridge.ctx), "conv-url-1");

  // Valid parent message overrides frozen initial URL query
  vmBridge.fireWindowEvent("message", {
    source: fakeParent,
    data: { type: "conversation-change", payload: { conversationId: "conv-pushed-2" } }
  });
  await flushMicrotasks();
  assert.equal(vm.runInContext("getNativeHostConversationId()", vmBridge.ctx), "conv-pushed-2");
  assert.equal(vmBridge.fetchCalls.filter((c) => c.url === "/api/stats").at(-1).body.conversationId, "conv-pushed-2");

  // Subsequent actual URL search change clears bridgedHostConvId and takes precedence
  vmBridge.sandbox.window.location.search = "?conversationId=conv-url-3";
  assert.equal(vm.runInContext("getNativeHostConversationId()", vmBridge.ctx), "conv-url-3");
});
