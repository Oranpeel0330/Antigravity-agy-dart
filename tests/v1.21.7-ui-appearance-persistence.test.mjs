import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { fetchDashboardHtml, readDashboardHtml } from "./helpers/dashboard-html.mjs";
import {
  ContextModeStore,
  UI_APPEARANCE_META_KEY,
  UI_PALETTES,
  UI_THEME_MODES,
  normalizeUiAppearancePref
} from "../context/lib/store.js";
import {
  attachIslandChild,
  buildSidecarRootPageResponse,
  closeRuntimeStore,
  createStandaloneServer,
  getIslandStatePayload,
  handlePopoutMutation,
  POPOUT_ROUTE
} from "../sidecars/dashboard/server.mjs";

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function withIsolatedRuntimeEnv(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-appearance-rt-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const prevEnv = {
    AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH,
    AGY_DART_DISABLE_LIVENESS_GUARD: process.env.AGY_DART_DISABLE_LIVENESS_GUARD,
    AGY_DART_TEST_SUPPRESS_POPOUT: process.env.AGY_DART_TEST_SUPPRESS_POPOUT
  };
  closeRuntimeStore();
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  process.env.AGY_DART_DISABLE_LIVENESS_GUARD = "1";
  process.env.AGY_DART_TEST_SUPPRESS_POPOUT = "1";
  try {
    return await fn({ tmpDir, dbPath, cfgPath });
  } finally {
    closeRuntimeStore();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function makeEl(id, initialClasses = []) {
  const classes = new Set(initialClasses);
  const attrs = new Map();
  return {
    id,
    textContent: "",
    innerText: "",
    innerHTML: "",
    title: "",
    value: "",
    open: false,
    hidden: false,
    options: [],
    dataset: {},
    style: {},
    classList: {
      add(...cs) {
        for (const c of cs) classes.add(c);
      },
      remove(...cs) {
        for (const c of cs) classes.delete(c);
      },
      contains(c) {
        return classes.has(c);
      }
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    appendChild() {},
    contains() {
      return false;
    }
  };
}

function runHeadInitOnHtml(html, { localStorageMap = {}, prefersDark = false, search = "" } = {}) {
  const headInitMatch = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i);
  assert.ok(headInitMatch, "HTML must include <script data-theme-init>");
  const htmlTagMatch = html.match(/<html\b([^>]*)>/i);
  assert.ok(htmlTagMatch, "HTML must include <html> tag");

  const attrs = new Map();
  for (const m of htmlTagMatch[1].matchAll(/([a-zA-Z0-9_-]+)="([^"]*)"/g)) {
    attrs.set(m[1], m[2]);
  }
  const metaEl = makeEl("theme-color-meta");
  metaEl.setAttribute("content", "#F4F4F0");
  const root = {
    dataset: {},
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null)
  };
  const ctx = {
    URLSearchParams,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(localStorageMap, k) ? localStorageMap[k] : null)
    },
    window: { location: { search }, matchMedia: () => ({ matches: prefersDark }) },
    document: {
      documentElement: root,
      getElementById: (id) => (id === "theme-color-meta" ? metaEl : null),
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? metaEl : null)
    }
  };
  vm.createContext(ctx);
  vm.runInContext(headInitMatch[1], ctx);
  return {
    themeMode: root.dataset.themeMode,
    theme: attrs.get("data-theme"),
    palette: attrs.get("data-palette"),
    savedThemeMode: attrs.get("data-saved-theme-mode") || null,
    savedPalette: attrs.get("data-saved-palette") || null,
    themeColor: metaEl.getAttribute("content")
  };
}

