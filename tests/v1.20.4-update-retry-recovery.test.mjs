import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { RELEASES_URL } from "../sidecars/dashboard/version-check.mjs";
import { createPluginUpdater } from "../sidecars/dashboard/version-update.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

function createDashboardVersionHarness({ initialLatest = "1.20.2", refreshedLatest = "1.20.5" } = {}) {
  const htmlSource = readDashboardHtml();
  const scriptBlocks = [...htmlSource.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  const mainUiScript = scriptBlocks[scriptBlocks.length - 1][1];

  const elements = new Map();
  const makeEl = (id) => ({
    id,
    value: id === "cutoff-select" ? "46080" : "",
    innerText: "",
    textContent: "",
    innerHTML: "",
    className: "",
    title: "",
    href: "",
    open: false,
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
    scrollIntoView() {},
    focus() {}
  });
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };

  const storage = new Map([["agyDartLang", "zh"]]);
  const apiCalls = [];
  let versionCallCount = 0;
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
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : ""),
      setItem: (k, v) => { storage.set(k, String(v)); }
    },
    URLSearchParams,
    Headers,
    Intl,
    fetch: async (urlPath, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      apiCalls.push({ urlPath, method: opts.method || "GET", body });
      const mk = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });
      if (urlPath === "/api/version") {
        versionCallCount += 1;
        const servedLatest = versionCallCount === 1 ? initialLatest : refreshedLatest;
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
    `${mainUiScript}\nglobalThis.__uiTest = { checkForUpdates, handleVersionButtonClick, handleVersionUpdateClick, setUpdateSource, setLanguage, dismissVersionBanner };`,
    sandbox
  );

  return {
    sandbox,
    getEl,
    apiCalls,
    scheduledCallbacks,
    setUpdateHandler(fn) {
      updateHandler = fn;
    }
  };
}

test("v1.20.5: topbar Check Update is permanent, skips unsolicited 600ms auto-check, and always runs fresh live check", async () => {
  const h = createDashboardVersionHarness({ initialLatest: "1.20.2", refreshedLatest: "1.20.5" });
  h.sandbox.__uiTest.setLanguage("zh", false);

  assert.equal(h.scheduledCallbacks.some((c) => c.ms === 600), false, "Must not schedule unsolicited 600ms auto check");

  // First click checks live -> discovers 1.20.2 while keeping Check Update label intact
  await h.sandbox.__uiTest.handleVersionButtonClick();
  assert.equal(h.getEl("version-check-btn").classList.contains("has-update"), true);
  assert.equal(h.getEl("version-check-label").textContent, "检查更新");
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.2"));

  // Second click directly runs another fresh live check -> immediately updates banner to 1.20.5
  await h.sandbox.__uiTest.handleVersionButtonClick();
  const verCalls = h.apiCalls.filter((c) => c.urlPath === "/api/version");
  assert.equal(verCalls.length, 2);
  assert.equal(verCalls[0].body.fresh, true);
  assert.equal(verCalls[1].body.fresh, true);
  assert.equal(h.getEl("version-check-label").textContent, "检查更新");
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.5"));
});

test("v1.20.5: releaseChanged with latestRelease refreshes banner in-place to newer version for one-click confirmation", async () => {
  const h = createDashboardVersionHarness({ initialLatest: "1.20.2", refreshedLatest: "1.20.5" });
  h.sandbox.__uiTest.setLanguage("zh", false);

  await h.sandbox.__uiTest.handleVersionButtonClick();
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.2"));

  // Update attempt hits releaseChanged carrying refreshed latestRelease=1.20.5
  h.setUpdateHandler((body) => {
    assert.equal(body.version, "1.20.2");
    return {
      ok: false,
      status: "error",
      reason: "releaseChanged",
      diagnostics: { step: "verify-release" },
      latestRelease: {
        currentVersion: "1.20.1",
        latestVersion: "1.20.5",
        releaseTag: "v1.20.5",
        releaseUrl: `${RELEASES_URL}/tag/v1.20.5`
      }
    };
  });
  await h.sandbox.__uiTest.handleVersionUpdateClick();

  // Banner refreshes directly to state=available for 1.20.5 with confirmation hint (no error dead-end)
  assert.equal(h.getEl("version-update-banner").dataset.state, "available");
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.5"));
  assert.ok(h.getEl("version-detail-text").textContent.includes("1.20.5"));
  assert.equal(h.getEl("version-update").textContent, "立即更新");

  // One more click on Update Now submits 1.20.5 and completes upgrade
  h.setUpdateHandler((body) => {
    assert.equal(body.version, "1.20.5");
    return { ok: true, status: "updated", version: "1.20.5" };
  });
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.getEl("version-update-banner").dataset.state, "updated");
  assert.equal(h.getEl("dashboard-version").textContent, "v1.20.5");
});

