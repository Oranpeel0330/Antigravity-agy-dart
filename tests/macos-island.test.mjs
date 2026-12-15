import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  buildNativeIslandLaunchSpec,
  openPopoutCompanionWindow,
  POPOUT_ISLAND_MAC_SCRIPT,
  POPOUT_ISLAND_WIN_SCRIPT
} from "../sidecars/dashboard/popout-window.mjs";
import {
  attachIslandChild,
  clearIslandRestoreState,
  clearIslandSessionDismissed,
  handlePopoutMutation,
  isIslandSessionDismissed,
  readIslandRestoreState
} from "../sidecars/dashboard/server.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function makeFakeChild() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.unref = () => {};
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

async function withIsolatedRuntimeEnv(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mac-island-test-"));
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevHome = process.env.AGY_DART_HOME;
  process.env.AGY_DART_DB_PATH = path.join(tmpDir, "context.db");
  process.env.AGY_DART_HOME = tmpDir;
  try {
    clearIslandRestoreState();
    clearIslandSessionDismissed();
    return await fn(tmpDir);
  } finally {
    clearIslandRestoreState();
    clearIslandSessionDismissed();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevHome === undefined) delete process.env.AGY_DART_HOME;
    else process.env.AGY_DART_HOME = prevHome;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

function createFakeElement(id = "") {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  return {
    id,
    tagName: "DIV",
    title: "",
    textContent: "",
    innerText: "",
    value: "",
    disabled: false,
    open: false,
    scrollHeight: 244,
    style: {},
    dataset: {},
    classList: {
      add(...names) {
        for (const n of names) classes.add(n);
      },
      remove(...names) {
        for (const n of names) classes.delete(n);
      },
      contains(n) {
        return classes.has(n);
      },
      toggle(n, force) {
        if (force === undefined) {
          if (classes.has(n)) classes.delete(n);
          else classes.add(n);
        } else if (force) {
          classes.add(n);
        } else {
          classes.delete(n);
        }
      }
    },
    setAttribute(k, v) {
      attrs.set(String(k), String(v));
    },
    getAttribute(k) {
      return attrs.has(String(k)) ? attrs.get(String(k)) : null;
    },
    removeAttribute(k) {
      attrs.delete(String(k));
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = listeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(ev, payload = {}) {
      for (const fn of listeners.get(ev) || []) {
        fn(payload);
      }
    },
    getBoundingClientRect() {
      return { width: 348, height: this.scrollHeight };
    },
    contains() {
      return false;
    },
    focus() {},
    select() {},
    blur() {}
  };
}

function createDashboardVmSandbox({ search = "", bridgeMessages = null, fetchHandler = null } = {}) {
  const html = readDashboardHtml(REPO_ROOT);
  const themeInitMatch = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/);
  assert.ok(themeInitMatch, "dashboard HTML must contain data-theme-init script");
  const mainScriptMatch = html.match(/<script>\n([\s\S]*?)<\/script>/);
  assert.ok(mainScriptMatch, "dashboard HTML must contain combined main script");

  const elements = new Map();
  const ensureEl = (id) => {
    if (!elements.has(id)) elements.set(id, createFakeElement(id));
    return elements.get(id);
  };
  for (const id of [
    "island-capsule-bar",
    "island-capsule-dot",
    "island-capsule-pct",
    "island-capsule-fill",
    "island-capsule-ttl",
    "island-frameless-strip",
    "island-frameless-drag",
    "island-strip-dot",
    "island-frameless-title",
    "island-collapse-btn",
    "island-lock-btn",
    "island-pin-btn",
    "island-hostonly-btn",
    "island-quota-btn",
    "island-autolaunch-btn",
    "island-close-btn",
    "popout-pin-btn",
    "popout-quota-strip",
    "appearance-menu-fold",
    "theme-color-meta"
  ]) {
    ensureEl(id);
  }

  const rootEl = createFakeElement("html-root");
  const shellEl = createFakeElement("shell");
  shellEl.scrollHeight = 248;
  const bodyEl = createFakeElement("body");
  bodyEl.appendChild = () => {};
  bodyEl.removeChild = () => {};
  const headEl = createFakeElement("head");
  headEl.appendChild = () => {};

  const csrfMeta = createFakeElement("csrf-meta");
  csrfMeta.setAttribute("name", "agy-dart-token");
  csrfMeta.setAttribute("content", "test-csrf-token");

  const docListeners = new Map();
  const doc = {
    title: "",
    hidden: false,
    documentElement: rootEl,
    body: bodyEl,
    head: headEl,
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector(sel) {
      if (sel === ".shell") return shellEl;
      if (sel === 'meta[name="agy-dart-token"]') return csrfMeta;
      if (sel === 'meta[name="theme-color"]') return elements.get("theme-color-meta") || null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      const el = createFakeElement(`created-${tag}`);
      el.tagName = String(tag || "DIV").toUpperCase();
      return el;
    },
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(ev, payload = {}) {
      for (const fn of [...(docListeners.get(ev) || [])]) {
        fn(payload);
      }
    },
    execCommand() {
      return false;
    }
  };

  const storage = new Map();
  const localStorageObj = {
    getItem(k) {
      return storage.has(k) ? storage.get(k) : null;
    },
    setItem(k, v) {
      storage.set(String(k), String(v));
    },
    removeItem(k) {
      storage.delete(String(k));
    }
  };

  const activeTimers = new Set();
  const trackedSetTimeout = (fn, ms) => {
    const t = setTimeout(() => {
      activeTimers.delete(t);
      fn();
    }, ms);
    t.unref?.();
    activeTimers.add(t);
    return t;
  };
  const trackedClearTimeout = (t) => {
    activeTimers.delete(t);
    clearTimeout(t);
  };
  const trackedSetInterval = (fn, ms) => {
    const t = setInterval(fn, ms);
    t.unref?.();
    activeTimers.add(t);
    return t;
  };
  const trackedClearInterval = (t) => {
    activeTimers.delete(t);
    clearInterval(t);
  };

  const apiCalls = [];
  const defaultFetch = async (url, opts = {}) => {
    apiCalls.push({ url, opts });
    if (typeof fetchHandler === "function") {
      return fetchHandler(url, opts);
    }
    if (url === "/api/island-stream") {
      return { ok: false, status: 503, body: null };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          alwaysOnTop: true,
          alwaysOnTopSupported: true,
          showQuota: true,
          hostOnly: true,
          autoLaunch: false,
          prefsSeq: 1,
          focusSeq: 0
        };
      }
    };
  };

  const winListeners = new Map();
  const win = {
    location: { search, href: `http://127.0.0.1:43210/${search}` },
    navigator: { language: "zh-CN" },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = winListeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(ev, payload = {}) {
      for (const fn of [...(winListeners.get(ev) || [])]) {
        fn(payload);
      }
    },
    requestAnimationFrame: (fn) => trackedSetTimeout(fn, 0),
    closeCalled: false,
    close() {
      this.closeCalled = true;
    },
    ...(Array.isArray(bridgeMessages)
      ? {
          webkit: {
            messageHandlers: {
              agyIsland: {
                postMessage(msg) {
                  bridgeMessages.push(msg);
                }
              }
            }
          }
        }
      : {})
  };

  const ctx = {
    window: win,
    self: win,
    globalThis: null,
    document: doc,
    navigator: win.navigator,
    localStorage: localStorageObj,
    sessionStorage: localStorageObj,
    URLSearchParams,
    URL,
    Headers,
    AbortController,
    TextDecoder,
    fetch: defaultFetch,
    console: { log() {}, warn() {}, error() {} },
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    queueMicrotask,
    Promise,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakSet,
    JSON,
    RegExp,
    Error
  };
  ctx.globalThis = ctx;
  win.document = doc;
  win.localStorage = localStorageObj;

  vm.createContext(ctx);
  vm.runInContext(themeInitMatch[1], ctx, { filename: "theme-init.js" });
  vm.runInContext(mainScriptMatch[1], ctx, { filename: "dashboard-main.js" });

  return {
    ctx,
    win,
    doc,
    rootEl,
    shellEl,
    elements,
    apiCalls,
    cleanup() {
      try {
        ctx.teardownDashboardLifecycle?.();
      } catch {}
      for (const t of activeTimers) {
        clearTimeout(t);
        clearInterval(t);
      }
      activeTimers.clear();
    }
  };
}