function createAppearanceDashboardVm({
  ssrThemeMode = "",
  ssrPalette = "",
  initialStorage = {},
  prefersDark = false,
  locationSearch = "",
  fetchImpl = null
} = {}) {
  const html = readDashboardHtml();
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const storage = new Map(Object.entries(initialStorage));
  const docElAttrs = new Map();
  if (ssrThemeMode) docElAttrs.set("data-saved-theme-mode", ssrThemeMode);
  if (ssrPalette) docElAttrs.set("data-saved-palette", ssrPalette);
  const docEl = {
    lang: "en",
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute: (k, v) => docElAttrs.set(k, String(v)),
    getAttribute: (k) => (docElAttrs.has(k) ? docElAttrs.get(k) : null),
    removeAttribute: (k) => docElAttrs.delete(k)
  };
  const metaEl = makeEl("theme-color-meta");
  metaEl.setAttribute("content", "#F4F4F0");
  const els = new Map([
    ["theme-color-meta", metaEl],
    ["theme-toggle-btn", makeEl("theme-toggle-btn")],
    ["theme-icon-auto", makeEl("theme-icon-auto")],
    ["theme-icon-light", makeEl("theme-icon-light", ["hidden"])],
    ["theme-icon-mocha", makeEl("theme-icon-mocha", ["hidden"])],
    ["appearance-menu-btn", makeEl("appearance-menu-btn")],
    ["appearance-menu-fold", makeEl("appearance-menu-fold")],
    ["palette-toggle-btn", makeEl("palette-toggle-btn", ["is-macaron"])],
    ["kv-turns-legend", makeEl("kv-turns-legend")],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")]
  ]);
  for (const pal of UI_PALETTES) {
    els.set(`palette-icon-${pal}`, makeEl(`palette-icon-${pal}`, pal === "macaron" ? [] : ["hidden"]));
    els.set(`appearance-palette-${pal}`, makeEl(`appearance-palette-${pal}`));
  }
  for (const m of UI_THEME_MODES) {
    els.set(`appearance-theme-${m}`, makeEl(`appearance-theme-${m}`));
  }

  const fetchCalls = [];
  const defaultFetch = async (url, opts = {}) => {
    let body = null;
    try {
      body = opts.body ? JSON.parse(opts.body) : null;
    } catch {}
    fetchCalls.push({ url, opts, body });
    if (typeof fetchImpl === "function") {
      return fetchImpl(url, opts, body);
    }
    if (url === "/api/watchdog/action" && body?.action === "setUiAppearance") {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          uiAppearance: {
            themeMode: body.themeMode || "auto",
            palette: body.palette || "macaron",
            source: "sqlite"
          }
        })
      };
    }
    if (url === "/api/popout") {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return new Promise(() => {});
  };

  let currentPrefersDark = Boolean(prefersDark);
  let schemeChangeListener = null;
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
    Map,
    Set,
    RegExp,
    Error,
    URL,
    URLSearchParams,
    Headers,
    Promise,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: defaultFetch,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    navigator: { language: "en-US", clipboard: { writeText: async () => {} } },
    document: {
      hidden: false,
      title: "",
      documentElement: docEl,
      getElementById: (id) => els.get(id) || null,
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? metaEl : null),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    window: {
      innerWidth: 820,
      innerHeight: 900,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:49152", pathname: "/", search: locationSearch },
      matchMedia: (q) => ({
        get matches() {
          return q.includes("dark") ? currentPrefersDark : false;
        },
        addEventListener: (ev, fn) => {
          if (ev === "change") schemeChangeListener = fn;
        },
        removeEventListener: () => {}
      }),
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  return {
    sandbox,
    storage,
    docEl,
    docElAttrs,
    metaEl,
    fetchCalls,
    triggerSchemeChange: (nextDark) => {
      currentPrefersDark = Boolean(nextDark);
      if (typeof schemeChangeListener === "function") schemeChangeListener({ matches: currentPrefersDark });
    },
    evalExpr: (expr) => vm.runInContext(expr, sandbox)
  };
}