test("v1.20.5: releaseChanged handles alreadyCurrent and legacy fallback cleanly; switching update source rechecks only when banner is active", async () => {
  const h = createDashboardVersionHarness({ initialLatest: "1.20.2", refreshedLatest: "1.20.5" });
  h.sandbox.__uiTest.setLanguage("zh", false);

  // Switching source before opening banner stays silent (no unsolicited fetch)
  h.sandbox.__uiTest.setUpdateSource("official");
  assert.equal(h.apiCalls.filter((c) => c.urlPath === "/api/version").length, 0);

  // Open banner -> switching source triggers fresh check with new source
  await h.sandbox.__uiTest.handleVersionButtonClick();
  assert.equal(h.apiCalls.filter((c) => c.urlPath === "/api/version").length, 1);
  h.sandbox.__uiTest.setUpdateSource("cn");
  await new Promise((r) => setTimeout(r, 10));
  const verAfterSwitch = h.apiCalls.filter((c) => c.urlPath === "/api/version");
  assert.equal(verAfterSwitch.length, 2);
  assert.equal(verAfterSwitch[1].body.source, "cn");
  assert.equal(verAfterSwitch[1].body.fresh, true);

  // releaseChanged with alreadyCurrent transitions cleanly to current state
  h.setUpdateHandler(() => ({
    ok: false,
    status: "error",
    reason: "releaseChanged",
    alreadyCurrent: true,
    currentVersion: "1.20.5"
  }));
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.getEl("version-update-banner").dataset.state, "current");
  assert.ok(h.getEl("version-status-text").textContent.includes("1.20.5"));

  // Legacy plain releaseChanged (without latestRelease/alreadyCurrent) clears stale target and Retry runs fresh check
  await h.sandbox.__uiTest.handleVersionButtonClick();
  h.setUpdateHandler(() => ({ ok: false, status: "error", reason: "releaseChanged" }));
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.getEl("version-update-banner").dataset.state, "error");
  assert.equal(h.getEl("version-check-btn").classList.contains("has-update"), false);
  const verCountBeforeRetry = h.apiCalls.filter((c) => c.urlPath === "/api/version").length;
  await h.sandbox.__uiTest.handleVersionUpdateClick();
  assert.equal(h.apiCalls.filter((c) => c.urlPath === "/api/version").length, verCountBeforeRetry + 1);
});

test("v1.20.5: backend createPluginUpdater attaches latestRelease / alreadyCurrent on verify-release releaseChanged", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1205-rc-"));
  try {
    const pluginsDir = path.join(tmpDir, "plugins");
    const installedRoot = path.join(pluginsDir, "agy-dart");
    const sidecarDir = path.join(installedRoot, "sidecars", "dashboard");
    fs.mkdirSync(sidecarDir, { recursive: true });
    fs.writeFileSync(path.join(installedRoot, "plugin.json"), JSON.stringify({ name: "agy-dart", version: "1.20.1" }));
    fs.writeFileSync(path.join(sidecarDir, "sidecar.json"), JSON.stringify({ name: "dashboard" }));

    // 1. Newer release available -> attaches latestRelease
    const updaterNewer = createPluginUpdater({
      sidecarDirectory: sidecarDir,
      pluginsDirectory: pluginsDir,
      userConfigPath: path.join(tmpDir, "cfg.json"),
      checkVersion: async () => ({
        ok: true,
        status: "update",
        currentVersion: "1.20.1",
        latestVersion: "1.20.5",
        releaseTag: "v1.20.5",
        releaseUrl: `${RELEASES_URL}/tag/v1.20.5`,
        publishedAt: "2026-12-06T06:00:00Z"
      })
    });
    const resNewer = await updaterNewer("1.20.2");
    assert.equal(resNewer.ok, false);
    assert.equal(resNewer.reason, "releaseChanged");
    assert.equal(resNewer.latestRelease?.latestVersion, "1.20.5");
    assert.equal(resNewer.latestRelease?.releaseTag, "v1.20.5");
    assert.equal(resNewer.latestRelease?.currentVersion, "1.20.1");

    // 2. Already up-to-date -> attaches alreadyCurrent: true
    const updaterCurrent = createPluginUpdater({
      sidecarDirectory: sidecarDir,
      pluginsDirectory: pluginsDir,
      userConfigPath: path.join(tmpDir, "cfg.json"),
      checkVersion: async () => ({
        ok: true,
        status: "current",
        currentVersion: "1.20.1",
        latestVersion: "1.20.1",
        releaseTag: "v1.20.1",
        releaseUrl: `${RELEASES_URL}/tag/v1.20.1`
      })
    });
    const resCurrent = await updaterCurrent("1.20.2");
    assert.equal(resCurrent.ok, false);
    assert.equal(resCurrent.reason, "releaseChanged");
    assert.equal(resCurrent.alreadyCurrent, true);
    assert.equal(resCurrent.currentVersion, "1.20.1");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
