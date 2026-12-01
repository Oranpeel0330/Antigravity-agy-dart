import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  DEFAULT_POPOUT_HEIGHT,
  DEFAULT_POPOUT_WIDTH,
  POPOUT_WINDOW_TITLE,
  buildPopoutLaunchSpec,
  focusExistingPopoutWindow,
  isSafeLoopbackPopoutUrl,
  openPopoutCompanionWindow,
  setPopoutWindowAlwaysOnTop
} from "../sidecars/dashboard/popout-window.mjs";
import {
  POPOUT_ROUTE,
  closeRuntimeStore,
  createStandaloneServer,
  getLastSidecarHostFocus,
  handlePopoutMutation,
  registerSidecarRoutes,
  resetParsedDiagCache
} from "../sidecars/dashboard/server.mjs";
import { isCliTranscriptPath, recordHookLeaseTransition, WATCHDOG_PHASES } from "../context/lib/watchdog-lease-core.js";
import { WatchdogMonitor } from "../context/lib/watchdog.js";
import {
  createAnnotationViewObserver,
  parseAnnotationViewMetadata,
  parseSummaryTimestampMs
} from "../context/lib/watchdog-summaries.js";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function createPopoutDashboardVm({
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
      if (parsedBody.action === "status") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, alwaysOnTop: false, alwaysOnTopSupported: true, windowTitle: POPOUT_WINDOW_TITLE };
          }
        };
      }
      if (parsedBody.action === "setAlwaysOnTop") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              pinned: Boolean(parsedBody.enabled),
              alwaysOnTop: Boolean(parsedBody.enabled),
              alwaysOnTopSupported: true
            };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, launched: true, focusedExisting: false, alwaysOnTop: false, alwaysOnTopSupported: true };
        }
      };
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

  const docElAttrs = {};
  const copiedTexts = [];
  const doc = {
    title: "",
    documentElement: {
      lang: "en",
      dataset: {},
      attributes: docElAttrs,
      setAttribute(k, v) {
        docElAttrs[k] = String(v);
      },
      getAttribute(k) {
        return docElAttrs[k] ?? null;
      },
      removeAttribute(k) {
        delete docElAttrs[k];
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
      clipboard: {
        async writeText(txt) {
          copiedTexts.push(String(txt));
        }
      }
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
  vm.runInContext(scriptMatch[1], ctx, { filename: "dashboard-popout-test.js" });

  return {
    ctx,
    doc,
    docElAttrs,
    copiedTexts,
    getEl,
    intervals,
    timeouts,
    fetchCalls,
    evalExpr: (expr) => vm.runInContext(expr, ctx)
  };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function listenEphemeral(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object" && addr.port > 0);
  return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
}

test("v1.13.0-1: isSafeLoopbackPopoutUrl & buildPopoutLaunchSpec enforce loopback-only URLs and Chromium --app args", () => {
  assert.equal(isSafeLoopbackPopoutUrl("http://127.0.0.1:43210/?popout=1"), true);
  assert.equal(isSafeLoopbackPopoutUrl("http://localhost:8080/"), true);
  assert.equal(isSafeLoopbackPopoutUrl("http://[::1]:9000/?popout=1"), true);

  assert.equal(isSafeLoopbackPopoutUrl("https://127.0.0.1:43210/?popout=1"), false);
  assert.equal(isSafeLoopbackPopoutUrl("http://example.com:8080/?popout=1"), false);
  assert.equal(isSafeLoopbackPopoutUrl("http://127.0.0.1/?popout=1"), false);
  assert.equal(isSafeLoopbackPopoutUrl("http://user:pass@127.0.0.1:8080/"), false);
  assert.equal(isSafeLoopbackPopoutUrl("http://127.0.0.1:8080/?a=1\n--evil"), false);
  assert.equal(isSafeLoopbackPopoutUrl("file:///C:/Windows/win.ini"), false);
  assert.equal(buildPopoutLaunchSpec("http://evil.example:8080/"), null);

  const edgePath = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  assert.equal(DEFAULT_POPOUT_WIDTH, 320);
  assert.equal(DEFAULT_POPOUT_HEIGHT, 182);
  const winAppSpec = buildPopoutLaunchSpec("http://127.0.0.1:51234/?popout=1", {
    platform: "win32",
    width: 200,
    height: 9999,
    env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    existsSync: (p) => p === edgePath
  });
  assert.deepEqual(winAppSpec, {
    cmd: edgePath,
    args: ["--app=http://127.0.0.1:51234/?popout=1", "--window-size=320,1200", "--new-window"],
    mode: "app",
    browser: "edge"
  });
  const winMinHeightSpec = buildPopoutLaunchSpec("http://127.0.0.1:51234/?popout=1", {
    platform: "win32",
    width: 320,
    height: 100,
    env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    existsSync: (p) => p === edgePath
  });
  assert.equal(winMinHeightSpec.args[1], "--window-size=320,150");

  const winFallback = buildPopoutLaunchSpec("http://127.0.0.1:51234/?popout=1", {
    platform: "win32",
    existsSync: () => false
  });
  assert.deepEqual(winFallback, {
    cmd: "explorer.exe",
    args: ["http://127.0.0.1:51234/?popout=1"],
    mode: "browser",
    browser: "default"
  });

  const macFallback = buildPopoutLaunchSpec("http://127.0.0.1:51234/?popout=1", {
    platform: "darwin",
    existsSync: () => false
  });
  assert.equal(macFallback.cmd, "open");

  const linuxFallback = buildPopoutLaunchSpec("http://127.0.0.1:51234/?popout=1", {
    platform: "linux",
    existsSync: () => false
  });
  assert.equal(linuxFallback.cmd, "xdg-open");
});

test("v1.13.0-2: openPopoutCompanionWindow & setPopoutWindowAlwaysOnTop suppress OS spawns under node --test and honor mocked Win32 focus/pin flows", async () => {
  const suppressed = await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
    platform: "win32",
    existsSync: () => false
  });
  assert.equal(suppressed.ok, true);
  assert.equal(suppressed.suppressedInTest, true);
  assert.equal(suppressed.launched, false);

  const spawned = [];
  const execCalls = [];
  const mockSpawn = (cmd, args, opts) => {
    spawned.push({ cmd, args, opts });
    return { on() {}, unref() {} };
  };
  const mockExecFocused = (file, args, opts, cb) => {
    execCalls.push({ file, action: opts?.env?.AGY_DART_POPOUT_WIN_ACTION, title: opts?.env?.AGY_DART_POPOUT_TITLE });
    cb(null, "FOCUSED\r\n");
  };

  const focusedRes = await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
    platform: "win32",
    focusExisting: true,
    existsSync: () => false,
    spawnFn: mockSpawn,
    execFileFn: mockExecFocused
  });
  assert.equal(focusedRes.ok, true);
  assert.equal(focusedRes.focusedExisting, true);
  assert.equal(focusedRes.launched, false);
  assert.equal(spawned.length, 0, "must not spawn duplicate window when existing companion window was focused");
  assert.equal(execCalls[0].action, "focus");
  assert.equal(execCalls[0].title, POPOUT_WINDOW_TITLE);

  const mockExecLaunchAndConfigure = (file, args, opts, cb) => {
    const action = opts?.env?.AGY_DART_POPOUT_WIN_ACTION;
    execCalls.push({
      file,
      action,
      width: opts?.env?.AGY_DART_POPOUT_WIDTH,
      height: opts?.env?.AGY_DART_POPOUT_HEIGHT,
      pin: opts?.env?.AGY_DART_POPOUT_PIN
    });
    if (action === "focus") {
      cb(null, "NOT_FOUND\r\n");
      return;
    }
    if (action === "configure") {
      cb(null, "CONFIG_OK_PINNED\r\n");
      return;
    }
    cb(null, "NOOP\r\n");
  };
  const launchedRes = await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
    platform: "win32",
    focusExisting: true,
    existsSync: () => false,
    spawnFn: mockSpawn,
    execFileFn: mockExecLaunchAndConfigure
  });
  assert.equal(launchedRes.ok, true);
  assert.equal(launchedRes.launched, true);
  assert.equal(launchedRes.focusedExisting, false);
  assert.equal(launchedRes.configured, true);
  assert.equal(launchedRes.alwaysOnTop, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].opts.shell, false);
  assert.equal(spawned[0].opts.windowsHide, true);
  assert.equal(spawned[0].opts.detached, true);
  const cfgCall = execCalls.find((c) => c.action === "configure");
  assert.ok(cfgCall, "must run Win32 configure after launch to apply compact bounds and auto-pin");
  assert.equal(cfgCall.width, String(DEFAULT_POPOUT_WIDTH));
  assert.equal(cfgCall.height, String(DEFAULT_POPOUT_HEIGHT));
  assert.equal(cfgCall.pin, "1");

  const pinOk = await setPopoutWindowAlwaysOnTop(true, {
    platform: "win32",
    execFileFn: (_f, _a, opts, cb) => {
      assert.equal(opts.env.AGY_DART_POPOUT_WIN_ACTION, "pin");
      cb(null, "PIN_OK\n");
    }
  });
  assert.equal(pinOk.ok, true);
  assert.equal(pinOk.pinned, true);
  assert.equal(pinOk.found, true);

  const pinMissing = await setPopoutWindowAlwaysOnTop(false, {
    platform: "win32",
    execFileFn: (_f, _a, opts, cb) => {
      assert.equal(opts.env.AGY_DART_POPOUT_WIN_ACTION, "unpin");
      cb(null, "NOT_FOUND\n");
    }
  });
  assert.equal(pinMissing.ok, false);
  assert.equal(pinMissing.error, "popout_window_not_found");

  const pinUnsupported = await setPopoutWindowAlwaysOnTop(true, { platform: "darwin" });
  assert.equal(pinUnsupported.ok, false);
  assert.equal(pinUnsupported.supported, false);
  assert.equal(pinUnsupported.error, "always_on_top_unsupported_platform");

  const focusUnsupported = await focusExistingPopoutWindow({ platform: "linux" });
  assert.equal(focusUnsupported.supported, false);
  assert.equal(focusUnsupported.focused, false);
});