test("1. Store persists ui:appearance across reopen, clearSessionOverrides, and ctx_purge(all)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-appearance-store-"));
  const dbPath = path.join(tmpDir, "context.db");
  try {
    assert.deepEqual(normalizeUiAppearancePref(null), { themeMode: "auto", palette: "macaron" });
    assert.deepEqual(normalizeUiAppearancePref("{bad json"), { themeMode: "auto", palette: "macaron" });
    assert.deepEqual(normalizeUiAppearancePref({ themeMode: "MOCHA", palette: "SAKURA" }), {
      themeMode: "mocha",
      palette: "sakura"
    });
    assert.deepEqual(normalizeUiAppearancePref({ themeMode: "neon", palette: "retro" }), {
      themeMode: "auto",
      palette: "macaron"
    });

    const store1 = new ContextModeStore(dbPath);
    try {
      assert.deepEqual(store1.getUiAppearancePref(), {
        themeMode: "auto",
        palette: "macaron",
        source: "default"
      });

      const saved1 = store1.setUiAppearancePref({ palette: "kairos" });
      assert.deepEqual(saved1, { themeMode: "auto", palette: "kairos", source: "sqlite" });

      const saved2 = store1.setUiAppearancePref({ themeMode: "mocha" });
      assert.deepEqual(saved2, { themeMode: "mocha", palette: "kairos", source: "sqlite" });

      assert.equal(store1.getMeta(UI_APPEARANCE_META_KEY, ""), JSON.stringify({ themeMode: "mocha", palette: "kairos" }));

      // Must survive session override clears and full lifetime purge
      store1.clearSessionOverrides();
      store1.purge({ scope: "all", vacuum: false });
      assert.deepEqual(store1.getUiAppearancePref(), {
        themeMode: "mocha",
        palette: "kairos",
        source: "sqlite"
      });
    } finally {
      store1.close();
    }

    // Reopen fresh store instance (simulating restart / plugin update)
    const store2 = new ContextModeStore(dbPath);
    try {
      assert.deepEqual(store2.getUiAppearancePref(), {
        themeMode: "mocha",
        palette: "kairos",
        source: "sqlite"
      });
    } finally {
      store2.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("2. Theme & palette survive plugin reopen / update restart on a brand-new ephemeral port with empty localStorage (zero FOUC)", async () => {
  await withIsolatedRuntimeEnv(async () => {
    // --- Session 1 on ephemeral port A ---
    const server1 = createStandaloneServer({ safetyRemotePollMs: 0 });
    let port1 = 0;
    try {
      const bound1 = await listenEphemeral(server1);
      port1 = bound1.port;

      const html1 = await fetchDashboardHtml(bound1.baseUrl);
      const token1 = html1.match(/<meta name="agy-dart-token" content="([^"]+)"/)[1];
      const headers1 = { "Content-Type": "application/json", "X-Agy-Dart-Token": token1 };

      // Fresh DB: no SSR data-saved-* attributes yet
      const init1 = runHeadInitOnHtml(html1, { localStorageMap: {}, prefersDark: false });
      assert.equal(init1.savedThemeMode, null);
      assert.equal(init1.savedPalette, null);
      assert.equal(init1.palette, "macaron");
      assert.equal(init1.theme, "light");

      // Validation rejects invalid setUiAppearance payloads
      const badEmpty = await fetch(`${bound1.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers: headers1,
        body: JSON.stringify({ action: "setUiAppearance" })
      });
      assert.equal(badEmpty.status, 400);

      const badTheme = await fetch(`${bound1.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers: headers1,
        body: JSON.stringify({ action: "setUiAppearance", themeMode: "neon" })
      });
      assert.equal(badTheme.status, 400);

      const badPalette = await fetch(`${bound1.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers: headers1,
        body: JSON.stringify({ action: "setUiAppearance", palette: "retro" })
      });
      assert.equal(badPalette.status, 400);

      // Save mocha + sakura via dashboard action
      const saveRes = await fetch(`${bound1.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers: headers1,
        body: JSON.stringify({
          action: "setUiAppearance",
          themeMode: "mocha",
          palette: "sakura",
          effectiveTheme: "mocha"
        })
      });
      assert.equal(saveRes.status, 200);
      const saveJson = await saveRes.json();
      assert.equal(saveJson.ok, true);
      assert.deepEqual(saveJson.uiAppearance, { themeMode: "mocha", palette: "sakura", source: "sqlite" });
      assert.deepEqual(saveJson.status.uiAppearance, { themeMode: "mocha", palette: "sakura", source: "sqlite" });
    } finally {
      await new Promise((resolve) => server1.close(resolve));
    }

    // Simulate full sidecar restart / post-update respawn (clears all in-memory state, binds new port)
    closeRuntimeStore();

    // --- Session 2 on brand-new ephemeral port B ---
    const server2 = createStandaloneServer({ safetyRemotePollMs: 0 });
    try {
      const bound2 = await listenEphemeral(server2);
      assert.notEqual(bound2.port, port1, "Restarted server should bind a fresh ephemeral port");

      const html2 = await fetchDashboardHtml(bound2.baseUrl);
      const token2 = html2.match(/<meta name="agy-dart-token" content="([^"]+)"/)[1];
      const headers2 = { "Content-Type": "application/json", "X-Agy-Dart-Token": token2 };

      // Zero-FOUC SSR injects saved mocha + sakura even when new origin has completely empty localStorage
      const init2 = runHeadInitOnHtml(html2, { localStorageMap: {}, prefersDark: false });
      assert.equal(init2.savedThemeMode, "mocha");
      assert.equal(init2.savedPalette, "sakura");
      assert.equal(init2.themeMode, "mocha");
      assert.equal(init2.theme, "mocha");
      assert.equal(init2.palette, "sakura");
      assert.equal(init2.themeColor, "#1A0E14");

      // SidecarApp root response also carries the same SSR attributes
      const sidecarHtml = buildSidecarRootPageResponse(null, "tok-sidecar-2");
      assert.match(sidecarHtml, /data-saved-theme-mode="mocha"/);
      assert.match(sidecarHtml, /data-saved-palette="sakura"/);

      // /api/watchdog, /api/popout status, and island snapshot all reflect persisted preference immediately
      const wdRes = await fetch(`${bound2.baseUrl}/api/watchdog`, {
        method: "POST",
        headers: headers2,
        body: JSON.stringify({})
      });
      assert.equal(wdRes.status, 200);
      const wdJson = await wdRes.json();
      assert.deepEqual(wdJson.uiAppearance, { themeMode: "mocha", palette: "sakura", source: "sqlite" });

      const popRes = await fetch(`${bound2.baseUrl}${POPOUT_ROUTE}`, {
        method: "POST",
        headers: headers2,
        body: JSON.stringify({ action: "status" })
      });
      assert.equal(popRes.status, 200);
      const popJson = await popRes.json();
      assert.equal(popJson.theme, "mocha");
      assert.equal(popJson.palette, "sakura");

      const islandSnap = getIslandStatePayload({});
      assert.equal(islandSnap.status.theme, "mocha");
      assert.equal(islandSnap.status.palette, "sakura");

      // Switch to auto + kairos, restart again, verify auto resolves dynamically to OS scheme
      const saveAuto = await fetch(`${bound2.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers: headers2,
        body: JSON.stringify({
          action: "setUiAppearance",
          themeMode: "auto",
          palette: "kairos",
          effectiveTheme: "light"
        })
      });
      assert.equal(saveAuto.status, 200);
    } finally {
      await new Promise((resolve) => server2.close(resolve));
    }

    closeRuntimeStore();
    const server3 = createStandaloneServer({ safetyRemotePollMs: 0 });
    try {
      const bound3 = await listenEphemeral(server3);
      const html3 = await fetchDashboardHtml(bound3.baseUrl);
      const autoLight = runHeadInitOnHtml(html3, { localStorageMap: {}, prefersDark: false });
      assert.deepEqual(
        { themeMode: autoLight.themeMode, theme: autoLight.theme, palette: autoLight.palette },
        { themeMode: "auto", theme: "light", palette: "kairos" }
      );
      const autoDark = runHeadInitOnHtml(html3, { localStorageMap: {}, prefersDark: true });
      assert.deepEqual(
        { themeMode: autoDark.themeMode, theme: autoDark.theme, palette: autoDark.palette },
        { themeMode: "auto", theme: "mocha", palette: "kairos" }
      );
    } finally {
      await new Promise((resolve) => server3.close(resolve));
    }
  });
});

test("3. Auto mode is not clobbered by dashboard setTheme echo, while direct Dynamic Island setTheme persists to SQLite", async () => {
  await withIsolatedRuntimeEnv(async () => {
    const server = createStandaloneServer({ safetyRemotePollMs: 0 });
    try {
      const bound = await listenEphemeral(server);
      const html = await fetchDashboardHtml(bound.baseUrl);
      const token = html.match(/<meta name="agy-dart-token" content="([^"]+)"/)[1];
      const headers = { "Content-Type": "application/json", "X-Agy-Dart-Token": token };

      // Attach a live Dynamic Island child so setTheme takes the live-island path
      const fakeChild = Object.assign(new EventEmitter(), { exitCode: null, killed: false, kill() {} });
      attachIslandChild(fakeChild, { mode: "island", browser: "native-island-win" });

      // Dashboard user is in auto mode (OS dark -> mocha) and picks pandora palette:
      // fires setUiAppearance(auto, pandora, effectiveTheme=mocha) + companion setTheme(mocha, pandora)
      const setAppRes = await fetch(`${bound.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "setUiAppearance",
          themeMode: "auto",
          palette: "pandora",
          effectiveTheme: "mocha"
        })
      });
      assert.equal(setAppRes.status, 200);

      const echoThemeRes = await fetch(`${bound.baseUrl}${POPOUT_ROUTE}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "setTheme", theme: "mocha", palette: "pandora" })
      });
      assert.equal(echoThemeRes.status, 200);

      // Verify SQLite still holds themeMode='auto' (not overwritten to 'mocha')
      const wdAfterEcho = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(wdAfterEcho.uiAppearance, {
        themeMode: "auto",
        palette: "pandora",
        source: "sqlite"
      });

      // Now simulate user picking a different palette directly from the Dynamic Island (same theme mocha -> unit00)
      const islandPalRes = await handlePopoutMutation(
        { action: "setTheme", theme: "mocha", palette: "unit00" },
        { now: () => Date.now() + 5000 }
      );
      assert.equal(islandPalRes.ok, true);

      const wdAfterIslandPal = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(wdAfterIslandPal.uiAppearance, {
        themeMode: "auto",
        palette: "unit00",
        source: "sqlite"
      });

      // Now simulate user explicitly switching Light mode in the Dynamic Island
      const islandModeRes = await handlePopoutMutation(
        { action: "setTheme", theme: "light", palette: "unit00" },
        { now: () => Date.now() + 5000 }
      );
      assert.equal(islandModeRes.ok, true);

      const wdAfterIslandMode = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(wdAfterIslandMode.uiAppearance, {
        themeMode: "light",
        palette: "unit00",
        source: "sqlite"
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

test("4. Frontend VM hydrates SSR silently, syncs user changes, accepts external server updates without echo, and migrates legacy localStorage once", async () => {
  // 4a. SSR hydration with empty localStorage: silent startup + localStorage mirror
  const ssrVm = createAppearanceDashboardVm({
    ssrThemeMode: "mocha",
    ssrPalette: "echo3",
    initialStorage: {}
  });
  await flushMicrotasks();

  assert.equal(ssrVm.docEl.dataset.themeMode, "mocha");
  assert.equal(ssrVm.docEl.getAttribute("data-theme"), "mocha");
  assert.equal(ssrVm.docEl.getAttribute("data-palette"), "echo3");
  assert.equal(ssrVm.storage.get("agy-dart-ui-theme"), "mocha");
  assert.equal(ssrVm.storage.get("agy-dart-ui-palette"), "echo3");
  assert.equal(
    ssrVm.fetchCalls.filter((c) => c.body?.action === "setUiAppearance" || c.body?.action === "setTheme").length,
    0,
    "SSR hydration on startup must not emit unsolicited setUiAppearance or setTheme"
  );

  // User changes palette & theme mode -> persists via setUiAppearance + updates data-saved-* attributes
  ssrVm.evalExpr("selectPaletteMode('kairos');");
  await flushMicrotasks();
  const appearanceCalls = () => ssrVm.fetchCalls.filter((c) => c.url === "/api/watchdog/action" && c.body?.action === "setUiAppearance");
  assert.equal(appearanceCalls().length, 1);
  assert.deepEqual(appearanceCalls()[0].body, {
    action: "setUiAppearance",
    themeMode: "mocha",
    palette: "kairos",
    effectiveTheme: "mocha"
  });
  assert.equal(ssrVm.docEl.getAttribute("data-saved-palette"), "kairos");
  assert.equal(ssrVm.docEl.getAttribute("data-saved-theme-mode"), "mocha");

  // Resetting to auto persists themeMode='auto'
  ssrVm.evalExpr("resetThemeAuto();");
  await flushMicrotasks();
  assert.equal(appearanceCalls().length, 2);
  assert.equal(appearanceCalls()[1].body.themeMode, "auto");
  assert.equal(appearanceCalls()[1].body.palette, "kairos");

  // External update via watchdog payload (e.g. switched in Dynamic Island) hydrates without echoing back
  const beforeCount = appearanceCalls().length;
  const beforeSetThemeCount = ssrVm.fetchCalls.filter((c) => c.body?.action === "setTheme").length;
  ssrVm.evalExpr(
    "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'light', palette: 'sakura', source: 'sqlite' } });"
  );
  await flushMicrotasks();
  assert.equal(ssrVm.docEl.dataset.themeMode, "light");
  assert.equal(ssrVm.docEl.getAttribute("data-palette"), "sakura");
  assert.equal(ssrVm.storage.get("agy-dart-ui-theme"), "light");
  assert.equal(ssrVm.storage.get("agy-dart-ui-palette"), "sakura");
  assert.equal(ssrVm.docEl.getAttribute("data-saved-theme-mode"), "light");
  assert.equal(ssrVm.docEl.getAttribute("data-saved-palette"), "sakura");
  assert.equal(appearanceCalls().length, beforeCount, "Server payload hydration must not echo setUiAppearance");
  assert.equal(
    ssrVm.fetchCalls.filter((c) => c.body?.action === "setTheme").length,
    beforeSetThemeCount,
    "Server payload hydration must not echo setTheme"
  );
  ssrVm.evalExpr("teardownDashboardLifecycle();");

  // 4b. Legacy localStorage migration: migrates once when server still reports source='default'
  const legacyVm = createAppearanceDashboardVm({
    initialStorage: {
      "agy-dart-ui-theme": "mocha",
      "agy-dart-ui-palette": "pandora"
    }
  });
  await flushMicrotasks();
  const legacyCalls = () => legacyVm.fetchCalls.filter((c) => c.body?.action === "setUiAppearance");
  assert.equal(legacyCalls().length, 0);

  legacyVm.evalExpr(
    "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'auto', palette: 'macaron', source: 'default' } });"
  );
  await flushMicrotasks();
  assert.equal(legacyCalls().length, 1, "Legacy localStorage appearance must auto-migrate once to SQLite");
  assert.deepEqual(legacyCalls()[0].body, {
    action: "setUiAppearance",
    themeMode: "mocha",
    palette: "pandora",
    effectiveTheme: "mocha"
  });

  // Subsequent default payload does not re-trigger migration
  legacyVm.evalExpr(
    "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'auto', palette: 'macaron', source: 'default' } });"
  );
  await flushMicrotasks();
  assert.equal(legacyCalls().length, 1);
  legacyVm.evalExpr("teardownDashboardLifecycle();");

  // 4c. Clean fresh default VM receiving source='default' stays completely silent
  const freshVm = createAppearanceDashboardVm();
  await flushMicrotasks();
  freshVm.evalExpr(
    "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'auto', palette: 'macaron', source: 'default' } });"
  );
  await flushMicrotasks();
  assert.equal(
    freshVm.fetchCalls.filter((c) => c.body?.action === "setUiAppearance").length,
    0,
    "Fresh default state must not send unsolicited setUiAppearance"
  );
  freshVm.evalExpr("teardownDashboardLifecycle();");

  // 4d. In-flight setUiAppearance prevents stale watchdog poll from reverting optimistic choice
  let resolveInFlight = null;
  const raceVm = createAppearanceDashboardVm({
    ssrThemeMode: "light",
    ssrPalette: "macaron",
    fetchImpl: (url, _opts, body) => {
      if (url === "/api/watchdog/action" && body?.action === "setUiAppearance") {
        return new Promise((resolve) => {
          resolveInFlight = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                uiAppearance: { themeMode: body.themeMode, palette: body.palette, source: "sqlite" }
              })
            });
        });
      }
      if (url === "/api/popout") return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      return new Promise(() => {});
    }
  });
  await flushMicrotasks();
  raceVm.evalExpr("selectPaletteMode('candy');");
  assert.equal(raceVm.docEl.getAttribute("data-palette"), "candy");
  // Stale watchdog response with old macaron arrives while setUiAppearance is still in flight
  raceVm.evalExpr(
    "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'light', palette: 'macaron', source: 'sqlite' } });"
  );
  assert.equal(
    raceVm.docEl.getAttribute("data-palette"),
    "candy",
    "Stale watchdog poll must not revert in-flight user palette selection"
  );
  assert.ok(typeof resolveInFlight === "function");
  resolveInFlight();
  await flushMicrotasks();
  assert.equal(raceVm.docEl.getAttribute("data-palette"), "candy");
  raceVm.evalExpr("teardownDashboardLifecycle();");
});

test("5. Auto mode survives OS matchMedia flips and dark-OS re-selection with a live Dynamic Island, and preserves island_launch_prefs alwaysOnTop", async () => {
  await withIsolatedRuntimeEnv(async ({ dbPath }) => {
    const server = createStandaloneServer({ safetyRemotePollMs: 0 });
    try {
      const bound = await listenEphemeral(server);
      const html = await fetchDashboardHtml(bound.baseUrl);
      const token = html.match(/<meta name="agy-dart-token" content="([^"]+)"/)[1];
      const headers = { "Content-Type": "application/json", "X-Agy-Dart-Token": token };

      // 5a. setUiAppearance before any island opens updates island_launch_prefs while keeping alwaysOnTop=true
      const preIslandSave = await fetch(`${bound.baseUrl}/api/watchdog/action`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "setUiAppearance",
          themeMode: "auto",
          palette: "sakura",
          effectiveTheme: "light"
        })
      });
      assert.equal(preIslandSave.status, 200);
      const inspectStore = new ContextModeStore(dbPath);
      try {
        const launchRaw = inspectStore.getMeta("island_launch_prefs", "");
        assert.ok(launchRaw, "setUiAppearance should keep island_launch_prefs synced");
        const launchPrefs = JSON.parse(launchRaw);
        assert.equal(launchPrefs.palette, "sakura");
        assert.equal(launchPrefs.theme, "light");
        assert.equal(launchPrefs.alwaysOnTop, true, "island_launch_prefs must preserve default alwaysOnTop=true");
      } finally {
        inspectStore.close();
      }

      // Attach live Dynamic Island child
      const fakeChild = Object.assign(new EventEmitter(), { exitCode: null, killed: false, kill() {} });
      attachIslandChild(fakeChild, { mode: "island", browser: "native-island-win" });

      // Wire dashboard VM directly to the live server (sequentialized queue to model real network delivery)
      const pendingReqs = [];
      const liveFetch = (url, opts) => {
        if (url === "/api/watchdog/action" || url === POPOUT_ROUTE) {
          const p = fetch(`${bound.baseUrl}${url}`, {
            method: "POST",
            headers,
            body: opts.body
          });
          pendingReqs.push(p);
          return p;
        }
        return new Promise(() => {});
      };

      // 5b. OS matchMedia flip light -> dark -> light under auto mode + live island must NOT clobber themeMode='auto'
      const vmAuto = createAppearanceDashboardVm({
        ssrThemeMode: "auto",
        ssrPalette: "sakura",
        prefersDark: false,
        fetchImpl: liveFetch
      });
      await flushMicrotasks();

      vmAuto.triggerSchemeChange(true);
      await Promise.all(pendingReqs.splice(0));
      await flushMicrotasks();

      const wdAfterDark = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(
        wdAfterDark.uiAppearance,
        { themeMode: "auto", palette: "sakura", source: "sqlite" },
        "OS switch to dark while in auto mode must keep SQLite themeMode='auto'"
      );
      const popAfterDark = await (
        await fetch(`${bound.baseUrl}${POPOUT_ROUTE}`, { method: "POST", headers, body: JSON.stringify({ action: "status" }) })
      ).json();
      assert.equal(popAfterDark.theme, "mocha", "Live island effective theme must follow OS dark switch");

      vmAuto.triggerSchemeChange(false);
      await Promise.all(pendingReqs.splice(0));
      await flushMicrotasks();

      const wdAfterLight = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(
        wdAfterLight.uiAppearance,
        { themeMode: "auto", palette: "sakura", source: "sqlite" },
        "OS switch back to light while in auto mode must keep SQLite themeMode='auto'"
      );
      vmAuto.evalExpr("teardownDashboardLifecycle();");

      // 5c. Dark OS under auto mode: after initial watchdog hydration, re-clicking Auto or current palette must NOT clobber themeMode='auto'
      const vmDarkAuto = createAppearanceDashboardVm({
        ssrThemeMode: "auto",
        ssrPalette: "sakura",
        prefersDark: true,
        fetchImpl: liveFetch
      });
      await flushMicrotasks();
      vmDarkAuto.evalExpr(
        "renderWatchdogCard({ enabled: true, sessions: [], alertingSessions: [], uiAppearance: { themeMode: 'auto', palette: 'sakura', source: 'sqlite' } });"
      );
      await flushMicrotasks();

      vmDarkAuto.evalExpr("selectThemeMode('auto');");
      await Promise.all(pendingReqs.splice(0));
      await flushMicrotasks();

      const wdAfterReclickAuto = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(
        wdAfterReclickAuto.uiAppearance,
        { themeMode: "auto", palette: "sakura", source: "sqlite" },
        "Re-clicking Auto on dark OS after initial poll must keep SQLite themeMode='auto'"
      );

      vmDarkAuto.evalExpr("selectPaletteMode('sakura');");
      await Promise.all(pendingReqs.splice(0));
      await flushMicrotasks();

      const wdAfterReclickPal = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(
        wdAfterReclickPal.uiAppearance,
        { themeMode: "auto", palette: "sakura", source: "sqlite" },
        "Re-clicking current palette on dark OS under auto mode must keep SQLite themeMode='auto'"
      );
      vmDarkAuto.evalExpr("teardownDashboardLifecycle();");

      // 5d. Backward clock skew in setTheme must not be misclassified as a dashboard echo
      const skewRes = await handlePopoutMutation(
        { action: "setTheme", theme: "light", palette: "unit00" },
        { now: () => 1000 }
      );
      assert.equal(skewRes.ok, true);
      const wdAfterSkew = await (
        await fetch(`${bound.baseUrl}/api/watchdog`, { method: "POST", headers, body: JSON.stringify({}) })
      ).json();
      assert.deepEqual(wdAfterSkew.uiAppearance, {
        themeMode: "light",
        palette: "unit00",
        source: "sqlite"
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