test("popout-island-mac.js syntax, security boundaries, JXA 0-arg discipline, and open-source font compliance", () => {
  const src = fs.readFileSync(POPOUT_ISLAND_MAC_SCRIPT, "utf8");
  assert.doesNotThrow(() => new vm.Script(src, { filename: "popout-island-mac.js" }), "must parse cleanly as JS");

  for (const required of [
    "NSWindowStyleMaskBorderless",
    "NSWindowStyleMaskNonactivatingPanel",
    "WKWebView",
    "userContentController:didReceiveScriptMessage:",
    "webView:didStartProvisionalNavigation:",
    "webView:didReceiveServerRedirectForProvisionalNavigation:",
    "webView:didCommitNavigation:",
    "webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:",
    "enforceLoopbackOrigin",
    "isObjCNil",
    "NSWorkspaceDidActivateApplicationNotification",
    "setAcceptsMouseMovedEvents",
    "NSTrackingArea",
    "NSTrackingActiveAlways",
    "NSEvent.mouseLocation",
    "sel_registerName",
    "objc_msgSend",
    "evaluateJavaScript:completionHandler:",
    "mouseEntered:",
    "mouseExited:",
    "onPointerGuardTick:",
    "__agyIslandNativePointerEnter",
    "__agyIslandNativePointerLeave",
    "__agyIslandNativeHostHide",
    "performWindowDragWithEvent",
    "NSPasteboard",
    "flock",
    "kill",
    "parseLoopbackOrigin",
    "AGY_DART_ISLAND_URL",
    "AGY_DART_ISLAND_PIN",
    "AGY_DART_ISLAND_HOST_ONLY",
    "AGY_DART_ISLAND_PARENT_PID",
    "AGY_DART_ISLAND_LOG_PATH",
    "AGY_DART_ISLAND_LOCK_PATH",
    "AGY_DART_ISLAND_DEMO",
    "AGY_DART_ISLAND_SMOKE_EXIT_MS",
    "Source Han Sans CN"
  ]) {
    assert.ok(src.includes(required), `popout-island-mac.js must include '${required}'`);
  }

  // Must NOT pass WebKit protocol names to ObjC.registerSubclass (can throw Error -2700 in JXA)
  assert.equal(src.includes('protocols: ["WKScriptMessageHandler"'), false, "must omit WebKit protocols array in JXA registerSubclass");
  // Must refuse locking stdin/stdout/stderr (fd <= 2)
  assert.ok(src.includes("fd <= 2"), "must reject fd <= 2 from ObjC nil fileHandle fallback");

  // Must never rely on ObjC block callback delegate or direct evaluateJavaScriptCompletionHandler that triggers JXA JSOCForwardInvocation crash
  assert.equal(src.includes("decidePolicyForNavigationAction"), false, "must avoid JXA ObjC block callback trap");
  assert.equal(src.includes("evaluateJavaScriptCompletionHandler"), false, "must dispatch evaluateJavaScript:completionHandler: via objc_msgSend with NULL completionHandler");

  // Guard against accidental 0-arg ObjC method parentheses in JXA
  for (const badZeroArgCall of [
    "app.run()",
    "panel.orderFrontRegardless()",
    "panel.invalidateShadow()",
    "pb.clearContents()",
    "wv.stopLoading()",
    "fh.closeFile()",
    "pointerGuardTimer.invalidate()",
    "NSEvent.mouseLocation()"
  ]) {
    assert.equal(src.includes(badZeroArgCall), false, `must not invoke 0-arg ObjC method with () in JXA: ${badZeroArgCall}`);
  }

  // Guard against passing JS null to ObjC APIs in JXA (bridges as [NSNull null] instead of nil -> crashes at runtime)
  for (const badObjCNullPattern of [
    /loadHTMLStringBaseURL\([^)]*,\s*null\s*\)/,
    /evaluateJavaScriptCompletionHandler\([^)]*,\s*null\s*\)/,
    /addObserverSelectorNameObject\([\s\S]*?,\s*null\s*\)/,
    /initWithRectOptionsOwnerUserInfo\([\s\S]*?,\s*null\s*\)/,
    /scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats\([\s\S]*?,\s*null\s*,/,
    /orderOut\(\s*null\s*\)/,
    /attributesOfItemAtPathError\([^)]*,\s*null\s*\)/,
    /createDirectoryAtPathWithIntermediateDirectoriesAttributesError\([^)]*null/,
    /createFileAtPathContentsAttributes\([^)]*,\s*null\s*\)/
  ]) {
    assert.equal(
      badObjCNullPattern.test(src),
      false,
      `popout-island-mac.js must pass $() (ObjC nil) instead of JS null: ${badObjCNullPattern}`
    );
  }

  // Open-source font compliance: zero proprietary/system font names
  for (const forbiddenFont of [
    "PingFang",
    "SF Pro",
    "SF Mono",
    "Helvetica",
    "Arial",
    "Menlo",
    "Monaco",
    "Microsoft YaHei",
    "Segoe UI"
  ]) {
    assert.equal(src.includes(forbiddenFont), false, `must not reference proprietary font '${forbiddenFont}'`);
  }
});