test("v1.13.0-3: standalone /api/popout enforces POST+CSRF+schema validation and persists alwaysOnTop state", async () => {
  closeRuntimeStore();
  const opened = [];
  const pinned = [];
  const server = createStandaloneServer({
    safetyRemotePollMs: 0,
    popoutOptions: {
      platform: "win32",
      openWindowFn: async (url, opts) => {
        opened.push({ url, opts });
        return {
          ok: true,
          launched: true,
          focusedExisting: false,
          alwaysOnTop: Boolean(opts.alwaysOnTop),
          configured: true,
          url,
          mode: "app",
          browser: "edge"
        };
      },
      setAlwaysOnTopFn: async (enabled, opts) => {
        pinned.push({ enabled, opts });
        return { ok: true, supported: true, pinned: Boolean(enabled), found: true };
      }
    }
  });

  try {
    const { baseUrl } = await listenEphemeral(server);
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    const tokenMatch = html.match(/<meta name="agy-dart-token" content="([^"]+)"/);
    assert.ok(tokenMatch, "rendered HTML must include CSRF token meta");
    const csrfToken = tokenMatch[1];

    const getRes = await fetch(`${baseUrl}${POPOUT_ROUTE}`);
    assert.equal(getRes.status, 405, "GET /api/popout must be rejected with 405");

    const noTokenRes = await fetch(`${baseUrl}${POPOUT_ROUTE}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(noTokenRes.status, 403, "POST /api/popout without CSRF token must return 403");

    const postPopout = (body) =>
      fetch(`${baseUrl}${POPOUT_ROUTE}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Agy-Dart-Token": csrfToken
        },
        body: JSON.stringify(body)
      });

    const badFieldRes = await postPopout({ action: "status", unexpected: 1 });
    assert.equal(badFieldRes.status, 400);

    const badActionRes = await postPopout({ action: "reboot" });
    assert.equal(badActionRes.status, 400);

    const badEnabledRes = await postPopout({ action: "setAlwaysOnTop", enabled: "yes" });
    assert.equal(badEnabledRes.status, 400);

    const badPinRes = await postPopout({ action: "open", alwaysOnTop: "yes" });
    assert.equal(badPinRes.status, 400);

    const openRes = await postPopout({ action: "open" });
    assert.equal(openRes.status, 200);
    const openJson = await openRes.json();
    assert.equal(openJson.ok, true);
    assert.equal(openJson.launched, true);
    assert.equal(openJson.alwaysOnTop, true);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].url, `${baseUrl}/?popout=1`);
    assert.equal(opened[0].opts.width, DEFAULT_POPOUT_WIDTH);
    assert.equal(opened[0].opts.height, DEFAULT_POPOUT_HEIGHT);
    assert.equal(opened[0].opts.alwaysOnTop, true);

    const unpinRes = await postPopout({ action: "setAlwaysOnTop", enabled: false });
    assert.equal(unpinRes.status, 200);
    const unpinJson = await unpinRes.json();
    assert.equal(unpinJson.ok, true);
    assert.equal(unpinJson.alwaysOnTop, false);

    const pinRes = await postPopout({ action: "setAlwaysOnTop", enabled: true });
    assert.equal(pinRes.status, 200);
    const pinJson = await pinRes.json();
    assert.equal(pinJson.ok, true);
    assert.equal(pinJson.alwaysOnTop, true);
    assert.equal(pinned.length, 2);

    const statusRes = await postPopout({ action: "status" });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.alwaysOnTop, true);
    assert.equal(statusJson.alwaysOnTopSupported, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeRuntimeStore();
  }
});

test("v1.13.0-4: SidecarApp /api/popout lazily starts ONE shared loopback companion server, reuses it, and closes it on closeRuntimeStore", async () => {
  closeRuntimeStore();
  const routes = new Map();
  const mockApp = {
    api(route, handler, method) {
      routes.set(`${method}:${route}`, handler);
    }
  };
  const launches = [];
  registerSidecarRoutes(mockApp, {
    popoutOptions: {
      platform: "win32",
      openWindowFn: async (url, opts) => {
        launches.push({ url, focusExisting: opts.focusExisting });
        return {
          ok: true,
          launched: !opts.focusExisting,
          focusedExisting: Boolean(opts.focusExisting),
          url,
          mode: "app",
          browser: "edge"
        };
      },
      setAlwaysOnTopFn: async (enabled) => ({ ok: true, supported: true, pinned: Boolean(enabled), found: true })
    }
  });

  const handler = routes.get(`POST:${POPOUT_ROUTE}`);
  assert.equal(typeof handler, "function", "registerSidecarRoutes must register POST /api/popout");

  try {
    const first = await handler({ action: "open" });
    assert.equal(first.ok, true);
    assert.equal(launches.length, 1);
    assert.match(launches[0].url, /^http:\/\/127\.0\.0\.1:\d+\/\?popout=1$/);
    assert.equal(
      launches[0].focusExisting,
      false,
      "first open on a freshly bound companion server port must launch fresh window instead of focusing stale port"
    );

    // Verify the lazily-started companion HTTP server actually serves the popout UI with SSR Companion title & data-popout="1"
    const pageRes = await fetch(launches[0].url);
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes('<html lang="en" data-popout="1">'), "SSR HTML for ?popout=1 must set data-popout=\"1\" to prevent FOUC");
    assert.ok(pageHtml.includes(`<title>${POPOUT_WINDOW_TITLE}</title>`), "SSR HTML for ?popout=1 must immediately set Companion title");
    assert.ok(pageHtml.includes("popout-pin-btn"));
    assert.ok(pageHtml.includes("auto-follow-chip"));
    assert.ok(pageHtml.includes("popout-handoff-bar"));
    assert.ok(pageHtml.includes("popout-copy-prompt-btn"));
    assert.ok(pageHtml.includes("popout-copy-brief-btn"));
    assert.ok(pageHtml.includes("popout-preview-toggle-btn"));

    // Non-popout root page must NOT carry data-popout="1"
    const normalRes = await fetch(launches[0].url.replace("?popout=1", ""));
    assert.equal(normalRes.status, 200);
    const normalHtml = await normalRes.text();
    assert.equal(normalHtml.includes('data-popout="1"'), false, "non-popout HTML must not enable slim companion mode");

    // Second open must reuse the exact same loopback companion server and prefer focusing existing window
    const second = await handler({ action: "open" });
    assert.equal(second.ok, true);
    assert.equal(second.focusedExisting, true);
    assert.equal(launches.length, 2);
    assert.equal(launches[1].url, launches[0].url);
    assert.equal(launches[1].focusExisting, true);

    const status = await handler({ action: "status" });
    assert.equal(status.ok, true);
    assert.equal(status.popoutUrl, launches[0].url);
  } finally {
    closeRuntimeStore();
  }

  // Verify closeRuntimeStore closed the companion server and reset state
  const afterClose = await handlePopoutMutation({ action: "status" }, { platform: "win32" });
  assert.equal(afterClose.popoutUrl, "");
  assert.equal(afterClose.alwaysOnTop, false);
});

