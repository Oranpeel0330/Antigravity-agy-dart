import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { RELEASES_URL } from "../sidecars/dashboard/version-check.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

function createDashboardVersionHarness({ initialLatest = "1.20.2", refreshedLatest = "1.20.4" } = {}) {
  const htmlSource = readDashboardHtml();
  const scriptBlocks = [...htmlSource.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  const mainUiScript = scriptBlocks[scriptBlocks.length - 1][1];

  const elements = new Map();
  let scrolledBanner = false;
  let focusedUpdateBtn = false;
  const makeEl = (id) => ({
    id,
    value: id === "cutoff-select" ? "46080" : "",
    innerText: "",
    textContent: "",
    innerHTML: "",
    className: "",
    title: "",
    href: "",
    hidden: id === "version-update-banner" || id === "version-update",
    disabled: false,
    style: {},
    dataset: {},
    options: id === "cutoff-select" ? [{ value: "0" }, { value: "46080" }] : [],
    classList: {
      _s: new Set(id === "version-update-banner" || id === "version-update" || id === "star-milestone-banner" ? ["hidden"] : []),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    },
    getAttribute(attr) {
      return attr === "content" ? "vm-csrf" : "";
    },
    scrollIntoView() {
      if (id === "version-update-banner") scrolledBanner = true;
    },
    focus() {
      if (id === "version-update") focusedUpdateBtn = true;
    }
  });
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };

  const apiCalls = [];
  let servedLatest = initialLatest;
  let updateHandler = () => ({ ok: false, status: "error", reason: "releaseChanged" });
  const scheduledCallbacks = [];

  const sandbox = {
    window: { location: { search: "", reload() {} }, addEventListener() {}, sidecar: null },
    document: {
      title: "",
      hidden: false,
      documentElement: { lang: "zh" },
      getElementById: getEl,
      querySelector: () => getEl("meta-csrf"),
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    navigator: { language: "zh-CN" },
    localStorage: { getItem: (k) => (k === "agyDartLang" ? "zh" : ""), setItem: () => {} },
    URLSearchParams,
    Headers,
    Intl,
    fetch: async (urlPath, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      apiCalls.push({ urlPath, method: opts.method || "GET", body });
      const mk = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });
      if (urlPath === "/api/version") {
        if (body.fresh) servedLatest = refreshedLatest;
        return mk({
          ok: true,
          status: "update",
          currentVersion: "1.20.1",
          latestVersion: servedLatest,
          releaseTag: `v${servedLatest}`,
          releaseUrl: `${RELEASES_URL}/tag/v${servedLatest}`
        });
      }
      if (urlPath === "/api/update") {
        return mk(updateHandler(body));
      }
      if (urlPath === "/api/stats") {
        return mk({
          version: "1.20.1",
          isPaused: false,
          cutoffBytes: 46080,
          exemptCategories: [],
          starPrompt: { state: "dismissed", shouldShow: false }
        });
      }
      return mk({ status: "HEALTHY", ok: true, recentEvents: [], recentSources: [] });
    },
    alert: () => {},
    confirm: () => true,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn, ms) => {
      scheduledCallbacks.push({ fn, ms });
      return scheduledCallbacks.length;
    },
    clearTimeout: () => {},
    console: { log() {}, warn() {}, error() {} }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${mainUiScript}\nglobalThis.__uiTest = { checkForUpdates, handleVersionButtonClick, handleVersionUpdateClick, setLanguage };`,
    sandbox
  );

  return {
    sandbox,
    getEl,
    apiCalls,
    scheduledCallbacks,
    setUpdateHandler(fn) {
      updateHandler = fn;
    },
    getFocusState: () => ({ scrolledBanner, focusedUpdateBtn })
  };
}

test("v1.20.4: releaseChanged clears stale target, restores Check Update button, and Retry fresh-rechecks to latest", async () => {
  const h = createDashboardVersionHarness({ initialLatest: "1.20.2", refreshedLatest: "1.20.4" });
  h.sandbox.__uiTest.setLanguage("zh", false);

  // Initial auto-check discovers 1.20.2
  const autoTimer = h.scheduledCallbacks.find((c) => c.ms === 600);
  assert.ok(autoTimer);
  await autoTimer.fn();
  assert.equal(h.getEl("version-check-btn").classList.contains("has-update"), true);
  assert.ok(h.getEl("version-check-label").textContent.includes("1.20.2"));

  // Click update -> server reports releaseChanged (1.20.4 shipped meanwhile)
  h.setUpdateHandler((body) => {
    assert.equal(body.version, "1.20.2");
    return { ok: false, status: "error", reason: "releaseChanged" };
  });
  await h.sandbox.__uiTest.handleVersionUpdateClick();

  // Topbar button must revert to Check Update immediately (no dead-end "发现 v1.20.2")
  assert.equal(h.getEl("version-update-banner").dataset.state, "error");
  assert.equal(h.getEl("version-check-btn").classList.contains("has-update"), false);
  assert.equal(h.getEl("version-check-dot").hidden, true);
  assert.equal(h.getEl("version-check-label").textContent, "检查更新");

  // Clicking Retry inside error banner must fresh-recheck /api/version instead of re-posting stale 1.20.2
  const updateCountBeforeRetry = h.apiCalls.filter((c) => c.urlPath === "/api/update").length;
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(
    h.apiCalls.filter((c) => c.urlPath === "/api/update").length,
    updateCountBeforeRetry,
    "Retry after releaseChanged must NOT re-submit stale /api/update"
  );
  const lastVerCall = [...h.apiCalls].reverse().find((c) => c.urlPath === "/api/version");
  assert.equal(lastVerCall?.body?.mode, "manual");
  assert.equal(lastVerCall?.body?.fresh, true);
  assert.equal(h.getEl("version-update-banner").dataset.state, "available");
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.4"));

  // Now clicking Update submits 1.20.4 and succeeds
  h.setUpdateHandler((body) => {
    assert.equal(body.version, "1.20.4");
    return { ok: true, status: "updated", version: "1.20.4" };
  });
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.getEl("version-update-banner").dataset.state, "updated");
  assert.equal(h.getEl("dashboard-version").textContent, "v1.20.4");
});

test("v1.20.4: clicking topbar version button after any update error triggers fresh /api/version recheck", async () => {
  const h = createDashboardVersionHarness({ initialLatest: "1.20.2", refreshedLatest: "1.20.4" });
  const autoTimer = h.scheduledCallbacks.find((c) => c.ms === 600);
  await autoTimer.fn();

  // Transient error keeps target available for banner Retry, but topbar button still allows fresh re-check
  h.setUpdateHandler(() => ({ ok: false, status: "error", reason: "locked", diagnostics: { restored: true } }));
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.getEl("version-update-banner").dataset.state, "error");

  const verCallsBefore = h.apiCalls.filter((c) => c.urlPath === "/api/version").length;
  await h.sandbox.__uiTest.handleVersionButtonClick();
  const verCallsAfter = h.apiCalls.filter((c) => c.urlPath === "/api/version");
  assert.equal(verCallsAfter.length, verCallsBefore + 1);
  assert.equal(verCallsAfter[verCallsAfter.length - 1].body?.fresh, true);
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.4"));
});