test("openPopoutCompanionWindow on darwin injects theme/palette/lockPath without altering win32 URL contract", async () => {
  const macSpawns = [];
  const macRes = await openPopoutCompanionWindow("http://127.0.0.1:53123/?popout=1", {
    platform: "darwin",
    theme: "mocha",
    palette: "kairos",
    lang: "zh",
    apiToken: "mac-tok-123",
    alwaysOnTop: true,
    hostOnly: true,
    autoLaunch: true,
    parentPid: 9876,
    crashLogPath: "/tmp/agy-mac-crash.log",
    lockPath: "/tmp/agy-mac-custom.lock",
    existsSync: (p) => p === POPOUT_ISLAND_MAC_SCRIPT || p === "/usr/bin/osascript",
    spawnFn: (cmd, args, opts) => {
      macSpawns.push({ cmd, args, opts });
      const child = makeFakeChild();
      setImmediate(() => child.emit("spawn"));
      return child;
    }
  });
  assert.equal(macRes.ok, true);
  assert.equal(macRes.mode, "island");
  assert.equal(macRes.browser, "macos-wkwebview");
  assert.equal(macRes.alwaysOnTopSupported, true);
  assert.equal(macRes.alwaysOnTop, true);
  assert.equal(macSpawns.length, 1);
  const env = macSpawns[0].opts.env;
  assert.equal(env.AGY_DART_ISLAND_URL, "http://127.0.0.1:53123/?popout=1&frameless=1&lang=zh&theme=mocha&palette=kairos");
  assert.equal(env.AGY_DART_ISLAND_LOCK_PATH, "/tmp/agy-mac-custom.lock");
  assert.equal(env.AGY_DART_ISLAND_HOST_ONLY, "1");
  assert.equal(env.AGY_DART_ISLAND_AUTO_LAUNCH, "1");
  assert.equal(env.AGY_DART_ISLAND_PARENT_PID, "9876");
  assert.equal(env.AGY_DART_ISLAND_LOG_PATH, "/tmp/agy-mac-crash.log");

  // Default launch without explicit lockPath leaves AGY_DART_ISLAND_LOCK_PATH unset so macOS uses per-user NSTemporaryDirectory()
  const defaultLockSpawns = [];
  await openPopoutCompanionWindow("http://127.0.0.1:53123/?popout=1", {
    platform: "darwin",
    env: {},
    existsSync: (p) => p === POPOUT_ISLAND_MAC_SCRIPT || p === "/usr/bin/osascript",
    spawnFn: (cmd, args, opts) => {
      defaultLockSpawns.push({ cmd, args, opts });
      const child = makeFakeChild();
      setImmediate(() => child.emit("spawn"));
      return child;
    }
  });
  assert.equal(defaultLockSpawns[0].opts.env.AGY_DART_ISLAND_LOCK_PATH, undefined);

  // Traversal lock path is rejected cleanly
  const badLockSpawns = [];
  await openPopoutCompanionWindow("http://127.0.0.1:53123/?popout=1", {
    platform: "darwin",
    env: {},
    lockPath: "/tmp/../evil.lock",
    existsSync: (p) => p === POPOUT_ISLAND_MAC_SCRIPT || p === "/usr/bin/osascript",
    spawnFn: (cmd, args, opts) => {
      badLockSpawns.push({ cmd, args, opts });
      const child = makeFakeChild();
      setImmediate(() => child.emit("spawn"));
      return child;
    }
  });
  assert.equal(badLockSpawns[0].opts.env.AGY_DART_ISLAND_LOCK_PATH, undefined);

  // Linux still returns null from native island builder and falls back cleanly
  assert.equal(
    buildNativeIslandLaunchSpec("http://127.0.0.1:53123/?popout=1", { platform: "linux", existsSync: () => true }),
    null
  );

  // Windows WPF URL contract stays untouched
  const winSpawns = [];
  const psExe = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  await openPopoutCompanionWindow("http://127.0.0.1:53123/?popout=1", {
    platform: "win32",
    theme: "mocha",
    palette: "kairos",
    lang: "zh",
    allowNativeExe: false,
    env: { SystemRoot: "C:\\Windows" },
    existsSync: (p) => p === POPOUT_ISLAND_WIN_SCRIPT || p === psExe,
    spawnFn: (cmd, args, opts) => {
      winSpawns.push({ cmd, args, opts });
      const child = makeFakeChild();
      setImmediate(() => child.emit("spawn"));
      return child;
    }
  });
  assert.equal(winSpawns[0].opts.env.AGY_DART_ISLAND_URL, "http://127.0.0.1:53123/?popout=1&frameless=1&lang=zh");
});