test("v1.13.0-5: sidecar host focus ignores passive multi-window 3s polls and records only explicit hostFocusEvent or popout open", async () => {
  closeRuntimeStore();
  const routes = new Map();
  registerSidecarRoutes(
    {
      api(route, handler, method) {
        routes.set(`${method}:${route}`, handler);
      }
    },
    {
      popoutOptions: {
        platform: "win32",
        openWindowFn: async (url) => ({ ok: true, launched: true, focusedExisting: false, url, mode: "app", browser: "edge" }),
        setAlwaysOnTopFn: async (enabled) => ({ ok: true, supported: true, pinned: Boolean(enabled), found: true })
      }
    }
  );
  const statsHandler = routes.get("POST:/api/stats");
  const watchdogHandler = routes.get("POST:/api/watchdog");
  const popoutHandler = routes.get(`POST:${POPOUT_ROUTE}`);
  assert.equal(typeof statsHandler, "function");
  assert.equal(typeof watchdogHandler, "function");
  assert.equal(typeof popoutHandler, "function");

  try {
    assert.equal(getLastSidecarHostFocus(), null);

    // Non-boolean hostFocusEvent must be rejected with 400
    const badStats = await statsHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true, hostFocusEvent: "yes" });
    assert.equal(badStats.status, 400);
    const badWd = await watchdogHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true, hostFocusEvent: 1 });
    assert.equal(badWd.status, 400);

    // Passive 3s background polls from MULTIPLE open Antigravity windows must NEVER set or ping-pong lastHostFocused
    await statsHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true });
    await statsHandler({ scope: "conversation", conversationId: "conv-beta", fromSidecarHost: true });
    await watchdogHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true });
    await watchdogHandler({ scope: "conversation", conversationId: "conv-beta", fromSidecarHost: true });
    assert.equal(getLastSidecarHostFocus(), null);

    // Standalone poll even with hostFocusEvent: true must NOT record host focus
    await statsHandler({ scope: "conversation", conversationId: "conv-standalone", fromSidecarHost: false, hostFocusEvent: true });
    assert.equal(getLastSidecarHostFocus(), null);

    // Reserved IDs must NOT record host focus
    await statsHandler({ scope: "conversation", conversationId: "default", fromSidecarHost: true, hostFocusEvent: true });
    await statsHandler({ scope: "conversation", conversationId: "__unbound__", fromSidecarHost: true, hostFocusEvent: true });
    assert.equal(getLastSidecarHostFocus(), null);

    // Explicit hostFocusEvent records conv-alpha
    await statsHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true, hostFocusEvent: true });
    const firstFocus = getLastSidecarHostFocus();
    assert.ok(firstFocus);
    assert.equal(firstFocus.conversationId, "conv-alpha");
    assert.ok(firstFocus.ts > 0);

    // Subsequent passive 3s polls from BOTH windows must NOT hijack or advance focus
    await statsHandler({ scope: "conversation", conversationId: "conv-beta", fromSidecarHost: true });
    await watchdogHandler({ scope: "conversation", conversationId: "conv-beta", fromSidecarHost: true });
    await statsHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true });
    const afterPassivePolls = getLastSidecarHostFocus();
    assert.deepEqual(afterPassivePolls, firstFocus);

    // Watchdog payload exposes lastHostFocused
    const wd1 = await watchdogHandler({ scope: "conversation", conversationId: "conv-alpha", fromSidecarHost: true });
    assert.deepEqual(wd1.lastHostFocused, firstFocus);

    // Explicit hostFocusEvent on conv-beta advances focus
    const wd2 = await watchdogHandler({
      scope: "conversation",
      conversationId: "conv-beta",
      fromSidecarHost: true,
      hostFocusEvent: true
    });
    assert.ok(wd2.lastHostFocused);
    assert.equal(wd2.lastHostFocused.conversationId, "conv-beta");
    assert.ok(wd2.lastHostFocused.ts >= firstFocus.ts);

    // Clicking popout button from conv-gamma seeds lastHostFocused and /api/popout status exposes it
    const popOpen = await popoutHandler({ action: "open", conversationId: "conv-gamma" });
    assert.equal(popOpen.ok, true);
    assert.equal(popOpen.lastHostFocused?.conversationId, "conv-gamma");
    const popStatus = await popoutHandler({ action: "status" });
    assert.equal(popStatus.ok, true);
    assert.equal(popStatus.lastHostFocused?.conversationId, "conv-gamma");
  } finally {
    closeRuntimeStore();
  }
});

test("v1.13.0-6: dashboard ?popout=1 UI sets Companion title across lang switches, polls at 1200ms, supports pin toggle & auto-follow arbitration", async () => {
  const vmEnv = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1"
  });
  await flushMicrotasks();

  // 1. Title & controls in ?popout=1 mode
  assert.equal(vmEnv.doc.title, POPOUT_WINDOW_TITLE);
  assert.equal(vmEnv.getEl("popout-window-btn").classList.contains("hidden"), true);
  assert.equal(vmEnv.getEl("popout-pin-btn").classList.contains("hidden"), false);
  assert.equal(vmEnv.getEl("popout-pin-btn").dataset.pinned, "0");
  assert.equal(vmEnv.getEl("auto-follow-chip").classList.contains("hidden"), false);
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.mode, "auto");

  // Switching language must preserve exact Win32 companion title
  vmEnv.evalExpr("setLanguage('zh', false)");
  assert.equal(vmEnv.doc.title, POPOUT_WINDOW_TITLE);
  assert.ok(vmEnv.getEl("auto-follow-chip").textContent.includes("自动跟随"));

  // Polling interval in ?popout=1 must be 1200ms (while non-popout remains 3000ms)
  const popoutDelays = Array.from(vmEnv.intervals.values()).map((x) => x.delayMs);
  assert.ok(popoutDelays.includes(1200), `expected 1200ms poll interval in ?popout=1, got ${JSON.stringify(popoutDelays)}`);

  // Pin toggle calls POST /api/popout setAlwaysOnTop
  await vmEnv.evalExpr("togglePopoutAlwaysOnTop()");
  assert.equal(vmEnv.getEl("popout-pin-btn").dataset.pinned, "1");
  assert.equal(vmEnv.getEl("popout-pin-btn").classList.contains("is-pinned"), true);
  assert.equal(vmEnv.getEl("popout-pin-btn").getAttribute("aria-pressed"), "true");

  // 2. Auto-follow follows lastHostFocused even if that conversation is IDLE, and doesn't bounce back on next poll
  const wdHostFocus = {
    enabled: true,
    sessions: [
      { conversationId: "conv-old-idle", phase: "IDLE", lastActivityTs: 1000, isSubagent: false },
      { conversationId: "conv-newer-idle", phase: "IDLE", lastActivityTs: 4000, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old-idle", ts: 5000 }
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdHostFocus)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-old-idle");

  // Next poll with unchanged timestamps must stay on conv-old-idle (no bounce back to conv-newer-idle)
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdHostFocus)})`), false);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-old-idle");

  // New genuine activity in another window (conv-newer-idle becomes LLM_INFLIGHT at ts 6000 > 5000) immediately wins!
  const wdActive = {
    enabled: true,
    sessions: [
      { conversationId: "conv-old-idle", phase: "IDLE", lastActivityTs: 1000, isSubagent: false },
      { conversationId: "conv-newer-idle", phase: "LLM_INFLIGHT", lastActivityTs: 6000, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old-idle", ts: 5000 }
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdActive)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-newer-idle");

  // 3. Manual lock pauses auto-follow, updates chip to locked, and resumeStandaloneAutoFollow() unlocks & jumps to latest
  vmEnv.evalExpr("selectedConvOverride = 'conv-old-idle'; cachedWatchdog = " + JSON.stringify(wdActive) + "; renderSessionSwitcher(cachedWatchdog);");
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.mode, "locked");
  assert.equal(vmEnv.getEl("auto-follow-chip").classList.contains("is-locked"), true);
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdActive)})`), false);

  vmEnv.evalExpr("resumeStandaloneAutoFollow()");
  assert.equal(vmEnv.evalExpr("selectedConvOverride"), "");
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-newer-idle");
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.mode, "auto");
  assert.equal(vmEnv.getEl("auto-follow-chip").classList.contains("is-on"), true);
});

test("v1.13.0-7: native sidecar mode stays at 3000ms poll, skips startup /api/popout, hides auto-follow chip, and handles openPopoutCompanion", async () => {
  const vmEnv = createPopoutDashboardVm({
    hasSidecar: true,
    nativeConvId: "conv-native",
    locationSearch: "",
    fetchImpl: async (url, _opts, body) => {
      if (url === "/api/popout" && body.action === "open") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, launched: false, focusedExisting: true, alwaysOnTopSupported: true };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true, sessions: [], recentSources: [], recentEvents: [] }; } };
    }
  });
  await flushMicrotasks();

  const delays = Array.from(vmEnv.intervals.values()).map((x) => x.delayMs);
  assert.ok(delays.includes(3000), "native sidecar poll interval must remain 3000ms");
  assert.equal(
    vmEnv.fetchCalls.some((c) => c.url === "/api/popout"),
    false,
    "non-popout startup must not send /api/popout requests"
  );
  assert.equal(vmEnv.getEl("popout-window-btn").classList.contains("hidden"), false);
  assert.equal(vmEnv.getEl("popout-window-label").textContent, "Mini Window");
  assert.equal(vmEnv.getEl("popout-window-new-badge").classList.contains("hidden"), false);
  assert.equal(vmEnv.getEl("popout-pin-btn").classList.contains("hidden"), true);
  assert.equal(vmEnv.getEl("auto-follow-chip").classList.contains("hidden"), true);

  await vmEnv.evalExpr("openPopoutCompanion()");
  assert.equal(
    vmEnv.fetchCalls.some((c) => c.url === "/api/popout" && c.body.action === "open" && c.body.conversationId === "conv-native"),
    true,
    "openPopoutCompanion must pass current native conversationId to seed companion focus"
  );
  assert.equal(
    vmEnv.evalExpr("localStorage.getItem('agy-dart-popout-new-seen')"),
    "1",
    "first click on prominent launch button must persist NEW badge dismissal"
  );
  assert.equal(vmEnv.getEl("popout-window-new-badge").classList.contains("hidden"), true);
  assert.equal(vmEnv.getEl("popout-window-label").textContent, "Focused");
  assert.ok(
    vmEnv.getEl("popout-window-btn").title.toLowerCase().includes("brought to front"),
    "focusedExisting response should flash brought-to-front tooltip"
  );
  // Switching to ZH during feedback localizes inline feedback, and timer expiry restores 悬浮小窗 while keeping NEW hidden
  vmEnv.evalExpr("setLanguage('zh', false)");
  assert.equal(vmEnv.getEl("popout-window-label").textContent, "已置前");
  const fbEntry = Array.from(vmEnv.timeouts.values()).find((t) => t.delayMs === 2500);
  assert.ok(fbEntry, "expected 2500ms feedback reset timer");
  fbEntry.fn();
  assert.equal(vmEnv.getEl("popout-window-label").textContent, "悬浮小窗");
  assert.equal(vmEnv.getEl("popout-window-new-badge").classList.contains("hidden"), true);

  // Verify markup placement (leftmost before Star) & narrow-width responsive CSS (<=440px hides only NEW badge)
  const rawHtml = fs.readFileSync(path.join(REPO_ROOT, "sidecars/dashboard/index.html"), "utf8");
  assert.ok(
    rawHtml.indexOf('id="popout-window-btn"') < rawHtml.indexOf('id="github-star-link"'),
    "prominent popout launch button must appear before Star link in .header-actions"
  );
  const rawCss = fs.readFileSync(path.join(REPO_ROOT, "sidecars/dashboard/ui/styles.css"), "utf8");
  assert.match(rawCss, /@media\s*\(max-width:\s*440px\)\s*\{[\s\S]*?\.popout-launch-btn\s+\.popout-new-badge\s*\{[\s\S]*?display:\s*none;/);

  // Passive 3000ms timer poll in native sidecar must NOT attach hostFocusEvent
  const pollEntry = Array.from(vmEnv.intervals.values()).find((x) => x.delayMs === 3000);
  assert.ok(pollEntry, "native sidecar must register 3000ms poll interval");
  await vmEnv.evalExpr("autoRefreshPromise");
  await flushMicrotasks();
  vmEnv.fetchCalls.length = 0;
  pollEntry.fn();
  await vmEnv.evalExpr("autoRefreshPromise");
  await flushMicrotasks();
  const passiveStats = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats" || c.url === "/api/watchdog");
  assert.ok(passiveStats.length >= 2, "passive 3s poll should query stats & watchdog");
  for (const call of passiveStats) {
    assert.equal(call.body.fromSidecarHost, true);
    assert.equal(call.body.hostFocusEvent, undefined, "passive 3s background poll must NEVER send hostFocusEvent");
  }

  // Switching native conversation inside the Antigravity window MUST emit one-shot hostFocusEvent: true
  vmEnv.fetchCalls.length = 0;
  vmEnv.evalExpr("window.sidecar.conversationId = 'conv-switched'; checkHostConversationSwitch();");
  await vmEnv.evalExpr("autoRefreshPromise");
  await flushMicrotasks();
  const switchCalls = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats" || c.url === "/api/watchdog");
  assert.ok(switchCalls.length >= 2);
  assert.equal(
    switchCalls.every((c) => c.body.conversationId === "conv-switched" && c.body.hostFocusEvent === true),
    true,
    "conversation switch must send one-shot hostFocusEvent: true"
  );

  // Very next passive 3s poll after switch must NOT repeat hostFocusEvent
  vmEnv.fetchCalls.length = 0;
  pollEntry.fn();
  await vmEnv.evalExpr("autoRefreshPromise");
  await flushMicrotasks();
  const postSwitchPassive = vmEnv.fetchCalls.filter((c) => c.url === "/api/stats" || c.url === "/api/watchdog");
  assert.ok(postSwitchPassive.length >= 2);
  for (const call of postSwitchPassive) {
    assert.equal(call.body.hostFocusEvent, undefined, "post-switch passive poll must not repeat hostFocusEvent");
  }
});

test("v1.13.0-8: agy-dart CLI --help lists popout subcommand", () => {
  const out = execFileSync(process.execPath, [path.join(REPO_ROOT, "bin/agy-dart.mjs"), "--help"], {
    encoding: "utf8"
  });
  assert.match(out, /\bpopout\b/);
});