test("frameless=1 dashboard mode drives capsule/expanded morph, native clipboard, SSE sync, and micro controls", async () => {
  const bridgeMessages = [];
  const sandbox = createDashboardVmSandbox({
    search: "?popout=1&frameless=1&lang=zh&theme=mocha&palette=kairos",
    bridgeMessages,
    fetchHandler: async (url, opts) => {
      if (url === "/api/island-stream") {
        return { ok: false, status: 503, body: null };
      }
      const body = opts?.body ? JSON.parse(opts.body) : {};
      if (url === "/api/popout" && body.action === "status") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              alwaysOnTop: true,
              alwaysOnTopSupported: true,
              showQuota: true,
              hostOnly: true,
              autoLaunch: false,
              prefsSeq: 2,
              focusSeq: 1
            };
          }
        };
      }
      if (url === "/api/popout" && body.action === "setAlwaysOnTop") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, alwaysOnTop: Boolean(body.enabled), alwaysOnTopSupported: true, pinned: Boolean(body.enabled) };
          }
        };
      }
      if (url === "/api/popout" && body.action === "setHostOnly") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, hostOnly: Boolean(body.enabled) };
          }
        };
      }
      if (url === "/api/popout" && body.action === "setShowQuota") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, showQuota: Boolean(body.enabled) };
          }
        };
      }
      if (url === "/api/popout" && body.action === "setAutoLaunch") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, autoLaunch: Boolean(body.enabled) };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });

  try {
    await new Promise((r) => setTimeout(r, 30));
    const { ctx, rootEl, elements } = sandbox;

    assert.equal(rootEl.getAttribute("data-popout"), "1");
    assert.equal(rootEl.getAttribute("data-frameless"), "1");
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    assert.equal(rootEl.getAttribute("data-theme"), "mocha");
    assert.equal(rootEl.getAttribute("data-palette"), "kairos");
    assert.equal(rootEl.getAttribute("lang"), "zh");

    // Initial collapsed capsule resize uses radius=0 for Borderlands chamfer palette
    const firstResize = bridgeMessages.find((m) => m.type === "resize");
    assert.ok(firstResize, "initial collapsed bounds must be posted to native bridge");
    assert.equal(firstResize.width, 276);
    assert.equal(firstResize.height, 36);
    assert.equal(firstResize.radius, 0);
    assert.equal(firstResize.expanded, false);

    // Expand + lock -> posts setLocked + expanded resize
    bridgeMessages.length = 0;
    ctx.expandFramelessIsland({ lock: true });
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");
    assert.ok(bridgeMessages.some((m) => m.type === "setLocked" && m.locked === true));
    const expResize = bridgeMessages.find((m) => m.type === "resize");
    assert.ok(expResize);
    assert.equal(expResize.width, 348);
    assert.equal(expResize.expanded, true);
    assert.ok(expResize.height >= 172 && expResize.height <= 460);

    // Non-forced collapse respects lock; forced collapse returns to capsule
    ctx.collapseFramelessIsland({ force: false });
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded", "locked island must not auto-collapse");
    ctx.collapseFramelessIsland({ force: true });
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");

    // Native clipboard takes precedence in frameless mode
    bridgeMessages.length = 0;
    const copied = await ctx.copyTextToClipboard("hello mac island");
    assert.equal(copied, true);
    assert.deepEqual({ ...bridgeMessages[0] }, { type: "copyText", text: "hello mac island" });

    // Micro controls toggle pin / hostOnly / showQuota / autoLaunch / close
    bridgeMessages.length = 0;
    await ctx.togglePopoutAlwaysOnTop();
    assert.ok(bridgeMessages.some((m) => m.type === "setPin" && m.enabled === false));

    bridgeMessages.length = 0;
    await ctx.toggleFramelessHostOnly();
    assert.ok(bridgeMessages.some((m) => m.type === "setHostOnly" && m.enabled === false));
    assert.equal(elements.get("island-hostonly-btn").getAttribute("data-active"), "0");

    await ctx.toggleFramelessShowQuota();
    assert.equal(elements.get("island-quota-btn").getAttribute("data-active"), "0");

    await ctx.toggleFramelessAutoLaunch();
    assert.equal(elements.get("island-autolaunch-btn").getAttribute("data-active"), "1");

    // Live SSE payload updates theme/palette/lang/pin/hostOnly/title and focusSeq triggers focus + expand
    bridgeMessages.length = 0;
    const beforeSetThemeCalls = sandbox.apiCalls.filter(
      (c) => c.url === "/api/popout" && c.opts?.body?.includes('"setTheme"')
    ).length;

    ctx.applyIslandStreamPayload({
      activeConversationTitle: "macOS Island Session",
      status: {
        alwaysOnTop: true,
        alwaysOnTopSupported: true,
        hostOnly: true,
        showQuota: true,
        autoLaunch: true,
        theme: "light",
        palette: "sakura",
        lang: "en",
        prefsSeq: 3,
        focusSeq: 2
      }
    });

    assert.equal(rootEl.getAttribute("data-theme"), "light");
    assert.equal(rootEl.getAttribute("data-palette"), "sakura");
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");
    assert.equal(elements.get("island-frameless-title").textContent, "macOS Island Session");
    assert.ok(bridgeMessages.some((m) => m.type === "setPin" && m.enabled === true));
    assert.ok(bridgeMessages.some((m) => m.type === "setHostOnly" && m.enabled === true));
    assert.ok(bridgeMessages.some((m) => m.type === "focus"));
    const sakuraResize = bridgeMessages.filter((m) => m.type === "resize").pop();
    assert.equal(sakuraResize.radius, 16, "non-comic expanded card must use 16px corner radius");

    const afterSetThemeCalls = sandbox.apiCalls.filter(
      (c) => c.url === "/api/popout" && c.opts?.body?.includes('"setTheme"')
    ).length;
    assert.equal(beforeSetThemeCalls, 0, "frameless startup must not emit unsolicited POST /api/popout setTheme");
    assert.equal(afterSetThemeCalls, 0, "SSE theme sync must not echo back POST /api/popout setTheme");

    // Empty or unknown palette in SSE payload must not reset active palette back to macaron
    ctx.applyIslandStreamPayload({
      status: { palette: "", theme: "", prefsSeq: 4, focusSeq: 2 }
    });
    assert.equal(rootEl.getAttribute("data-palette"), "sakura");
    assert.equal(rootEl.getAttribute("data-theme"), "light");

    // External <a> click is intercepted and forwarded to native openExternal bridge
    bridgeMessages.length = 0;
    let extPrevented = false;
    const extLink = createFakeElement("ext-link");
    extLink.tagName = "A";
    extLink.setAttribute("href", "https://github.com/zou172866/Antigravity-agy-dart");
    sandbox.doc.dispatch("click", {
      target: extLink,
      preventDefault() {
        extPrevented = true;
      }
    });
    assert.equal(extPrevented, true);
    assert.deepEqual({ ...bridgeMessages[0] }, { type: "openExternal", url: "https://github.com/zou172866/Antigravity-agy-dart" });

    // Close button posts native close message
    bridgeMessages.length = 0;
    ctx.closeFramelessIsland();
    assert.deepEqual({ ...bridgeMessages[0] }, { type: "close" });
  } finally {
    sandbox.cleanup();
  }
});