test("v1.13.0-9: multi-window anti-ping-pong arbitration blocks heartbeat bouncing, keepalive/stale_cleanup hijacks & supports 1-click lock toggle", async () => {
  const vmEnv = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1"
  });
  await flushMicrotasks();

  // 1. Two concurrently active windows: Window A started earlier (5000), Window B started newer (6000)
  //    Even though Window A has a newer tool heartbeat lastActivityTs (9000), companion picks Window B!
  const wdDualActive1 = {
    enabled: true,
    sessions: [
      {
        conversationId: "conv-win-a",
        convTitle: "Build Task A",
        phase: "TOOL_RUNNING",
        startedTs: 5000,
        lastUserTurnTs: 5000,
        lastTurnSynthetic: false,
        lastActivityTs: 9000,
        isSubagent: false
      },
      {
        conversationId: "conv-win-b",
        convTitle: "Chat Window B",
        phase: "LLM_INFLIGHT",
        startedTs: 6000,
        lastUserTurnTs: 6000,
        lastTurnSynthetic: false,
        lastActivityTs: 6500,
        isSubagent: false
      }
    ],
    lastHostFocused: null
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdDualActive1)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-win-b");
  assert.equal(vmEnv.getEl("auto-follow-chip").textContent, "Auto", "popout auto-follow chip should stay concise without window name");
  assert.ok(
    vmEnv.getEl("auto-follow-chip").title.includes("Chat Window B"),
    "auto-follow chip tooltip should still expose followed window label"
  );

  // 2. Window A ticks a newer tool heartbeat (9800) while Window B stays at 6500 -> MUST NOT ping-pong to A!
  const wdDualActive2 = {
    ...wdDualActive1,
    sessions: [
      { ...wdDualActive1.sessions[0], lastActivityTs: 9800 },
      wdDualActive1.sessions[1]
    ]
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdDualActive2)})`), false);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-win-b");

  // 3. Window B finishes quickly (IDLE at 7000) while older background Window A is still TOOL_RUNNING (10500) -> MUST STAY on B!
  const wdBFinished = {
    ...wdDualActive1,
    sessions: [
      { ...wdDualActive1.sessions[0], lastActivityTs: 10500 },
      { ...wdDualActive1.sessions[1], phase: "IDLE", lastActivityTs: 7000 }
    ]
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdBFinished)})`), false);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-win-b");

  // 4. Background Auto-Keepalive on Window C (lastTurnSynthetic: true, startedTs: 20000) & SidecarHeal stale_cleanup on Window D (lastActivityTs: 25000)
  //    MUST NOT hijack companion away from Window B!
  const wdNoise = {
    enabled: true,
    sessions: [
      ...wdBFinished.sessions,
      {
        conversationId: "conv-win-c-ka",
        convTitle: "Idle Keepalive C",
        phase: "LLM_INFLIGHT",
        startedTs: 20000,
        lastUserTurnTs: 2000,
        lastTurnSynthetic: true,
        lastActivityTs: 20000,
        isSubagent: false
      },
      {
        conversationId: "conv-win-d-stale",
        convTitle: "Abandoned D",
        phase: "IDLE",
        subphase: "stale_cleanup",
        startedTs: 1000,
        lastUserTurnTs: 1000,
        lastTurnSynthetic: false,
        lastActivityTs: 25000,
        isSubagent: false
      }
    ],
    lastHostFocused: null
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdNoise)})`), false);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-win-b");

  // 5. Genuine new human prompt in Window A (lastUserTurnTs: 12000) cleanly switches ONCE to Window A
  const wdANewTurn = {
    enabled: true,
    sessions: [
      {
        ...wdDualActive1.sessions[0],
        phase: "LLM_INFLIGHT",
        startedTs: 12000,
        lastUserTurnTs: 12000,
        lastTurnSynthetic: false,
        lastActivityTs: 12000
      },
      { ...wdDualActive1.sessions[1], phase: "IDLE", lastActivityTs: 7000 }
    ],
    lastHostFocused: null
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdANewTurn)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-win-a");

  // 6. 1-click toggleStandaloneAutoFollow() locks current window, and clicking again resumes auto-follow
  vmEnv.evalExpr(`cachedWatchdog = ${JSON.stringify(wdANewTurn)}; toggleStandaloneAutoFollow();`);
  assert.equal(vmEnv.evalExpr("selectedConvOverride"), "conv-win-a");
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.mode, "locked");
  assert.equal(vmEnv.getEl("auto-follow-chip").getAttribute("aria-pressed"), "true");
  assert.equal(vmEnv.getEl("auto-follow-chip").textContent, "Locked");
  assert.ok(vmEnv.getEl("auto-follow-chip").title.includes("Build Task A"));

  vmEnv.evalExpr("toggleStandaloneAutoFollow()");
  assert.equal(vmEnv.evalExpr("selectedConvOverride"), "");
  assert.equal(vmEnv.getEl("auto-follow-chip").dataset.mode, "auto");
  assert.equal(vmEnv.getEl("auto-follow-chip").getAttribute("aria-pressed"), "false");

  // 7. Watchdog lease layer separates genuine human PreInvocation from keepalive/background synthetic wakes
  const memMeta = new Map();
  const mockStore = {
    getMeta: (k, d = "") => (memMeta.has(k) ? memMeta.get(k) : d),
    setMeta: (k, v) => { memMeta.set(k, String(v)); },
    deleteMeta: (k) => { memMeta.delete(k); }
  };
  const humanLease = recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-lease-ka-test", lastUserInput: "fix bug", invocationNum: 0 },
    { directConvId: "conv-lease-ka-test", nowMs: 10_000, isKeepaliveTurn: false }
  );
  assert.equal(humanLease.phase, WATCHDOG_PHASES.LLM_INFLIGHT);
  assert.equal(humanLease.lastUserTurnTs, 10_000);
  assert.equal(humanLease.lastTurnSynthetic, false);

  recordHookLeaseTransition(
    mockStore,
    "Stop",
    { conversationId: "conv-lease-ka-test" },
    { directConvId: "conv-lease-ka-test", nowMs: 12_000 }
  );

  const kaLease = recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-lease-ka-test", lastUserInput: "OK", invocationNum: 0 },
    { directConvId: "conv-lease-ka-test", nowMs: 50_000, isKeepaliveTurn: true }
  );
  assert.equal(kaLease.startedTs, 50_000, "keepalive must still advance startedTs for watchdog timing");
  assert.equal(kaLease.lastUserTurnTs, 10_000, "keepalive must preserve previous real human lastUserTurnTs");
  assert.equal(kaLease.lastTurnSynthetic, true, "keepalive must mark lastTurnSynthetic=true");
});

test("v1.13.0-10: annotations/*.pbtxt incremental observer handles view switches without sidecar, departing/arriving bursts, double-hop, side-questions, batch archiving & subagents", async () => {
  // 1. Metadata & timestamp parsers
  const parsedUtf8 = parseAnnotationViewMetadata(
    'title:"宝宝开始L10"  last_user_view_time:{seconds:1796106137  nanos:271000000}  side_question_titles:{key:"sub1"  value:"Should Not Overwrite Title"}'
  );
  assert.equal(parsedUtf8.title, "宝宝开始L10");
  assert.equal(parsedUtf8.viewMs, 1796106137271);
  assert.equal(parsedUtf8.archived, null);

  const parsedOctal = parseAnnotationViewMetadata(
    'title:"\\345\\256\\235\\345\\256\\235" last_user_view_time:{seconds:1796108231 nanos:882000000} archived:true'
  );
  assert.equal(parsedOctal.title, "宝宝");
  assert.equal(parsedOctal.viewMs, 1796108231882);
  assert.equal(parsedOctal.archived, true);

  assert.equal(parseSummaryTimestampMs("0001-01-01 00:00:00+00:00"), 0);
  assert.equal(
    parseSummaryTimestampMs("2026-12-01 06:56:54.9052743+00:00"),
    Date.parse("2026-12-01T06:56:54.905Z")
  );

  // 2. Incremental observer with departing+arriving bursts, fast double-hop, side_question rewrites, batch archival & subagent filtering
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-ann-obs-"));
  const annDir = path.join(tmpRoot, "annotations");
  fs.mkdirSync(annDir, { recursive: true });
  const writePb = (convId, { title, sec, nanos = 0, archived = false, extra = "", mtimeMs }) => {
    const p = path.join(annDir, `${convId}.pbtxt`);
    const body =
      `title:"${title}"  last_user_view_time:{seconds:${sec}  nanos:${nanos}}` +
      (archived ? "  archived:true" : "") +
      (extra ? `  ${extra}` : "");
    fs.writeFileSync(p, body, "utf8");
    const t = new Date(mtimeMs);
    fs.utimesSync(p, t, t);
    return p;
  };

  try {
    const subagents = new Set(["conv-subagent-1"]);
    const obs = createAnnotationViewObserver({
      annotationsDir: annDir,
      isSubagentFn: (id) => subagents.has(id),
      minCheckIntervalMs: 0,
      fullRescanIntervalMs: 0
    });

    // Baseline: conv-a viewed at sec 1796100010, subagent viewed even newer (must be skipped!)
    writePb("conv-a", { title: "Window A", sec: 1796100010, mtimeMs: 1796100010100 });
    writePb("conv-subagent-1", { title: "Subagent View", sec: 1796100020, mtimeMs: 1796100020100 });
    const p1 = obs.poll({ prevConvId: "", nowMs: 1796100025000, force: true });
    assert.equal(p1?.conversationId, "conv-a");
    assert.equal(p1?.title, "Window A");

    // Normal switch A -> B: departing A & arriving B share identical last_user_view_time (burst <= 250ms)
    writePb("conv-a", { title: "Window A", sec: 1796100100, nanos: 500_000_000, mtimeMs: 1796100100501 });
    writePb("conv-b", { title: "Window B", sec: 1796100100, nanos: 500_000_000, mtimeMs: 1796100100502 });
    const p2 = obs.poll({ prevConvId: "conv-a", nowMs: 1796100101000, force: true });
    assert.equal(p2?.conversationId, "conv-b");
    assert.equal(p2?.title, "Window B");

    // Fast double-hop B -> C -> D inside one poll tick (prevConvId is B, burst is {C, D})
    // Arriving D was written 2ms after departing C -> mtimeMs DESC resolves D!
    writePb("conv-c", { title: "Window C", sec: 1796100200, nanos: 100_000_000, mtimeMs: 1796100200101 });
    writePb("conv-d", { title: "Window D", sec: 1796100200, nanos: 100_000_000, mtimeMs: 1796100200103 });
    const p3 = obs.poll({ prevConvId: "conv-b", nowMs: 1796100201000, force: true });
    assert.equal(p3?.conversationId, "conv-d");

    // Side-question rewrite on conv-d 20s later leaves viewMs unchanged -> stays on conv-d with same viewMs
    writePb("conv-d", {
      title: "Window D",
      sec: 1796100200,
      nanos: 100_000_000,
      extra: 'side_question_cascade_ids:"sq-1"',
      mtimeMs: 1796100220500
    });
    // Batch-archiving 6 older files with newer mtimes must NOT evict conv-d
    for (let i = 0; i < 6; i += 1) {
      writePb(`conv-arch-${i}`, {
        title: `Archived ${i}`,
        sec: 1796100001 + i,
        archived: true,
        mtimeMs: 1796100221000 + i * 5
      });
    }
    const p4 = obs.poll({ prevConvId: "conv-d", nowMs: 1796100222000, force: true });
    assert.equal(p4?.conversationId, "conv-d");
    assert.equal(p4?.viewMs, 1796100200100);

    // 3. End-to-end server.mjs wiring via AGY_DART_ANNOTATIONS_DIR (zero sidecar panels open!)
    const prevEnvDir = process.env.AGY_DART_ANNOTATIONS_DIR;
    process.env.AGY_DART_ANNOTATIONS_DIR = annDir;
    closeRuntimeStore();
    try {
      const routes = new Map();
      registerSidecarRoutes(
        {
          api(route, handler, method) {
            routes.set(`${method}:${route}`, handler);
          }
        },
        {
          popoutOptions: {
            platform: "win32",
            openWindowFn: async (url) => ({ ok: true, launched: true, focusedExisting: false, url, mode: "app", browser: "edge" }),
            setAlwaysOnTopFn: async (enabled) => ({ ok: true, supported: true, pinned: Boolean(enabled), found: true })
          }
        }
      );
      const popoutHandler = routes.get(`POST:${POPOUT_ROUTE}`);
      const watchdogHandler = routes.get("POST:/api/watchdog");

      const st0 = await popoutHandler({ action: "status" });
      assert.equal(st0.ok, true);
      assert.equal(st0.lastHostFocused?.conversationId, "conv-d");
      assert.equal(st0.lastHostFocused?.title, "Window D");

      // Simulate user clicking conv-e in Antigravity (NO sidecar open, NO message sent!)
      writePb("conv-d", { title: "Window D", sec: 1796100300, nanos: 0, mtimeMs: 1796100300001 });
      writePb("conv-e", { title: "Fresh Clicked E", sec: 1796100300, nanos: 0, mtimeMs: 1796100300003 });
      // Bump directory mtime cleanly
      const dirNow = new Date(Date.now() + 2000);
      fs.utimesSync(annDir, dirNow, dirNow);
      await new Promise((r) => setTimeout(r, 320));

      const wdNext = await watchdogHandler({ scope: "conversation", conversationId: "" });
      assert.equal(wdNext.lastHostFocused?.conversationId, "conv-e");
      assert.equal(wdNext.lastHostFocused?.title, "Fresh Clicked E");
    } finally {
      closeRuntimeStore();
      if (prevEnvDir === undefined) delete process.env.AGY_DART_ANNOTATIONS_DIR;
      else process.env.AGY_DART_ANNOTATIONS_DIR = prevEnvDir;
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("v1.13.0-11: PreToolUse never forges lastUserTurnTs, WatchdogMonitor reconciles summary lastUserInputMs, and app.js prevents keepalive starvation & clock-jitter focus drops", async () => {
  // 1. PreToolUse on an existing IDLE lease (>= 15s later) must NOT clear lastTurnSynthetic or forge lastUserTurnTs
  const memMeta = new Map();
  const mockStore = {
    dbPath: ":memory:",
    getMeta: (k, d = "") => (memMeta.has(k) ? memMeta.get(k) : d),
    setMeta: (k, v) => { memMeta.set(k, String(v)); },
    deleteMeta: (k) => { memMeta.delete(k); },
    listMetaByPrefix: (prefix) => {
      const rows = [];
      for (const [key, value] of memMeta.entries()) {
        if (key.startsWith(prefix)) rows.push({ key, value });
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

  recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-polluted", lastUserInput: "initial", invocationNum: 0 },
    { directConvId: "conv-polluted", nowMs: 10_000, isKeepaliveTurn: false }
  );
  recordHookLeaseTransition(
    mockStore,
    "Stop",
    { conversationId: "conv-polluted" },
    { directConvId: "conv-polluted", nowMs: 12_000 }
  );
  recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-polluted", lastUserInput: "OK", invocationNum: 0 },
    { directConvId: "conv-polluted", nowMs: 20_000, isKeepaliveTurn: true }
  );
  recordHookLeaseTransition(
    mockStore,
    "Stop",
    { conversationId: "conv-polluted" },
    { directConvId: "conv-polluted", nowMs: 21_000 }
  );
  const afterTool = recordHookLeaseTransition(
    mockStore,
    "PreToolUse",
    { conversationId: "conv-polluted", toolCall: { name: "run_command", args: { CommandLine: "echo hi" } } },
    { directConvId: "conv-polluted", nowMs: 90_000 }
  );
  assert.equal(afterTool.lastUserTurnTs, 10_000, "PreToolUse on existing lease must NEVER overwrite lastUserTurnTs");
  assert.equal(afterTool.lastTurnSynthetic, true, "PreToolUse on existing lease must NEVER clear lastTurnSynthetic");

  // 2. WatchdogMonitor reconciles lease lastUserTurnTs against authoritative summary.lastUserInputMs
  //    while keeping < 5s fresh non-synthetic grace window
  recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-fresh-grace", lastUserInput: "hello", invocationNum: 0 },
    { directConvId: "conv-fresh-grace", nowMs: 98_000, isKeepaliveTurn: false }
  );
  const mon = new WatchdogMonitor({
    getStore: () => mockStore,
    nowFn: () => 100_000,
    lookupSummaryFn: (cid) => {
      if (cid === "conv-polluted") {
        return { found: true, title: "Polluted Conv", cwd: "", isSubagent: false, lastUserInputMs: 8_000 };
      }
      if (cid === "conv-fresh-grace") {
        return { found: true, title: "Fresh Conv", cwd: "", isSubagent: false, lastUserInputMs: 50_000 };
      }
      return { found: false, title: "", cwd: "", isSubagent: false, lastUserInputMs: 0 };
    }
  });
  const status = mon.getStatus({ scope: "conversation", refresh: true });
  const sPolluted = status.sessions.find((s) => s.conversationId === "conv-polluted");
  const sFresh = status.sessions.find((s) => s.conversationId === "conv-fresh-grace");
  assert.equal(sPolluted?.lastUserTurnTs, 8_000, "authoritative summary.lastUserInputMs must heal older lease timestamp");
  assert.equal(sPolluted?.convTitle, "Polluted Conv");
  assert.equal(sFresh?.lastUserTurnTs, 98_000, "< 5s fresh non-synthetic PreInvocation must retain grace timestamp");

  // 3. app.js: synthetic keepalive on top session must NOT starve turn-based switching,
  //    306ms clock skew must NOT drop a newer hostFocusEvent, and lastHostFocused.title populates chip/switcher
  const vmEnv = createPopoutDashboardVm({ hasSidecar: false, locationSearch: "?popout=1" });
  await flushMicrotasks();

  // Start on conv-one (lastUserTurnTs: 10000)
  const wdInit = {
    enabled: true,
    sessions: [
      { conversationId: "conv-one", convTitle: "Conv One", phase: "IDLE", lastUserTurnTs: 10_000, lastTurnSynthetic: false, lastActivityTs: 10_000, isSubagent: false }
    ],
    lastHostFocused: null
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdInit)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-one");

  // conv-two had a genuine human turn at 15000 AND later ran keepalive (lastTurnSynthetic: true, startedTs: 20000)
  // Must STILL switch to conv-two based on its genuine lastUserTurnTs (15000 > 10000) instead of starving!
  const wdAfterKeepalive = {
    enabled: true,
    sessions: [
      wdInit.sessions[0],
      { conversationId: "conv-two", convTitle: "Conv Two", phase: "IDLE", startedTs: 20_000, lastUserTurnTs: 15_000, lastTurnSynthetic: true, lastActivityTs: 20_000, isSubagent: false }
    ],
    lastHostFocused: null
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdAfterKeepalive)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-two");

  // User switches to an older conversation conv-older-unlisted (NOT in top-20 wd.sessions!) within 306ms of conv-two's PreInvocation (15000 vs 14694)
  const wdSwitchWithinJitter = {
    enabled: true,
    sessions: wdAfterKeepalive.sessions,
    lastHostFocused: { conversationId: "conv-older-unlisted", ts: 14_694, title: "Older Unlisted Chat" }
  };
  assert.equal(vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdSwitchWithinJitter)})`), true);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-older-unlisted");
  assert.equal(vmEnv.getEl("auto-follow-chip").textContent, "Auto");
  assert.ok(
    vmEnv.getEl("auto-follow-chip").title.includes("Older Unlisted Chat"),
    "chip tooltip should fall back to lastHostFocused.title when conversation is outside top-20 wd.sessions"
  );
  assert.ok(
    vmEnv.getEl("wd-session-switcher").innerHTML.includes("Older Unlisted Chat"),
    "session switcher should fall back to lastHostFocused.title for unlisted conversation"
  );
});