test("frameless capsule click expands unlocked and collapses via native leave, collapse button, Escape, and host hide without hover bounce", async () => {
  const html = readDashboardHtml(REPO_ROOT);
  assert.ok(html.includes('id="island-collapse-btn"'), "expanded strip must expose a dedicated collapse-to-island button");
  assert.ok(html.includes('ondblclick="handleFramelessDragDoubleClick(event)"'), "expanded drag bar must support double-click lock toggle");

  const bridgeMessages = [];
  const sandbox = createDashboardVmSandbox({
    search: "?popout=1&frameless=1&lang=zh&theme=light&palette=macaron",
    bridgeMessages
  });

  try {
    await new Promise((r) => setTimeout(r, 30));
    const { ctx, win, doc, rootEl, elements } = sandbox;

    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    assert.equal(elements.get("island-collapse-btn").title, "收起回灵动岛胶囊");
    assert.equal(typeof win.__agyIslandNativePointerEnter, "function");
    assert.equal(typeof win.__agyIslandNativePointerLeave, "function");
    assert.equal(typeof win.__agyIslandNativeHostHide, "function");

    // 1. Single-click capsule expands WITHOUT locking open (matches Windows Dynamic Island)
    bridgeMessages.length = 0;
    ctx.handleFramelessCapsuleClick({});
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "0");
    assert.equal(
      bridgeMessages.some((m) => m.type === "setLocked" && m.locked === true),
      false,
      "single-click on capsule must not hard-lock expanded mode"
    );
    const clickResize = bridgeMessages.find((m) => m.type === "resize");
    assert.ok(clickResize);
    assert.equal(clickResize.expanded, true);
    assert.equal(clickResize.locked, false);

    // 2. Native outside-pointer guard leave immediately collapses back to capsule
    bridgeMessages.length = 0;
    win.__agyIslandNativePointerLeave(true);
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    const collapseResize = bridgeMessages.find((m) => m.type === "resize");
    assert.ok(collapseResize);
    assert.equal(collapseResize.width, 276);
    assert.equal(collapseResize.height, 36);
    assert.equal(collapseResize.expanded, false);
    assert.equal(collapseResize.locked, false);

    // 3. Locked card ignores passive native leave, then manual collapse button unlocks + collapses + suppresses immediate hover bounce
    const appearanceFold = elements.get("appearance-menu-fold");
    appearanceFold.open = true;
    ctx.expandFramelessIsland({ lock: true });
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");
    win.__agyIslandNativePointerLeave(true);
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded", "locked island must ignore passive pointer leave");

    bridgeMessages.length = 0;
    ctx.collapseFramelessIsland({ force: true, suppressHoverUntilExit: true });
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    assert.equal(appearanceFold.open, false, "manual force collapse must close open appearance popover");
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "0");
    assert.ok(bridgeMessages.some((m) => m.type === "setLocked" && m.locked === false));

    // Stationary cursor right after clicking Collapse must not bounce open
    win.__agyIslandNativePointerEnter();
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed", "hover immediately after manual collapse must not bounce open");

    // Once pointer leaves and re-enters, hover-expand resumes immediately
    win.__agyIslandNativePointerLeave(false);
    win.__agyIslandNativePointerEnter();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded", "hover after pointer exit must re-expand");

    // Explicit click during post-collapse cooldown still expands immediately
    ctx.collapseFramelessIsland({ force: true, suppressHoverUntilExit: true });
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    ctx.handleFramelessCapsuleClick({});
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");

    // 4. Escape closes appearance popover first, then collapses back to Dynamic Island capsule
    appearanceFold.open = true;
    const esc1 = { key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    doc.dispatch("keydown", esc1);
    assert.equal(esc1.defaultPrevented, true);
    assert.equal(appearanceFold.open, false);
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");

    const esc2 = { key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    doc.dispatch("keydown", esc2);
    assert.equal(esc2.defaultPrevented, true);
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");

    // 5. Native host-hide collapses unlocked card without animation, but preserves locked card
    ctx.handleFramelessCapsuleClick({});
    bridgeMessages.length = 0;
    win.__agyIslandNativeHostHide();
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");
    const hostHideResize = bridgeMessages.find((m) => m.type === "resize");
    assert.ok(hostHideResize);
    assert.equal(hostHideResize.animate, false);

    ctx.expandFramelessIsland({ lock: true });
    win.__agyIslandNativeHostHide();
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");

    // 6. Unlocking via toggleFramelessIslandLock allows subsequent native pointer leave to collapse
    ctx.toggleFramelessIslandLock();
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "0");
    win.__agyIslandNativePointerLeave(true);
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");

    // 7. Double-clicking #island-frameless-drag toggles lock via mousedown(detail:2) without triggering startDrag or double-flipping on dblclick
    ctx.handleFramelessCapsuleClick({});
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded");
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "0");
    bridgeMessages.length = 0;
    let dblPrevented = false;
    ctx.handleFramelessDragMouseDown({
      button: 0,
      detail: 2,
      currentTarget: { id: "island-frameless-drag" },
      target: { id: "island-frameless-title" },
      preventDefault() { dblPrevented = true; }
    });
    assert.equal(dblPrevented, true);
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "1", "detail:2 mousedown on drag bar must lock card");
    assert.equal(bridgeMessages.some((m) => m.type === "startDrag"), false, "double-click mousedown must not invoke startDrag");
    assert.ok(bridgeMessages.some((m) => m.type === "setLocked" && m.locked === true));

    // Immediate native dblclick event right after detail:2 mousedown must not double-flip lock back off
    ctx.handleFramelessDragDoubleClick({});
    assert.equal(elements.get("island-lock-btn").getAttribute("data-active"), "1");

    // Single-click mousedown (detail:1) on drag bar still invokes startDrag
    bridgeMessages.length = 0;
    ctx.handleFramelessDragMouseDown({
      button: 0,
      detail: 1,
      currentTarget: { id: "island-frameless-drag" },
      target: { id: "island-frameless-title" }
    });
    assert.ok(bridgeMessages.some((m) => m.type === "startDrag"), "detail:1 mousedown on drag bar must invoke startDrag");

    // 8. Window blur auto-collapses unlocked card after 260ms, but preserves locked card
    win.dispatch("blur");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(rootEl.getAttribute("data-island-state"), "expanded", "locked island must ignore window blur");
    ctx.toggleFramelessIslandLock();
    win.dispatch("blur");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed", "unlocked island must auto-collapse after window blur");

    // 9. Teardown cleans up native window callbacks
    ctx.teardownDashboardLifecycle();
    assert.equal(win.__agyIslandNativePointerEnter, undefined);
    assert.equal(win.__agyIslandNativePointerLeave, undefined);
    assert.equal(win.__agyIslandNativeHostHide, undefined);
  } finally {
    sandbox.cleanup();
  }
});