test("v1.13.0-12: slim ?popout=1 mode sets data-popout, skips hidden-card polls, unlocks confirmed auto-follow handoff/manual-warm, supports 1-click prompt/brief copy & preview toggle", async () => {
  const handoffCalls = [];
  let releaseDelayedHandoff = null;
  let delayNextHandoff = false;

  const vmEnv = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1",
    fetchImpl: async (url, _opts, body) => {
      if (url === "/api/popout" && body.action === "status") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              alwaysOnTop: true,
              alwaysOnTopSupported: true,
              windowTitle: POPOUT_WINDOW_TITLE,
              lastHostFocused: { conversationId: "conv-followed-live", ts: 20_000, title: "Active Design Chat" }
            };
          }
        };
      }
      if (url === "/api/handoff") {
        handoffCalls.push(body);
        if (delayNextHandoff) {
          delayNextHandoff = false;
          await new Promise((resolve) => {
            releaseDelayedHandoff = resolve;
          });
        }
        const cid = body.conversationId || "conv-followed-live";
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              scope: "conversation",
              conversationId: cid,
              confirmedConversation: body.conversationConfirmed === true,
              markdown: `# Live Fact Brief for ${cid}\n- Context: 42k / 200k`,
              summary: "Live summary",
              bytes: 64,
              truncated: false,
              incidentKey: "",
              anchors: {
                confirmed: body.conversationConfirmed === true,
                conversationId: cid,
                workspace: "e:/work/agy-dart",
                resumeSameWindow: "ctx_resume({})",
                resumeCrossWindow: `ctx_resume({ sessionId: "${cid}" })`
              }
            };
          }
        };
      }
      if (url === "/api/watchdog") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              enabled: true,
              current: null,
              sessions: [
                {
                  conversationId: "conv-followed-live",
                  convTitle: "Active Design Chat",
                  phase: "IDLE",
                  lastUserTurnTs: 20_000,
                  lastTurnSynthetic: false,
                  lastActivityTs: 20_000,
                  isSubagent: false
                }
              ],
              alertingSessions: [],
              lastHostFocused: { conversationId: "conv-followed-live", ts: 20_000, title: "Active Design Chat" }
            };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });
  await flushMicrotasks(12);

  // 1. data-popout="1" set and redundant hidden-panel endpoints skipped
  assert.equal(vmEnv.docElAttrs["data-popout"], "1");
  assert.equal(
    vmEnv.fetchCalls.some((c) => c.url === "/api/doctor" || c.url === "/api/resume" || c.url === "/api/safety-audit"),
    false,
    "slim ?popout=1 must skip /api/doctor, /api/resume, and /api/safety-audit polls"
  );

  // 2. Auto-follow target (without manual lock) is treated as confirmed in ?popout=1 mode
  assert.equal(vmEnv.evalExpr("selectedConvOverride"), "");
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-followed-live");
  assert.equal(vmEnv.evalExpr("getConfirmedConversationId()"), "conv-followed-live");
  assert.equal(vmEnv.evalExpr("isCurrentConversationConfirmed()"), true);
  assert.equal(vmEnv.evalExpr("getManualWarmTargetConversationId()"), "conv-followed-live");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").disabled, false);
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").disabled, false);

  // 3. One-click Copy Handoff Prompt fetches confirmed /api/handoff and copies semantic prompt
  vmEnv.evalExpr("setLanguage('zh', false)");
  const promptRes = await vmEnv.evalExpr("quickCopyPopoutHandoff('prompt')");
  assert.equal(promptRes.ok, true);
  assert.equal(promptRes.kind, "prompt");
  assert.equal(handoffCalls.length, 1);
  assert.equal(handoffCalls[0].conversationId, "conv-followed-live");
  assert.equal(handoffCalls[0].conversationConfirmed, true);
  assert.equal(vmEnv.copiedTexts.length, 1);
  assert.ok(vmEnv.copiedTexts[0].includes("交接单"), "copied prompt must be semantic handoff prompt");
  assert.ok(vmEnv.copiedTexts[0].includes("conv-followed-live"), "copied prompt must include followed conversation anchor");
  assert.equal(vmEnv.getEl("popout-copy-prompt-btn").textContent, "指令已复制");

  // 4. Immediate follow-up Copy Live Brief reuses fresh (<5s) snapshot without duplicate fetch
  const briefRes = await vmEnv.evalExpr("quickCopyPopoutHandoff('brief')");
  assert.equal(briefRes.ok, true);
  assert.equal(briefRes.kind, "brief");
  assert.equal(handoffCalls.length, 1, "fresh snapshot (<5s) should be reused for back-to-back copy");
  assert.equal(vmEnv.copiedTexts.length, 2);
  assert.ok(vmEnv.copiedTexts[1].includes("# Live Fact Brief for conv-followed-live"));
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").textContent, "已复制");

  // 5. Collapsible preview toggle opens & closes #kv-handoff-drawer and syncs aria-expanded + label
  const toggleBtn = vmEnv.getEl("popout-preview-toggle-btn");
  const toggleLabel = vmEnv.getEl("popout-preview-toggle-label");
  const drawer = vmEnv.getEl("kv-handoff-drawer");
  assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");
  assert.equal(toggleLabel.textContent, "预览实时简报");

  vmEnv.evalExpr("toggleHandoffDrawer()");
  assert.equal(drawer.classList.contains("hidden"), false);
  assert.equal(toggleBtn.getAttribute("aria-expanded"), "true");
  assert.equal(toggleLabel.textContent, "收起预览");

  vmEnv.evalExpr("toggleHandoffDrawer()");
  assert.equal(drawer.classList.contains("hidden"), true);
  assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");
  assert.equal(toggleLabel.textContent, "预览实时简报");

  // 6. Mid-flight conversation switch cancels quickCopyPopoutHandoff with zero stale clipboard write
  vmEnv.evalExpr("lastHandoffLoadedMs = 0;");
  delayNextHandoff = true;
  const pendingCopy = vmEnv.evalExpr("quickCopyPopoutHandoff('brief')");
  await flushMicrotasks(4);
  const wdSwitched = {
    enabled: true,
    sessions: [
      { conversationId: "conv-followed-live", convTitle: "Active Design Chat", phase: "IDLE", lastUserTurnTs: 20_000, isSubagent: false },
      { conversationId: "conv-switched-new", convTitle: "New Target Chat", phase: "IDLE", lastUserTurnTs: 25_000, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-switched-new", ts: 25_000, title: "New Target Chat" }
  };
  vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify(wdSwitched)})`);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-switched-new");
  releaseDelayedHandoff();
  const staleRes = await pendingCopy;
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.reason, "stale_target");
  assert.equal(vmEnv.copiedTexts.length, 2, "cancelled stale copy must not touch clipboard");

  // 7. Ultra-compact popout labels & CSS hide rules: short Warm/续温 & Cache TTL/缓存 TTL labels, hidden meta-row/interval/follow/preview
  vmEnv.evalExpr("renderKeepaliveControls({ enabled: true, usedCount: 1, maxCount: 3, isCustomOverride: true, intervalSec: 240 })");
  assert.equal(vmEnv.getEl("kv-keepalive-btn").innerText, "续温:1/3");
  assert.equal(vmEnv.getEl("auto-follow-chip").textContent, "自动跟随");
  vmEnv.evalExpr("kvTtlState = { lastPlannerMs: Date.now() - 30000, cacheTtlSec: 1200, clockOffsetMs: 0, ttlSource: 'empirical' }; renderLocalTtlCountdown();");
  assert.equal(vmEnv.getEl("kv-ttl-bar-label").textContent, "缓存 TTL");
  assert.ok(vmEnv.getEl("kv-ttl-bar-label").title.includes("提示词缓存 TTL"));

  const cssSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars/dashboard/ui/styles.css"), "utf8");
  for (const hiddenSel of [
    '[data-popout="1"] .ctx-meta-row',
    '[data-popout="1"] #kv-keepalive-interval',
    '[data-popout="1"] #kv-keepalive-interval-custom-wrap',
    '[data-popout="1"] #kv-keepalive-follow-btn',
    '[data-popout="1"] .popout-handoff-footer',
    '[data-popout="1"] #kv-handoff-drawer',
    '[data-popout="1"] .ttl-head-right'
  ]) {
    assert.ok(cssSrc.includes(hiddenSel), `popout CSS must include ${hiddenSel}`);
  }

  // 8. Non-popout regular standalone mode must NOT set data-popout and must keep inferredFallbackConvId unconfirmed
  const regularStandalone = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: ""
  });
  await flushMicrotasks();
  assert.equal(regularStandalone.docElAttrs["data-popout"], undefined);
  regularStandalone.evalExpr("setLanguage('zh', false); renderKeepaliveControls({ enabled: true, usedCount: 1, maxCount: 3, isCustomOverride: false });");
  assert.equal(regularStandalone.getEl("kv-keepalive-btn").innerText, "自动续温：1/3");
  regularStandalone.evalExpr("inferredFallbackConvId = 'conv-regular-inferred';");
  assert.equal(regularStandalone.evalExpr("getConfirmedConversationId()"), "");
  assert.equal(regularStandalone.evalExpr("isCurrentConversationConfirmed()"), false);
});

test("v1.13.0-13: 0-context immunity — CLI hijack filtering, delayed subagent recovery, transient empty/missing read grace, kv.ok===false guard & stats-before-kv flash prevention", async () => {
  // 1. isCliTranscriptPath identifies Windows & POSIX antigravity-cli roots without false positives
  assert.equal(
    isCliTranscriptPath("C:\\Users\\Alice\\.gemini\\antigravity-cli\\brain\\abc\\.system_generated\\logs\\transcript_full.jsonl"),
    true
  );
  assert.equal(
    isCliTranscriptPath("/home/alice/.gemini/antigravity-cli/brain/abc/transcript.jsonl"),
    true
  );
  assert.equal(
    isCliTranscriptPath("C:\\Users\\Alice\\.gemini\\antigravity\\brain\\abc\\.system_generated\\logs\\transcript_full.jsonl"),
    false
  );
  assert.equal(isCliTranscriptPath("C:\\work\\antigravity-cli-demo\\transcript.jsonl"), false);

  // 2. WatchdogMonitor exposes isCliSession on both IDLE and active evaluated sessions
  const memMeta = new Map();
  const mockStore = {
    dbPath: ":memory:",
    getMeta: (k, d = "") => (memMeta.has(k) ? memMeta.get(k) : d),
    setMeta: (k, v) => { memMeta.set(k, String(v)); },
    deleteMeta: (k) => { memMeta.delete(k); },
    listMetaByPrefix: (prefix) => {
      const rows = [];
      for (const [key, value] of memMeta.entries()) {
        if (key.startsWith(prefix)) rows.push({ key, value });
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

  recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-gui-main", lastUserInput: "build app", invocationNum: 0 },
    {
      directConvId: "conv-gui-main",
      nowMs: 50_000,
      transcriptPath: "C:\\Users\\Alice\\.gemini\\antigravity\\brain\\conv-gui-main\\.system_generated\\logs\\transcript_full.jsonl"
    }
  );
  recordHookLeaseTransition(
    mockStore,
    "Stop",
    { conversationId: "conv-gui-main" },
    { directConvId: "conv-gui-main", nowMs: 52_000 }
  );
  recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    { conversationId: "conv-cli-headless", lastUserInput: "run test", invocationNum: 0 },
    {
      directConvId: "conv-cli-headless",
      nowMs: 55_000,
      transcriptPath: "C:\\Users\\Alice\\.gemini\\antigravity-cli\\brain\\conv-cli-headless\\.system_generated\\logs\\transcript_full.jsonl"
    }
  );

  const mon = new WatchdogMonitor({
    getStore: () => mockStore,
    nowFn: () => 56_000,
    lookupSummaryFn: () => ({ found: false, title: "", cwd: "", isSubagent: false, lastUserInputMs: 0 })
  });
  const wdStatus = mon.getStatus({ scope: "conversation", refresh: true });
  const guiSess = wdStatus.sessions.find((s) => s.conversationId === "conv-gui-main");
  const cliSess = wdStatus.sessions.find((s) => s.conversationId === "conv-cli-headless");
  assert.equal(guiSess?.isCliSession, false);
  assert.equal(cliSess?.isCliSession, true);

  // 3. ?popout=1 auto-follow ignores newer isCliSession headless sessions and recovers from delayed subagent classification
  let releaseDelayedKv = null;
  let holdNextKv = false;
  let kvResponseMode = "valid"; // "valid" | "ok_false" | "new_conv"
  const vmEnv = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1",
    fetchImpl: async (url) => {
      if (url === "/api/popout") {
        return { ok: true, status: 200, async json() { return { ok: true, alwaysOnTop: true, alwaysOnTopSupported: true }; } };
      }
      if (url === "/api/stats") {
        return { ok: true, status: 200, async json() { return { ok: true, totalRawBytes: 50000, totalReturnedBytes: 10000 }; } };
      }
      if (url === "/api/cache-diag") {
        if (holdNextKv) {
          holdNextKv = false;
          await new Promise((r) => { releaseDelayedKv = r; });
        }
        if (kvResponseMode === "ok_false") {
          return { ok: true, status: 200, async json() { return { ok: false, transcriptFound: false, error: "EBUSY" }; } };
        }
        if (kvResponseMode === "new_conv") {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                ok: true,
                transcriptFound: true,
                turnsWithUsage: 4,
                currentContextTokens: 150000,
                modelProfile: { id: "gemini-4-512k", windowTokens: 512000 },
                watermark: "ok",
                warnTokens: 332800,
                criticalTokens: 409600,
                cacheTtlSec: 1200
              };
            }
          };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              transcriptFound: true,
              turnsWithUsage: 8,
              currentContextTokens: 256000,
              modelProfile: { id: "gemini-4-512k", windowTokens: 512000 },
              watermark: "ok",
              warnTokens: 332800,
              criticalTokens: 409600,
              cacheTtlSec: 1200
            };
          }
        };
      }
      if (url === "/api/watchdog") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              enabled: true,
              sessions: [
                { conversationId: "conv-gui-1", convTitle: "Main GUI", phase: "IDLE", lastUserTurnTs: 10_000, isSubagent: false, isCliSession: false },
                { conversationId: "conv-cli-99", convTitle: "", phase: "TOOL_RUNNING", lastUserTurnTs: 90_000, isSubagent: false, isCliSession: true }
              ]
            };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });
  await flushMicrotasks(8);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-gui-1", "CLI headless session must NOT hijack popout auto-follow");
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "256k / 512k");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");

  // 4. kvP receiving HTTP 200 with { ok: false } must NOT wipe valid context to 0 tok
  kvResponseMode = "ok_false";
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(6);
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "256k / 512k", "transient kv.ok===false must preserve previous context");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");

  // 5. Delayed subagent reclassification clears poisoned anchor and snaps back to primary GUI chat
  vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify({
    enabled: true,
    sessions: [
      { conversationId: "conv-gui-1", convTitle: "Main GUI", phase: "IDLE", lastUserTurnTs: 10_000, isSubagent: false, isCliSession: false },
      { conversationId: "conv-late-sub", convTitle: "", phase: "LLM_INFLIGHT", lastUserTurnTs: 80_000, isSubagent: false, isCliSession: false }
    ]
  })})`);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-late-sub");
  vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify({
    enabled: true,
    sessions: [
      { conversationId: "conv-gui-1", convTitle: "Main GUI", phase: "IDLE", lastUserTurnTs: 10_000, isSubagent: false, isCliSession: false },
      { conversationId: "conv-late-sub", convTitle: "", phase: "LLM_INFLIGHT", lastUserTurnTs: 80_000, isSubagent: true, isCliSession: false }
    ]
  })})`);
  assert.equal(
    vmEnv.evalExpr("inferredFallbackConvId"),
    "conv-gui-1",
    "reclassified subagent must clear poisoned anchor and immediately recover to primary GUI session"
  );

  // 6. On conversation switch, statsP arriving ahead of kvP must NOT flash kv-ctx-pct to 0%
  kvResponseMode = "valid";
  await vmEnv.evalExpr("refreshData(false)");
  await flushMicrotasks(6);
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "50.0%");

  kvResponseMode = "new_conv";
  holdNextKv = true;
  vmEnv.evalExpr(`maybeAdvanceStandaloneFallbackConversation(${JSON.stringify({
    enabled: true,
    sessions: [
      { conversationId: "conv-gui-1", convTitle: "Main GUI", phase: "IDLE", lastUserTurnTs: 10_000, isSubagent: false, isCliSession: false },
      { conversationId: "conv-gui-2", convTitle: "Second GUI", phase: "IDLE", lastUserTurnTs: 95_000, isSubagent: false, isCliSession: false }
    ],
    lastHostFocused: { conversationId: "conv-gui-2", ts: 95_000, title: "Second GUI" }
  })})`);
  await flushMicrotasks(6);
  assert.equal(vmEnv.evalExpr("inferredFallbackConvId"), "conv-gui-2");
  assert.equal(
    vmEnv.getEl("kv-ctx-pct").textContent,
    "50.0%",
    "statsP finishing ahead of kvP after conversation switch must NOT flash 0%"
  );
  assert.ok(typeof releaseDelayedKv === "function");
  releaseDelayedKv();
  await flushMicrotasks(8);
  assert.equal(vmEnv.getEl("kv-ctx-tokens").innerText, "150k / 512k");
  assert.equal(vmEnv.getEl("kv-ctx-pct").textContent, "29.3%");

  // 7. Server /api/cache-diag transient empty-file / missing-file grace preserves valid context within 15s
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-cache-grace-"));
  const prevDbPath = process.env.AGY_DART_DB_PATH;
  const testConvId = "conv-grace-test-1234";
  const txDir = path.join(tmpRoot, testConvId, ".system_generated", "logs");
  fs.mkdirSync(txDir, { recursive: true });
  const txPath = path.join(txDir, "transcript_full.jsonl");
  const nowIso = new Date().toISOString();
  const validLine = JSON.stringify({
    step_index: 1,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: nowIso,
    model: "gemini-4-neon-xhigh",
    input_tokens: 12000,
    cache_read_tokens: 188000,
    output_tokens: 400
  });
  fs.writeFileSync(txPath, `${validLine}\n`, "utf8");

  process.env.AGY_DART_DB_PATH = path.join(tmpRoot, "ctx.db");
  closeRuntimeStore();
  resetParsedDiagCache();
  try {
    const { ContextModeStore } = await import("../context/lib/store.js");
    const seedStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    seedStore.open();
    recordHookLeaseTransition(
      seedStore,
      "PreInvocation",
      { conversationId: testConvId, lastUserInput: "hello", invocationNum: 0 },
      { directConvId: testConvId, transcriptPath: txPath, nowMs: Date.now() }
    );
    seedStore.close();
    const routes = new Map();
    registerSidecarRoutes({
      api(route, handler, method) {
        routes.set(`${method}:${route}`, handler);
      }
    });
    const cacheDiagHandler = routes.get("POST:/api/cache-diag");

    const r1 = await cacheDiagHandler({ scope: "conversation", conversationId: testConvId });
    assert.equal(r1.ok, true);
    assert.equal(r1.transcriptFound, true);
    assert.equal(r1.currentContextTokens, 200000);

    // Transient 0-byte mid-write truncation must preserve 200k instead of dropping to 0 tok
    fs.writeFileSync(txPath, "", "utf8");
    const r2 = await cacheDiagHandler({ scope: "conversation", conversationId: testConvId });
    assert.equal(r2.ok, true);
    assert.equal(r2.transcriptFound, true);
    assert.equal(r2.currentContextTokens, 200000, "transient 0-byte file must serve grace-cached valid diag");

    // Transient missing file (atomic rename window) must also preserve 200k within grace window
    fs.unlinkSync(txPath);
    const r3 = await cacheDiagHandler({ scope: "conversation", conversationId: testConvId });
    assert.equal(r3.ok, true);
    assert.equal(r3.transcriptFound, true);
    assert.equal(r3.currentContextTokens, 200000, "transient missing file must serve grace-cached valid diag");

    // A genuinely brand-new conversation with no prior valid diag still reports 0 context
    const rFresh = await cacheDiagHandler({ scope: "conversation", conversationId: "conv-brand-new-empty-9999" });
    assert.equal(rFresh.ok, true);
    assert.equal(rFresh.transcriptFound, false);
    assert.equal(rFresh.currentContextTokens, 0);
  } finally {
    resetParsedDiagCache();
    closeRuntimeStore();
    if (prevDbPath === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDbPath;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("v1.13.0-14: pre-release edge fixes — concurrent open dedup, quick-copy failure feedback & lifecycle teardown state reset", async () => {
  // 1. Concurrent handlePopoutMutation('open') deduplicates in-flight launches to a single openWindowFn call
  let openCalls = 0;
  let releaseOpen = null;
  const openOpts = {
    platform: "win32",
    resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:43210/?popout=1", reused: false }),
    openWindowFn: async (url) => {
      openCalls += 1;
      await new Promise((r) => { releaseOpen = r; });
      return { ok: true, launched: true, focusedExisting: false, url, alwaysOnTop: true };
    }
  };
  const p1 = handlePopoutMutation({ action: "open", conversationId: "conv-dup-a" }, openOpts);
  const p2 = handlePopoutMutation({ action: "open", conversationId: "conv-dup-b" }, openOpts);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(openCalls, 1, "concurrent popout open calls must share the in-flight openWindowFn");
  assert.ok(typeof releaseOpen === "function");
  releaseOpen();
  const [res1, res2] = await Promise.all([p1, p2]);
  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(openCalls, 1);

  // 2. quickCopyPopoutHandoff flashes Copy Failed when /api/handoff returns empty/error on unchanged conversation
  const vmEnv = createPopoutDashboardVm({
    hasSidecar: false,
    locationSearch: "?popout=1",
    fetchImpl: async (url) => {
      if (url === "/api/popout") {
        return { ok: true, status: 200, async json() { return { ok: true, alwaysOnTop: true, alwaysOnTopSupported: true }; } };
      }
      if (url === "/api/watchdog") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              enabled: true,
              sessions: [{ conversationId: "conv-fail-test", convTitle: "Fail Chat", phase: "IDLE", lastUserTurnTs: 20_000, isSubagent: false }]
            };
          }
        };
      }
      if (url === "/api/handoff") {
        return { ok: false, status: 500, async json() { return { error: "handoff_unavailable" }; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });
  await flushMicrotasks(8);
  vmEnv.evalExpr("setLanguage('zh', false)");
  const failRes = await vmEnv.evalExpr("quickCopyPopoutHandoff('brief')");
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, "load_failed");
  assert.equal(vmEnv.getEl("popout-copy-brief-btn").textContent, "复制失败");

  // 3. teardownDashboardLifecycle resets popoutFeedbackTipKey, popoutFeedbackLabelKey & popoutQuickHandoffBusyKind
  vmEnv.evalExpr(`
    popoutFeedbackTipKey = 'popoutOpenTip';
    popoutFeedbackLabelKey = 'popoutOpenedLabel';
    popoutQuickHandoffBusyKind = 'prompt';
    teardownDashboardLifecycle();
  `);
  assert.equal(vmEnv.evalExpr("popoutFeedbackTipKey"), "");
  assert.equal(vmEnv.evalExpr("popoutFeedbackLabelKey"), "");
  assert.equal(vmEnv.evalExpr("popoutQuickHandoffBusyKind"), "");
});