test("startFramelessIslandStream parses chunked SSE events from /api/island-stream and applies focus/pin updates", async () => {
  const bridgeMessages = [];
  const encoder = new TextEncoder();
  const payloadStr = JSON.stringify({
    activeConversationTitle: "Chunked SSE Chat",
    status: {
      alwaysOnTop: false,
      alwaysOnTopSupported: true,
      hostOnly: false,
      showQuota: true,
      autoLaunch: true,
      theme: "mocha",
      palette: "candy",
      lang: "zh",
      prefsSeq: 9,
      focusSeq: 5
    }
  });
  const sseText = `: keepalive\n\ndata: ${payloadStr}\n\n`;
  const mid = Math.floor(sseText.length / 2);
  const chunks = [encoder.encode(sseText.slice(0, mid)), encoder.encode(sseText.slice(mid))];
  let streamRequests = 0;

  const sandbox = createDashboardVmSandbox({
    search: "?popout=1&frameless=1&lang=en&theme=light&palette=macaron",
    bridgeMessages,
    fetchHandler: async (url, opts) => {
      if (url === "/api/island-stream") {
        assert.equal(opts?.headers?.get?.("x-agy-dart-token"), "test-csrf-token");
        streamRequests += 1;
        if (streamRequests > 1) {
          return { ok: false, status: 503, body: null };
        }
        let idx = 0;
        return {
          ok: true,
          status: 200,
          body: {
            getReader() {
              return {
                async read() {
                  if (idx < chunks.length) {
                    return { done: false, value: chunks[idx++] };
                  }
                  return { done: true, value: undefined };
                }
              };
            }
          }
        };
      }
      const body = opts?.body ? JSON.parse(opts.body) : {};
      if (url === "/api/popout" && body.action === "status") {
        // Also proves SSE still starts even when initial status fetch fails transiently
        return { ok: false, status: 503, async json() { return { ok: false }; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });

  try {
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(streamRequests >= 1, true);
    assert.equal(sandbox.rootEl.getAttribute("data-theme"), "mocha");
    assert.equal(sandbox.rootEl.getAttribute("data-palette"), "candy");
    assert.equal(sandbox.rootEl.getAttribute("data-island-state"), "collapsed");
    assert.equal(sandbox.elements.get("island-frameless-title").textContent, "Chunked SSE Chat");
    assert.ok(bridgeMessages.some((m) => m.type === "setPin" && m.enabled === false));
    assert.ok(bridgeMessages.some((m) => m.type === "setHostOnly" && m.enabled === false));
    // Note: when initial status returned 503, first SSE frame seeds focusSeq=5; a subsequent focusSeq=6 expands and focuses
    bridgeMessages.length = 0;
    sandbox.ctx.applyIslandStreamPayload({
      status: { prefsSeq: 9, focusSeq: 6 }
    });
    assert.equal(sandbox.rootEl.getAttribute("data-island-state"), "expanded");
    assert.ok(bridgeMessages.some((m) => m.type === "focus"));
  } finally {
    sandbox.cleanup();
  }
});

test("regular ?popout=1 and main sidebar do not activate frameless mode or post native bridge messages", async () => {
  for (const search of ["?popout=1", ""]) {
    const bridgeMessages = [];
    const sandbox = createDashboardVmSandbox({ search, bridgeMessages });
    try {
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(sandbox.rootEl.getAttribute("data-frameless"), null);
      assert.equal(sandbox.ctx.isFramelessIslandMode(), false);
      assert.equal(bridgeMessages.length, 0);
    } finally {
      sandbox.cleanup();
    }
  }
});

test("server.mjs macOS island early-crash auto-falls back to browser companion while respecting exit 0, exit 11, and pinned island mode", async () => {
  await withIsolatedRuntimeEnv(async () => {
    const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const spawned = [];
    let macChild = null;
    let fakeNow = 10_000;

    // 1. Early crash (<5s, exit code 1) in auto mode -> falls back to Chrome --app=
    const openRes = await handlePopoutMutation(
      { action: "open", focusExisting: false, theme: "mocha", palette: "sakura", lang: "zh", alwaysOnTop: true },
      {
        resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54901/?popout=1", token: "mac-fb-tok", reused: false }),
        platform: "darwin",
        arch: "arm64",
        preferredBrowser: "auto",
        now: () => fakeNow,
        env: { HOME: "/Users/tester" },
        windowOptions: {
          existsSync: (p) => p === POPOUT_ISLAND_MAC_SCRIPT || p === "/usr/bin/osascript" || p === chromePath,
          prepareProfileFn: () => ({ ok: true }),
          spawnFn: (cmd, args) => {
            const c = makeFakeChild();
            spawned.push({ cmd, args, child: c });
            if (cmd === "/usr/bin/osascript") macChild = c;
            queueMicrotask(() => c.emit("spawn"));
            return c;
          }
        }
      }
    );
    assert.equal(openRes.ok, true);
    assert.equal(openRes.browser, "macos-wkwebview");
    assert.ok(macChild);

    fakeNow += 600;
    macChild.exitCode = 1;
    macChild.emit("exit", 1, null);
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(spawned.length, 2, "early macOS island crash must spawn browser fallback");
    assert.equal(spawned[1].cmd, chromePath);
    assert.equal(readIslandRestoreState({ nowMs: Date.now() }), null, "browser fallback clears island restore state");

    // 2. Clean user close (exit 0) -> marks dismissed, no fallback
    clearIslandSessionDismissed();
    let exit0FallbackCalls = 0;
    const exit0Child = makeFakeChild();
    attachIslandChild(
      exit0Child,
      { mode: "island", browser: "macos-wkwebview" },
      {
        now: () => 20_000,
        onEarlyCrashFallback: () => {
          exit0FallbackCalls += 1;
        }
      }
    );
    exit0Child.exitCode = 0;
    exit0Child.emit("exit", 0, null);
    await new Promise((r) => setImmediate(r));
    assert.equal(exit0FallbackCalls, 0);
    assert.equal(isIslandSessionDismissed(), true);

    // 3. Duplicate lock contention (exit 11) -> does NOT mark dismissed, no fallback
    clearIslandSessionDismissed();
    let exit11FallbackCalls = 0;
    const exit11Child = makeFakeChild();
    attachIslandChild(
      exit11Child,
      { mode: "island", browser: "macos-wkwebview" },
      {
        now: () => 30_000,
        onEarlyCrashFallback: () => {
          exit11FallbackCalls += 1;
        }
      }
    );
    exit11Child.exitCode = 11;
    exit11Child.emit("exit", 11, null);
    await new Promise((r) => setImmediate(r));
    assert.equal(exit11FallbackCalls, 0);
    assert.equal(isIslandSessionDismissed(), false);

    // 4. Pinned preferredBrowser="island" early crash does NOT spawn browser fallback
    clearIslandSessionDismissed();
    const pinnedSpawns = [];
    let pinnedMacChild = null;
    let pinnedNow = 40_000;
    await handlePopoutMutation(
      { action: "open", focusExisting: false, theme: "light", palette: "macaron", lang: "en", alwaysOnTop: true },
      {
        resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54902/?popout=1", token: "mac-pin-tok", reused: false }),
        platform: "darwin",
        arch: "arm64",
        preferredBrowser: "island",
        now: () => pinnedNow,
        env: { HOME: "/Users/tester" },
        windowOptions: {
          existsSync: (p) => p === POPOUT_ISLAND_MAC_SCRIPT || p === "/usr/bin/osascript" || p === chromePath,
          spawnFn: (cmd, args) => {
            const c = makeFakeChild();
            pinnedSpawns.push({ cmd, args });
            if (cmd === "/usr/bin/osascript") pinnedMacChild = c;
            queueMicrotask(() => c.emit("spawn"));
            return c;
          }
        }
      }
    );
    pinnedNow += 400;
    pinnedMacChild.exitCode = 1;
    pinnedMacChild.emit("exit", 1, null);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(pinnedSpawns.length, 1, "pinned island mode must not fall back to browser");
    assert.equal(isIslandSessionDismissed(), true);
  });
});

test("macOS frameless island collapsed capsule computes context percentage from currentContextTokens and windowTokens", async () => {
  const sandbox = createDashboardVmSandbox({
    search: "?popout=1&frameless=1&lang=zh&theme=dark&palette=obsidian"
  });

  try {
    await new Promise((r) => setTimeout(r, 30));
    const { ctx, rootEl, elements } = sandbox;
    const pctEl = elements.get("island-capsule-pct");
    const fillEl = elements.get("island-capsule-fill");
    const dotEl = elements.get("island-capsule-dot");
    const ttlEl = elements.get("island-capsule-ttl");

    assert.equal(rootEl.getAttribute("data-island-state"), "collapsed");

    // Realistic /api/cache-diag payload without a precomputed contextPercent field + live TTL
    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 4,
      currentContextTokens: 74000,
      modelProfile: { windowTokens: 200000 },
      watermark: "ok",
      lastPlannerAt: new Date(Date.now() - 30_000).toISOString(),
      cacheTtlSec: 300
    });
    assert.equal(pctEl.textContent, "37%");
    assert.equal(fillEl.style.width, "37.0%");
    assert.equal(fillEl.getAttribute("data-level"), "ok");
    assert.equal(dotEl.getAttribute("data-level"), "ok");
    assert.notEqual(ttlEl.textContent, "就绪", "active TTL should render countdown on capsule");

    // Empty-string explicit contextPercent must not coerce to 0% and shadow derived token percentage
    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 4,
      contextPercent: "",
      currentContextTokens: 74000,
      modelProfile: { windowTokens: 200000 },
      watermark: "ok"
    });
    assert.equal(pctEl.textContent, "37%");

    // Null currentContextTokens must not coerce to 0% when no explicit percentage exists
    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 4,
      currentContextTokens: null,
      modelProfile: { windowTokens: 200000 },
      watermark: "ok"
    });
    assert.equal(pctEl.textContent, "--%");
    assert.equal(fillEl.style.width, "0.0%");

    // Switching from active TTL to low-token usage (<4000 tok) clears stale TTL countdown
    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 8,
      currentContextTokens: 140000,
      watermark: "warn",
      lastPlannerAt: new Date(Date.now() - 30_000).toISOString(),
      cacheTtlSec: 300
    });
    assert.equal(pctEl.textContent, "70%");
    assert.equal(fillEl.style.width, "70.0%");
    assert.equal(fillEl.getAttribute("data-level"), "warn");
    assert.notEqual(ttlEl.textContent, "就绪");

    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 1,
      currentContextTokens: 2000,
      modelProfile: { windowTokens: 200000 },
      watermark: "ok",
      lastPlannerAt: new Date(Date.now() - 30_000).toISOString(),
      cacheTtlSec: 300
    });
    assert.equal(pctEl.textContent, "1%");
    assert.equal(ttlEl.textContent, "就绪", "low-token switch must clear stale TTL countdown");

    // Critical level + clamping above 100% + active TTL before switching to empty conversation
    ctx.renderKvCacheCard({
      transcriptFound: true,
      turnsWithUsage: 12,
      currentContextTokens: 1200000,
      modelProfile: { windowTokens: 1000000 },
      watermark: "critical",
      lastPlannerAt: new Date(Date.now() - 30_000).toISOString(),
      cacheTtlSec: 300
    });
    assert.equal(pctEl.textContent, "100%");
    assert.equal(fillEl.style.width, "100.0%");
    assert.equal(fillEl.getAttribute("data-level"), "critical");
    assert.notEqual(ttlEl.textContent, "就绪");

    // Missing usage falls back cleanly to --%, 0% fill, and Ready TTL (no stale countdown)
    ctx.renderKvCacheCard({
      transcriptFound: false,
      turnsWithUsage: 0,
      currentContextTokens: 0,
      modelProfile: { windowTokens: 200000 },
      watermark: "ok"
    });
    assert.equal(pctEl.textContent, "--%");
    assert.equal(fillEl.style.width, "0.0%");
    assert.equal(fillEl.getAttribute("data-level"), "ok");
    assert.equal(ttlEl.textContent, "就绪", "empty conversation switch must clear stale TTL countdown");
  } finally {
    sandbox.cleanup();
  }
});
