import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const HTML_PATH = path.join(ROOT, "sidecars", "dashboard", "index.html");

const MOCHA_OFFICIAL_HEX = new Set([
  "#11111b", // Crust
  "#181825", // Mantle
  "#1e1e2e", // Base
  "#313244", // Surface0
  "#45475a", // Surface1
  "#585b70", // Surface2
  "#6c7086", // Overlay0
  "#7f849c", // Overlay1
  "#9399b2", // Overlay2
  "#a6adc8", // Subtext0
  "#bac2de", // Subtext1
  "#cdd6f4", // Text
  "#cba6f7", // Mauve
  "#b4befe", // Lavender
  "#89b4fa", // Blue
  "#89dceb", // Sky
  "#74c7ec", // Sapphire
  "#94e2d5", // Teal
  "#a6e3a1", // Green
  "#f9e2af", // Yellow
  "#fab387", // Peach
  "#f38ba8", // Red
  "#eba0ac", // Maroon
  "#f5c2e7", // Pink
  "#f2cdcd", // Flamingo
  "#f5e0dc"  // Rosewater
]);

const MOCHA_ALLOWED_HEX = new Set([
  "#09090f", // Deep canvas (-2 stops below Crust, Mocha 240deg hue)
  "#0d0d15", // Deep inset (-1 stop below Crust, Mocha 240deg hue)
  ...MOCHA_OFFICIAL_HEX
]);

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
      return attrs.get(k) || "";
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
    appendChild() {}
  };
}

test("1. Catppuccin Mocha CSS block uses official Mocha palette, valid/used tokens, and proper responsive cascade order", () => {
  const html = readDashboardHtml();
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
  assert.ok(styleMatch, "Dashboard must contain an inline <style> block");
  const css = styleMatch[1];

  const mochaBlockMatch = css.match(/(?::root|html)?\[data-theme="mocha"\]\s*\{([\s\S]*?)\}/);
  assert.ok(mochaBlockMatch, 'CSS must define [data-theme="mocha"] token overrides');
  const mochaBlock = mochaBlockMatch[1];

  assert.match(mochaBlock, /color-scheme:\s*dark;/, "Mocha theme must declare color-scheme: dark");
  assert.match(mochaBlock, /--bg-panel:\s*#11111b;/, "Mocha card panel must map to Crust (#11111b)");
  assert.match(mochaBlock, /--bg-subtle:\s*#181825;/, "Mocha control surface must map to Mantle (#181825)");
  assert.match(mochaBlock, /--bg-hover:\s*#1e1e2e;/, "Mocha hover surface must map to Base (#1e1e2e)");
  assert.match(mochaBlock, /--accent:\s*#cba6f7;/, "Mocha accent must map to Mauve (#cba6f7)");
  assert.match(mochaBlock, /--accent-fg:\s*#(?:11111b|1e1e2e);/, "Mocha accent foreground must use Crust or Base for readability");

  // Verify every hex literal in the Mocha block belongs to the Mocha palette + deep canvas extension
  const hexes = mochaBlock.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.ok(hexes.length >= 20, "Mocha theme block should define palette tokens");
  for (const hex of hexes) {
    assert.ok(
      MOCHA_ALLOWED_HEX.has(hex.toLowerCase()),
      `Unexpected hex color in Mocha block: ${hex}`
    );
  }

  // Ensure every custom property referenced via var(--...) in CSS is defined in :root, and none in :root go unused
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, "CSS must define :root tokens");
  const definedVars = new Set([...rootMatch[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  const referencedVars = [...css.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  for (const v of referencedVars) {
    assert.ok(definedVars.has(v), `CSS variable ${v} is referenced but not defined in :root`);
  }
  const allReferencedInHtml = new Set([...html.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)].map((m) => m[1]));
  for (const v of definedVars) {
    assert.ok(allReferencedInHtml.has(v), `CSS variable ${v} in :root is unused`);
  }
  const mochaDefinedVars = [...mochaBlock.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]);
  for (const v of mochaDefinedVars) {
    assert.ok(definedVars.has(v), `Mocha CSS variable ${v} is not defined in :root`);
  }

  // Verify narrow-screen @media (max-width: 390px) comes AFTER base .star-banner / details.accordion-band rules
  const starBaseIdx = css.indexOf(".star-banner {");
  const accBaseIdx = css.indexOf("details.accordion-band {");
  const media390Idx = css.indexOf("@media (max-width: 390px)");
  assert.ok(starBaseIdx > 0 && accBaseIdx > 0 && media390Idx > Math.max(starBaseIdx, accBaseIdx),
    "@media (max-width: 390px) must appear after base .star-banner and details.accordion-band rules");

  // Ensure anti-FOUC head script uses an attribute so bare <script> extractors still match only the main script
  const bareScriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(bareScriptMatch && bareScriptMatch[1].includes("function cycleThemeMode"),
    "Bare <script> regex must still match the main dashboard script");
  assert.match(html, /<script\s+data-theme-init>[\s\S]*?<\/script>\s*<\/head>/i,
    "Head must include an attributed <script data-theme-init> block before </head>");
});

test("2. Theme switcher supports instant Light/Mocha flip, Auto reset (contextmenu & keyboard), i18n, and responsive jump density", () => {
  const html = readDashboardHtml();
  const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const mainScript = scriptMatches.map((m) => m[1]).find((s) => s.includes("function cycleThemeMode"));
  assert.ok(mainScript, "Dashboard main script must define cycleThemeMode");

  const storage = new Map();
  let prefersDark = false;
  let schemeListener = null;

  const docElAttrs = new Map();
  const docEl = {
    lang: "en",
    dataset: {},
    setAttribute(k, v) {
      docElAttrs.set(k, String(v));
    },
    getAttribute(k) {
      return docElAttrs.get(k) || null;
    },
    removeAttribute(k) {
      docElAttrs.delete(k);
    }
  };

  const els = new Map([
    ["theme-toggle-btn", makeEl("theme-toggle-btn")],
    ["theme-icon-auto", makeEl("theme-icon-auto")],
    ["theme-icon-light", makeEl("theme-icon-light", ["hidden"])],
    ["theme-icon-mocha", makeEl("theme-icon-mocha", ["hidden"])],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")],
    ["exempt-accordion", Object.assign(makeEl("exempt-accordion"), { tagName: "DETAILS", open: false })],
    ["gates-health-accordion", Object.assign(makeEl("gates-health-accordion"), { tagName: "DETAILS", open: false })]
  ]);

  const brandEl = { scrollWidth: 350, offsetWidth: 350 };
  const rowEl = {
    clientWidth: 790,
    querySelector: (sel) => (sel === ".brand-group" ? brandEl : null)
  };
  const stripAttrs = new Map([["data-density", "medium"]]);
  const stripEl = {
    style: {},
    closest: (sel) => (sel === ".topbar-row" ? rowEl : null),
    setAttribute: (k, v) => stripAttrs.set(k, String(v)),
    getAttribute: (k) => stripAttrs.get(k) || "",
    get scrollWidth() {
      const d = stripAttrs.get("data-density");
      const raw = d === "expanded" ? 340 : d === "medium" ? 180 : 140;
      return this.style.maxWidth === "none" ? raw : Math.min(raw, rowEl.clientWidth);
    },
    get offsetWidth() {
      return this.scrollWidth;
    }
  };
  const thumbEl = { style: {} };
  const activeChip = Object.assign(makeEl("chip-active", ["is-active"]), {
    offsetWidth: 52,
    offsetLeft: 3,
    style: { getPropertyValue: () => "var(--accent)" }
  });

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
    fetch: () => new Promise(() => {}),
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
      querySelector: (sel) => {
        if (sel === "[data-section-jump-strip]") return stripEl;
        if (sel === "[data-section-jump-thumb]") return thumbEl;
        return null;
      },
      querySelectorAll: (sel) =>
        sel === "[data-section-jump-strip] [data-nav-target]" ? [activeChip] : [],
      addEventListener: () => {}
    },
    window: {
      innerWidth: 820,
      innerHeight: 900,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "" },
      matchMedia: (query) => ({
        matches: query.includes("dark") ? prefersDark : false,
        addEventListener: (ev, fn) => {
          if (ev === "change") schemeListener = fn;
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

  // Default: auto mode + light system preference -> resolves to light
  assert.equal(docEl.dataset.themeMode, "auto");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(els.get("theme-icon-auto").classList.contains("hidden"), false);
  assert.equal(els.get("theme-icon-mocha").classList.contains("hidden"), true);

  // OS switches to dark while in auto mode -> resolves to mocha
  prefersDark = true;
  assert.equal(typeof schemeListener, "function", "Should subscribe to prefers-color-scheme changes");
  schemeListener();
  assert.equal(docEl.getAttribute("data-theme"), "mocha");

  // Direct instant flip: currently mocha -> click flips straight to light -> click flips straight to mocha
  sandbox.cycleThemeMode();
  assert.equal(docEl.dataset.themeMode, "light");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(storage.get("agy-dart-ui-theme"), "light");
  assert.equal(els.get("theme-icon-light").classList.contains("hidden"), false);

  sandbox.cycleThemeMode();
  assert.equal(docEl.dataset.themeMode, "mocha");
  assert.equal(docEl.getAttribute("data-theme"), "mocha");
  assert.equal(storage.get("agy-dart-ui-theme"), "mocha");
  assert.equal(els.get("theme-icon-mocha").classList.contains("hidden"), false);

  // Right-click reset restores auto mode
  sandbox.resetThemeAuto({ preventDefault: () => {} });
  assert.equal(docEl.dataset.themeMode, "auto");
  assert.equal(storage.get("agy-dart-ui-theme"), "auto");

  // Keyboard Shift+Enter and Shift+Click also restore auto mode for accessibility
  sandbox.cycleThemeMode();
  assert.equal(docEl.dataset.themeMode, "light");
  let prevented = false;
  sandbox.handleThemeToggleKeydown({ shiftKey: true, key: "Enter", preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(docEl.dataset.themeMode, "auto");

  sandbox.cycleThemeMode();
  assert.equal(docEl.dataset.themeMode, "light");
  sandbox.cycleThemeMode({ shiftKey: true });
  assert.equal(docEl.dataset.themeMode, "auto");

  // Switching UI language updates theme button tooltip & nav strip aria-label
  sandbox.setLanguage("zh", false);
  assert.ok(els.get("theme-toggle-btn").title.includes("当前主题"), "Chinese tooltip should update on language switch");
  assert.equal(stripAttrs.get("aria-label"), "快速跳转板块", "Chinese nav aria-label should sync from sectionNavTip");
  sandbox.setLanguage("en", false);
  assert.ok(els.get("theme-toggle-btn").title.includes("Theme:"), "English tooltip should update on language switch");
  assert.equal(stripAttrs.get("aria-label"), "Jump to section", "English nav aria-label should sync from sectionNavTip");

  // Inline section jump chips expand target <details> and clear previous flash on rapid clicks
  sandbox.jumpToSection("exempt-accordion");
  assert.equal(els.get("exempt-accordion").open, true, "Jumping to a collapsed <details> section should expand it");
  assert.equal(els.get("exempt-accordion").classList.contains("is-nav-flash"), true, "Target card should flash on jump");
  sandbox.jumpToSection("gates-health-accordion");
  assert.equal(els.get("exempt-accordion").classList.contains("is-nav-flash"), false, "Previous flashed card must clear on rapid click");
  assert.equal(els.get("gates-health-accordion").classList.contains("is-nav-flash"), true, "New target card should flash on rapid click");

  // Wide row (790 - 350 - 10 = 430 >= 340) -> expanded (all short labels)
  rowEl.clientWidth = 790;
  sandbox.syncSectionJumpDensity();
  assert.equal(stripAttrs.get("data-density"), "expanded");

  // Medium row (580 - 350 - 10 = 220, fits 180 but not 340) -> medium (active label + dots)
  rowEl.clientWidth = 580;
  sandbox.syncSectionJumpDensity();
  assert.equal(stripAttrs.get("data-density"), "medium");

  // Tight same-line row (500 - 350 - 10 = 140, fits compact 140 but not medium 180) -> compact
  rowEl.clientWidth = 500;
  sandbox.syncSectionJumpDensity();
  assert.equal(stripAttrs.get("data-density"), "compact");

  // Wrapped row (390 - 350 - 10 = 30 < compact 140 -> strip wraps onto full 390px line >= expanded 340) -> expanded
  rowEl.clientWidth = 390;
  sandbox.syncSectionJumpDensity();
  assert.equal(stripAttrs.get("data-density"), "expanded");

  // Narrow wrapped row (300px full line fits medium 180 but not expanded 340) -> medium
  rowEl.clientWidth = 300;
  sandbox.syncSectionJumpDensity();
  assert.equal(stripAttrs.get("data-density"), "medium");
});

test("3. Anti-FOUC head script and scroll-spy nearBottom guards prevent white flash and false bottom highlight", () => {
  const html = readDashboardHtml();
  const headInitMatch = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i);
  assert.ok(headInitMatch, "Anti-FOUC <script data-theme-init> must exist");

  // Execute head script across saved/system combinations before <body> renders
  function runHeadInit(savedVal, prefersDark) {
    const attrs = new Map();
    const root = {
      dataset: {},
      setAttribute: (k, v) => attrs.set(k, String(v))
    };
    const ctx = {
      localStorage: { getItem: () => savedVal },
      window: { matchMedia: () => ({ matches: prefersDark }) },
      document: { documentElement: root }
    };
    vm.createContext(ctx);
    vm.runInContext(headInitMatch[1], ctx);
    return { mode: root.dataset.themeMode, theme: attrs.get("data-theme") };
  }
  assert.deepEqual(runHeadInit(null, true), { mode: "auto", theme: "mocha" });
  assert.deepEqual(runHeadInit(null, false), { mode: "auto", theme: "light" });
  assert.deepEqual(runHeadInit("mocha", false), { mode: "mocha", theme: "mocha" });
  assert.deepEqual(runHeadInit("light", true), { mode: "light", theme: "light" });

  // Scroll-spy nearBottom behavior: must not hijack scrollY===0 or explicit jump to exempt-accordion
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const docEl = { lang: "en", dataset: {}, scrollHeight: 1341, setAttribute() {}, getAttribute: () => "light" };
  const makeSection = (id, top) => Object.assign(makeEl(id), {
    tagName: id.endsWith("accordion") ? "DETAILS" : "SECTION",
    open: false,
    getBoundingClientRect: () => ({ top })
  });
  const sections = new Map([
    ["kv-cache-card", makeSection("kv-cache-card", 90)],
    ["exempt-accordion", makeSection("exempt-accordion", 220)],
    ["gates-health-accordion", makeSection("gates-health-accordion", 520)]
  ]);
  const makeChip = (targetId) => {
    const c = makeEl(`chip-${targetId}`);
    c.setAttribute("data-nav-target", targetId);
    c.offsetWidth = 44;
    c.offsetLeft = 4;
    return c;
  };
  const chips = [makeChip("kv-cache-card"), makeChip("exempt-accordion"), makeChip("gates-health-accordion")];
  const topbarEl = { getBoundingClientRect: () => ({ height: 64 }) };
  let nowMs = 10000;
  class MockDate extends Date {
    static now() { return nowMs; }
  }

  const sandbox = {
    console,
    Date: MockDate,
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
    fetch: () => new Promise(() => {}),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: "en-US", clipboard: { writeText: async () => {} } },
    document: {
      hidden: false,
      title: "",
      documentElement: docEl,
      getElementById: (id) => sections.get(id) || (id === "cutoff-select" ? makeEl("cutoff-select") : null),
      querySelector: (sel) => (sel === ".topbar" ? topbarEl : null),
      querySelectorAll: (sel) => (sel === "[data-section-jump-strip] [data-nav-target]" ? chips : []),
      addEventListener: () => {}
    },
    window: {
      innerWidth: 820,
      innerHeight: 1400,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "" },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  // Case A: Tall viewport (scrollY === 0, innerHeight 1400 >= scrollHeight 1341) must stay on first section, not last
  sandbox.syncSectionJumpVisibilityAndSpy(true);
  assert.equal(chips[0].classList.contains("is-active"), true, "scrollY===0 must highlight first section even when whole page fits");
  assert.equal(chips[2].classList.contains("is-active"), false, "scrollY===0 must not jump to last section");

  // Case B: Click jump to exempt-accordion near bottom -> must stay pinned after lock expires while visible in viewport
  sandbox.window.innerHeight = 900;
  sandbox.window.scrollY = 441; // 441 + 900 === 1341 (exact bottom)
  sandbox.jumpToSection("exempt-accordion");
  nowMs += 1000; // past 700ms lock
  sandbox.syncSectionJumpVisibilityAndSpy(false);
  assert.equal(chips[1].classList.contains("is-active"), true, "Pinned jump to exempt-accordion must survive lock expiry at bottom");
  assert.equal(chips[2].classList.contains("is-active"), false, "nearBottom must not hijack explicit jump to exempt-accordion");

  // Case C: After manual scroll clears pin at bottom, nearBottom highlights last section normally
  sandbox.clearPinnedJumpSection();
  sandbox.syncSectionJumpVisibilityAndSpy(false);
  assert.equal(chips[2].classList.contains("is-active"), true, "Manual scroll at bottom should highlight last section");
});

function parseHexRgb(hex) {
  const clean = hex.trim().replace(/^#/, "");
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255
  ];
}

function wcagContrast(fgHex, bgHex) {
  const lum = (hex) => {
    const [r, g, b] = parseHexRgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(fgHex);
  const l2 = lum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbToHueSat(hex) {
  const [r, g, b] = parseHexRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return { hue: 0, sat: 0 };
  const d = max - min;
  const l = (max + min) / 2;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue = 0;
  if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return { hue: hue * 60, sat };
}

test("4. Macaron, Sakura & Unit-00 palettes: defaults, cascade, zero-green, anti-FOUC init, 4-mode togglePaletteMode, turnsLegend sync, and WCAG AA contrast", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];

  // 1. Macaron, Sakura, and Unit-00 Light & Dark blocks exist AFTER :root[data-theme="mocha"] and BEFORE @media (max-width: 390px)
  const mochaIdx = css.indexOf(':root[data-theme="mocha"]');
  const macLightMatch = css.match(/:root\[data-palette="macaron"\]\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const macDarkMatch = css.match(/:root\[data-palette="macaron"\]\[data-theme="mocha"\]\s*\{([\s\S]*?)\}/);
  const sakLightMatch = css.match(/:root\[data-palette="sakura"\]\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const sakDarkMatch = css.match(/:root\[data-palette="sakura"\]\[data-theme="mocha"\]\s*\{([\s\S]*?)\}/);
  const u00LightMatch = css.match(/:root\[data-palette="unit00"\]\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const u00DarkMatch = css.match(/:root\[data-palette="unit00"\]\[data-theme="mocha"\]\s*\{([\s\S]*?)\}/);
  const media390Idx = css.indexOf("@media (max-width: 390px)");
  assert.ok(macLightMatch && macDarkMatch, "CSS must define Macaron Light and Dark token blocks");
  assert.ok(sakLightMatch && sakDarkMatch, "CSS must define Sakura Light and Dark token blocks");
  assert.ok(u00LightMatch && u00DarkMatch, "CSS must define Unit-00 Light and Dark token blocks");
  assert.ok(
    macLightMatch.index > mochaIdx && macDarkMatch.index > macLightMatch.index && media390Idx > macDarkMatch.index,
    "Macaron token blocks must cascade after Mocha and before narrow @media (max-width: 390px)"
  );
  assert.ok(
    sakLightMatch.index > macDarkMatch.index && sakDarkMatch.index > sakLightMatch.index && media390Idx > sakDarkMatch.index,
    "Sakura token blocks must cascade after Macaron Dark and before narrow @media (max-width: 390px)"
  );
  assert.ok(
    u00LightMatch.index > sakDarkMatch.index && u00DarkMatch.index > u00LightMatch.index && media390Idx > u00DarkMatch.index,
    "Unit-00 token blocks must cascade after Sakura Dark and before narrow @media (max-width: 390px)"
  );

  // Every token overridden in Macaron, Sakura & Unit-00 Light/Dark must exist in :root and lock font tokens strictly to Source Han Sans CN
  const rootVars = new Set([...css.match(/:root\s*\{([\s\S]*?)\}/)[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  for (const [label, block] of [
    ["Macaron Light", macLightMatch[1]],
    ["Macaron Dark", macDarkMatch[1]],
    ["Sakura Light", sakLightMatch[1]],
    ["Sakura Dark", sakDarkMatch[1]],
    ["Unit-00 Light", u00LightMatch[1]],
    ["Unit-00 Dark", u00DarkMatch[1]]
  ]) {
    assert.match(block, /--font-sans:\s*'Source Han Sans CN',\s*sans-serif;/, `${label} must lock --font-sans to Source Han Sans CN`);
    assert.match(block, /--font-mono:\s*'Source Han Sans CN',\s*sans-serif;/, `${label} must lock --font-mono to Source Han Sans CN`);
    const fontDecls = [...block.matchAll(/(?:--font-[a-z-]+|font-family)\s*:\s*([^;]+);/gi)].map((m) => m[1].trim());
    assert.ok(fontDecls.length === 2 && fontDecls.every((val) => val === "'Source Han Sans CN', sans-serif"), `${label} font declarations must allowlist only Source Han Sans CN`);
    const overridden = [...block.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]);
    assert.ok(overridden.length >= 80, `${label} must map full dashboard token surface`);
    for (const v of overridden) {
      assert.ok(rootVars.has(v), `${label} variable ${v} must exist in :root`);
    }
  }

  // Sakura blocks must have zero green and zero cool cyan/blue hexes, and .seg-bg-toolCalls must override cool teal #0d9488 for all custom palettes
  assert.match(
    css,
    /:is\(\[data-theme="mocha"\],\s*\[data-palette="macaron"\],\s*\[data-palette="sakura"\],\s*\[data-palette="unit00"\],\s*\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\],\s*\[data-palette="candy"\]\)\s*\.seg-bg-toolCalls\s*\{\s*background:\s*var\(--seg-tool-calls\);\s*\}/,
    ".seg-bg-toolCalls must override #0d9488 with var(--seg-tool-calls) for Sakura, Unit-00, Borderlands, and Candy Window palettes"
  );
  for (const [label, block] of [["Sakura Light", sakLightMatch[1]], ["Sakura Dark", sakDarkMatch[1]]]) {
    assert.doesNotMatch(block, /#0d9488/i, `${label} must never contain cool teal #0d9488`);
    const hexes = [...new Set(block.match(/#[0-9a-fA-F]{6}\b/g) || [])];
    assert.ok(hexes.length >= 20, `${label} must define full sakura/berry palette`);
    for (const hex of hexes) {
      const { hue, sat } = rgbToHueSat(hex);
      assert.ok(
        sat <= 0.05 || hue < 60 || hue > 265,
        `${label} must stay pure sakura/berry/peach (zero green/cool-cyan), got ${hex} (hue=${hue.toFixed(1)}°)`
      );
    }
  }

  // Update-source dropdown uses standard --bg-panel (no stale --card-bg fallback) and merged appearance dropdown exposes all icons & popout slim rule
  assert.doesNotMatch(html, /var\(--card-bg/, "Update-source menu must use var(--bg-panel) instead of undefined --card-bg");
  assert.match(html, /class="update-source-menu"[^>]*background:var\(--bg-panel\)/);
  assert.match(
    html,
    /id="appearance-menu-fold"[\s\S]*?id="appearance-menu-btn"(?:(?!<\/summary>)[\s\S])*id="palette-icon-sakura"(?:(?!<\/summary>)[\s\S])*id="palette-icon-unit00"(?:(?!<\/summary>)[\s\S])*id="theme-icon-auto"(?:(?!<\/summary>)[\s\S])*<\/summary>[\s\S]*?id="appearance-menu-popover"/,
    "#appearance-menu-fold must merge palette and theme icons inside #appearance-menu-btn with #appearance-menu-popover"
  );
  assert.match(html, /id="kv-turns-legend"[^>]*data-i18n="turnsLegend"/, "turnsLegend element must expose #kv-turns-legend");
  assert.match(
    css,
    /\[data-popout="1"\]\s+\.topbar\s+\.appearance-menu-btn\s+\.appearance-palette-icon\s*\{[^}]*display:\s*none;/s,
    "Popout slim mode must hide palette icon inside the compact #appearance-menu-btn trigger"
  );

  // 2. WCAG AA (>= 4.5:1) contrast checks for Macaron & Sakura Light/Dark placeholders, body text, semantic text, and primary buttons
  const readHex = (block, token) => {
    const m = block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `Expected hex token ${token}`);
    return m[1];
  };
  const buildLightChecks = (name, block) => [
    [`${name} placeholder on input`, readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
    [`${name} primary text on panel`, readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
    [`${name} secondary text on panel`, readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
    [`${name} muted text on panel`, readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
    [`${name} primary button fg on accent`, readHex(block, "--accent-fg"), readHex(block, "--accent")],
    [`${name} primary button fg on accent-hover`, readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
    [`${name} accent-text on accent-soft`, readHex(block, "--accent-text"), readHex(block, "--accent-soft")],
    [`${name} ok-text on ok-soft`, readHex(block, "--ok-text"), readHex(block, "--ok-soft")],
    [`${name} warn-text on warn-soft`, readHex(block, "--warn-text"), readHex(block, "--warn-soft")],
    [`${name} danger-text on danger-soft`, readHex(block, "--danger-text"), readHex(block, "--danger-soft")]
  ];
  const buildDarkChecks = (name, block) => [
    [`${name} placeholder on input`, readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
    [`${name} primary text on panel`, readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
    [`${name} secondary text on panel`, readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
    [`${name} muted text on panel`, readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
    [`${name} primary button fg on accent`, readHex(block, "--accent-fg"), readHex(block, "--accent")],
    [`${name} primary button fg on accent-hover`, readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
    [`${name} accent-text on panel`, readHex(block, "--accent-text"), readHex(block, "--bg-panel")],
    [`${name} ok-text on panel`, readHex(block, "--ok-text"), readHex(block, "--bg-panel")],
    [`${name} warn-text on panel`, readHex(block, "--warn-text"), readHex(block, "--bg-panel")],
    [`${name} danger-text on panel`, readHex(block, "--danger-text"), readHex(block, "--bg-panel")]
  ];
  const allContrastChecks = [
    ...buildLightChecks("Macaron Light", macLightMatch[1]),
    ...buildDarkChecks("Macaron Dark", macDarkMatch[1]),
    ...buildLightChecks("Sakura Light", sakLightMatch[1]),
    ...buildDarkChecks("Sakura Dark", sakDarkMatch[1]),
    ...buildLightChecks("Unit-00 Light", u00LightMatch[1]),
    ...buildDarkChecks("Unit-00 Dark", u00DarkMatch[1])
  ];
  for (const [label, fg, bg] of allContrastChecks) {
    const ratio = wcagContrast(fg, bg);
    assert.ok(ratio >= 4.5, `${label} must meet WCAG AA >= 4.5:1, got ${ratio.toFixed(2)}:1 (${fg} on ${bg})`);
  }

  // 3. Anti-FOUC <script data-theme-init> sets data-palette before <body> renders without disturbing data-theme
  const headInitCode = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i)[1];
  function runHeadInitWithMap(kv, prefersDark) {
    const attrs = new Map();
    const root = { dataset: {}, setAttribute: (k, v) => attrs.set(k, String(v)) };
    const ctx = {
      localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(kv, k) ? kv[k] : null) },
      window: { matchMedia: () => ({ matches: prefersDark }) },
      document: { documentElement: root }
    };
    vm.createContext(ctx);
    vm.runInContext(headInitCode, ctx);
    return { mode: root.dataset.themeMode, theme: attrs.get("data-theme"), palette: attrs.get("data-palette") };
  }
  assert.deepEqual(runHeadInitWithMap({}, false), { mode: "auto", theme: "light", palette: "macaron" });
  assert.deepEqual(runHeadInitWithMap({}, true), { mode: "auto", theme: "mocha", palette: "macaron" });
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "light", "agy-dart-ui-palette": "sakura" }, false),
    { mode: "light", theme: "light", palette: "sakura" }
  );
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "mocha", "agy-dart-ui-palette": "sakura" }, false),
    { mode: "mocha", theme: "mocha", palette: "sakura" }
  );
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "light", "agy-dart-ui-palette": "unit00" }, false),
    { mode: "light", theme: "light", palette: "unit00" }
  );
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "mocha", "agy-dart-ui-palette": "unit00" }, false),
    { mode: "mocha", theme: "mocha", palette: "unit00" }
  );
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "mocha", "agy-dart-ui-palette": "classic" }, false),
    { mode: "mocha", theme: "mocha", palette: "classic" }
  );
  assert.deepEqual(
    runHeadInitWithMap({ "agy-dart-ui-theme": "light", "agy-dart-ui-palette": "bogus" }, true),
    { mode: "light", theme: "light", palette: "macaron" }
  );

  // 4. Runtime 3-mode togglePaletteMode() persistence (macaron -> sakura -> classic -> macaron), turnsLegend sync, orthogonality with theme, and bilingual ZH/EN tooltip sync
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const storage = new Map();
  const docElAttrs = new Map();
  const docEl = {
    lang: "en",
    dataset: {},
    setAttribute: (k, v) => docElAttrs.set(k, String(v)),
    getAttribute: (k) => docElAttrs.get(k) || null,
    removeAttribute: (k) => docElAttrs.delete(k)
  };
  const turnsLegendEl = makeEl("kv-turns-legend");
  turnsLegendEl.setAttribute("data-i18n", "turnsLegend");
  const els = new Map([
    ["theme-toggle-btn", makeEl("theme-toggle-btn")],
    ["theme-icon-auto", makeEl("theme-icon-auto")],
    ["theme-icon-light", makeEl("theme-icon-light", ["hidden"])],
    ["theme-icon-mocha", makeEl("theme-icon-mocha", ["hidden"])],
    ["palette-toggle-btn", makeEl("palette-toggle-btn", ["is-macaron"])],
    ["palette-icon-macaron", makeEl("palette-icon-macaron")],
    ["palette-icon-sakura", makeEl("palette-icon-sakura", ["hidden"])],
    ["palette-icon-unit00", makeEl("palette-icon-unit00", ["hidden"])],
    ["palette-icon-kairos", makeEl("palette-icon-kairos", ["hidden"])],
    ["palette-icon-pandora", makeEl("palette-icon-pandora", ["hidden"])],
    ["palette-icon-echo3", makeEl("palette-icon-echo3", ["hidden"])],
    ["palette-icon-candy", makeEl("palette-icon-candy", ["hidden"])],
    ["palette-icon-classic", makeEl("palette-icon-classic", ["hidden"])],
    ["kv-turns-legend", turnsLegendEl],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")]
  ]);
  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, URL, URLSearchParams, Headers, Promise,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: () => new Promise(() => {}),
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
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === "[data-i18n]" ? [turnsLegendEl] : []),
      addEventListener: () => {}
    },
    window: {
      innerWidth: 820,
      innerHeight: 900,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "" },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  const palBtn = els.get("palette-toggle-btn");
  const icoMac = els.get("palette-icon-macaron");
  const icoSak = els.get("palette-icon-sakura");
  const icoU00 = els.get("palette-icon-unit00");
  const icoCls = els.get("palette-icon-classic");

  // Default state: Macaron active + Light theme
  assert.equal(docEl.getAttribute("data-palette"), "macaron");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(palBtn.getAttribute("aria-pressed"), "true");
  assert.equal(palBtn.classList.contains("is-macaron"), true);
  assert.equal(palBtn.classList.contains("is-sakura"), false);
  assert.equal(palBtn.classList.contains("is-unit00"), false);
  assert.equal(icoMac.classList.contains("hidden"), false);
  assert.equal(icoSak.classList.contains("hidden"), true);
  assert.equal(icoU00.classList.contains("hidden"), true);
  assert.equal(icoCls.classList.contains("hidden"), true);
  assert.ok(palBtn.title.includes("Macaron") && palBtn.title.includes("Sakura Snow"), `Unexpected EN macaron tip: ${palBtn.title}`);
  assert.equal(turnsLegendEl.textContent, "green ≥85% · blue ≥50% · red bust");

  // 1st toggle: Macaron -> Sakura (persists, flips icons/classes, switches turnsLegend to sakura EN/ZH)
  sandbox.togglePaletteMode();
  assert.equal(docEl.getAttribute("data-palette"), "sakura");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(storage.get("agy-dart-ui-palette"), "sakura");
  assert.equal(palBtn.getAttribute("aria-pressed"), "true");
  assert.equal(palBtn.classList.contains("is-macaron"), false);
  assert.equal(palBtn.classList.contains("is-sakura"), true);
  assert.equal(palBtn.classList.contains("is-unit00"), false);
  assert.equal(icoMac.classList.contains("hidden"), true);
  assert.equal(icoSak.classList.contains("hidden"), false);
  assert.equal(icoU00.classList.contains("hidden"), true);
  assert.equal(icoCls.classList.contains("hidden"), true);
  assert.ok(palBtn.title.includes("Sakura Snow") && palBtn.title.includes("Unit-00"), `Unexpected EN sakura tip: ${palBtn.title}`);
  assert.equal(turnsLegendEl.textContent, "pink ≥85% · peach ≥50% · berry bust");

  // Bilingual ZH/EN switch while in Sakura preserves sakura-exclusive turnsLegend after applyStaticTranslations()
  sandbox.setLanguage("zh", false);
  assert.ok(palBtn.title.includes("配色：樱花粉雪") && palBtn.title.includes("零号机"), `Unexpected ZH sakura tip: ${palBtn.title}`);
  assert.equal(palBtn.getAttribute("aria-label"), palBtn.title);
  assert.equal(turnsLegendEl.textContent, "粉 ≥85% · 桃 ≥50% · 莓 失效");
  sandbox.setLanguage("en", false);
  assert.equal(turnsLegendEl.textContent, "pink ≥85% · peach ≥50% · berry bust");

  // 2nd toggle: Sakura -> Unit-00 (persists, flips icons & classes, restores standard turnsLegend)
  sandbox.togglePaletteMode();
  assert.equal(docEl.getAttribute("data-palette"), "unit00");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(storage.get("agy-dart-ui-palette"), "unit00");
  assert.equal(palBtn.getAttribute("aria-pressed"), "true");
  assert.equal(palBtn.classList.contains("is-macaron"), false);
  assert.equal(palBtn.classList.contains("is-sakura"), false);
  assert.equal(palBtn.classList.contains("is-unit00"), true);
  assert.equal(icoMac.classList.contains("hidden"), true);
  assert.equal(icoSak.classList.contains("hidden"), true);
  assert.equal(icoU00.classList.contains("hidden"), false);
  assert.equal(icoCls.classList.contains("hidden"), true);
  assert.ok(palBtn.title.includes("Unit-00") && palBtn.title.includes("Kairos (BL4)"), `Unexpected EN unit00 tip: ${palBtn.title}`);
  assert.equal(turnsLegendEl.textContent, "green ≥85% · blue ≥50% · red bust");
  sandbox.setLanguage("zh", false);
  assert.ok(palBtn.title.includes("配色：零号机") && palBtn.title.includes("凯罗斯 BL4"), `Unexpected ZH unit00 tip: ${palBtn.title}`);
  sandbox.setLanguage("en", false);

  // 3rd..6th toggles: Unit-00 -> Kairos -> Pandora -> ECHO-3 -> Candy Window
  for (const [pal, nextEn, zhName, nextZh] of [
    ["kairos", "Pandora (BL2)", "凯罗斯 BL4", "潘多拉 BL2"],
    ["pandora", "ECHO-3 (BL3)", "潘多拉 BL2", "ECHO-3 全息"],
    ["echo3", "Candy Window", "ECHO-3 全息", "糖果弹窗"],
    ["candy", "Classic", "糖果弹窗", "经典"]
  ]) {
    sandbox.togglePaletteMode();
    assert.equal(docEl.getAttribute("data-palette"), pal);
    assert.equal(storage.get("agy-dart-ui-palette"), pal);
    assert.equal(palBtn.getAttribute("aria-pressed"), "true");
    assert.equal(palBtn.classList.contains(`is-${pal}`), true);
    assert.equal(els.get(`palette-icon-${pal}`).classList.contains("hidden"), false);
    assert.ok(palBtn.title.includes(nextEn), `Unexpected EN ${pal} tip: ${palBtn.title}`);
    sandbox.setLanguage("zh", false);
    assert.ok(palBtn.title.includes(`配色：${zhName}`) && palBtn.title.includes(nextZh), `Unexpected ZH ${pal} tip: ${palBtn.title}`);
    sandbox.setLanguage("en", false);
  }

  // 7th toggle: Candy Window -> Classic (persists, flips icons & aria-pressed, restores standard turnsLegend)
  sandbox.togglePaletteMode();
  assert.equal(docEl.getAttribute("data-palette"), "classic");
  assert.equal(docEl.getAttribute("data-theme"), "light");
  assert.equal(storage.get("agy-dart-ui-palette"), "classic");
  assert.equal(palBtn.getAttribute("aria-pressed"), "false");
  assert.equal(palBtn.classList.contains("is-macaron"), false);
  assert.equal(palBtn.classList.contains("is-sakura"), false);
  assert.equal(palBtn.classList.contains("is-unit00"), false);
  assert.equal(icoMac.classList.contains("hidden"), true);
  assert.equal(icoSak.classList.contains("hidden"), true);
  assert.equal(icoU00.classList.contains("hidden"), true);
  assert.equal(icoCls.classList.contains("hidden"), false);
  assert.equal(turnsLegendEl.textContent, "green ≥85% · blue ≥50% · red bust");

  // Flip theme to Mocha -> palette remains Classic (orthogonal!)
  sandbox.cycleThemeMode();
  assert.equal(docEl.getAttribute("data-theme"), "mocha");
  assert.equal(docEl.getAttribute("data-palette"), "classic");

  // Bilingual ZH tooltip check while Classic, then 3rd toggle Classic -> Macaron
  sandbox.setLanguage("zh", false);
  assert.ok(palBtn.title.includes("配色：经典") && palBtn.title.includes("马卡龙"), `Unexpected ZH classic tip: ${palBtn.title}`);
  assert.equal(palBtn.getAttribute("aria-label"), palBtn.title);
  assert.equal(turnsLegendEl.textContent, "绿 ≥85% · 蓝 ≥50% · 红 失效");

  sandbox.togglePaletteMode();
  assert.equal(docEl.getAttribute("data-palette"), "macaron");
  assert.equal(docEl.getAttribute("data-theme"), "mocha");
  assert.equal(storage.get("agy-dart-ui-palette"), "macaron");
  assert.equal(palBtn.getAttribute("aria-pressed"), "true");
  assert.ok(palBtn.title.includes("配色：马卡龙") && palBtn.title.includes("樱花粉雪"), `Unexpected ZH macaron tip: ${palBtn.title}`);
  assert.equal(turnsLegendEl.textContent, "绿 ≥85% · 蓝 ≥50% · 红 失效");

  sandbox.setLanguage("en", false);
  assert.ok(palBtn.title.includes("Palette: Macaron") && palBtn.title.includes("Sakura Snow"), `Unexpected EN macaron tip: ${palBtn.title}`);
  assert.equal(turnsLegendEl.textContent, "green ≥85% · blue ≥50% · red bust");
});

test("5. Companion chrome fusion: SVG favicon, anti-FOUC theme-color meta, live theme/palette/storage updates, and seamless popout topbar", () => {
  const rawHtml = fs.readFileSync(HTML_PATH, "utf8");
  const iconIdx = rawHtml.indexOf('<link rel="icon" type="image/svg+xml" href="/ui/favicon.svg">');
  const metaIdx = rawHtml.indexOf('<meta id="theme-color-meta" name="theme-color" content="#F4F4F0">');
  const initIdx = rawHtml.indexOf('data-theme-init');
  assert.ok(iconIdx > 0, "index.html must declare /ui/favicon.svg icon");
  assert.ok(metaIdx > iconIdx, "index.html must declare #theme-color-meta");
  assert.ok(initIdx > metaIdx, "favicon and theme-color meta must appear before <script data-theme-init>");

  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const popoutCss = css.slice(css.indexOf("/* Companion Popout Slim Mode"));
  assert.match(popoutCss, /\[data-popout="1"\]\s*\.topbar\s*\{[^}]*background:\s*var\(--shell-bg\);[^}]*border-bottom:\s*none;/s);
  assert.match(popoutCss, /\[data-palette="macaron"\]\[data-popout="1"\]\s*\.topbar\s*\{[^}]*border-bottom:\s*none;/s);
  assert.match(popoutCss, /\[data-palette="sakura"\]\[data-popout="1"\]\s*\.topbar\s*\{[^}]*background:\s*var\(--shell-bg\);[^}]*border-bottom:\s*none;/s);
  assert.match(popoutCss, /\[data-palette="unit00"\]\[data-popout="1"\]\s*\.topbar\s*\{[^}]*background:\s*var\(--shell-bg\);[^}]*border-bottom:\s*none;/s);

  // Anti-FOUC head script updates #theme-color-meta across all 6 (palette x theme) x (normal vs popout) combos
  const headInitCode = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i)[1];
  function runHeadThemeColor(kv, prefersDark, search = "", ssrPopout = false) {
    const attrs = new Map(ssrPopout ? [["data-popout", "1"]] : []);
    const metaEl = makeEl("theme-color-meta");
    metaEl.setAttribute("content", "#F4F4F0");
    const root = {
      dataset: {},
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) || null
    };
    const ctx = {
      URLSearchParams,
      localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(kv, k) ? kv[k] : null) },
      window: { location: { search }, matchMedia: () => ({ matches: prefersDark }) },
      document: {
        documentElement: root,
        getElementById: (id) => (id === "theme-color-meta" ? metaEl : null),
        querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? metaEl : null)
      }
    };
    vm.createContext(ctx);
    vm.runInContext(headInitCode, ctx);
    return metaEl.getAttribute("content");
  }
  assert.equal(runHeadThemeColor({}, false, ""), "#F4F4F0");
  assert.equal(runHeadThemeColor({}, true, ""), "#0F1116");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "sakura", "agy-dart-ui-theme": "light" }, false, ""), "#FFF5F8");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "sakura", "agy-dart-ui-theme": "light" }, false, "?popout=1"), "#FFF5F8");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "sakura", "agy-dart-ui-theme": "mocha" }, false, "?popout=1"), "#1A0E14");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "unit00", "agy-dart-ui-theme": "light" }, false, ""), "#F8FCFF");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "unit00", "agy-dart-ui-theme": "mocha" }, false, "?popout=1"), "#0A141E");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "candy", "agy-dart-ui-theme": "light" }, false, ""), "#F4F4F0");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "candy", "agy-dart-ui-theme": "mocha" }, false, "?popout=1"), "#111520");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "classic", "agy-dart-ui-theme": "light" }, false, ""), "#ffffff");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "classic", "agy-dart-ui-theme": "light" }, false, "?popout=1"), "#eef2f6");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "classic", "agy-dart-ui-theme": "light" }, false, "", true), "#eef2f6");
  assert.equal(runHeadThemeColor({ "agy-dart-ui-palette": "classic", "agy-dart-ui-theme": "mocha" }, false, "?popout=1"), "#09090f");

  // Runtime live updates via cycleThemeMode, togglePaletteMode, and cross-tab storage sync
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const storage = new Map();
  const docElAttrs = new Map([["data-popout", "1"]]);
  const docEl = {
    lang: "en",
    dataset: {},
    setAttribute: (k, v) => docElAttrs.set(k, String(v)),
    getAttribute: (k) => docElAttrs.get(k) || null,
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
    ["palette-toggle-btn", makeEl("palette-toggle-btn", ["is-macaron"])],
    ["palette-icon-macaron", makeEl("palette-icon-macaron")],
    ["palette-icon-sakura", makeEl("palette-icon-sakura", ["hidden"])],
    ["palette-icon-unit00", makeEl("palette-icon-unit00", ["hidden"])],
    ["palette-icon-kairos", makeEl("palette-icon-kairos", ["hidden"])],
    ["palette-icon-pandora", makeEl("palette-icon-pandora", ["hidden"])],
    ["palette-icon-echo3", makeEl("palette-icon-echo3", ["hidden"])],
    ["palette-icon-candy", makeEl("palette-icon-candy", ["hidden"])],
    ["palette-icon-classic", makeEl("palette-icon-classic", ["hidden"])],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")]
  ]);
  const winListeners = new Map();
  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, URL, URLSearchParams, Headers, Promise,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: () => new Promise(() => {}),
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
      addEventListener: () => {}
    },
    window: {
      innerWidth: 320,
      innerHeight: 200,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "?popout=1" },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: (ev, fn) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev).add(fn);
      },
      removeEventListener: (ev, fn) => winListeners.get(ev)?.delete(fn)
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  assert.equal(metaEl.getAttribute("content"), "#F4F4F0");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#0F1116");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#1A0E14");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#FFF5F8");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#F8FCFF");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#0A141E");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#F8FCFF");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#E9EDF3");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#0E1117");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#E9EDF3");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#EDE1C5");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#14171D");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#EDE1C5");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#E4EEF6");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#0A0B1E");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#E4EEF6");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#F4F4F0");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#111520");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#F4F4F0");
  sandbox.togglePaletteMode();
  assert.equal(metaEl.getAttribute("content"), "#eef2f6");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#09090f");
  sandbox.cycleThemeMode();
  assert.equal(metaEl.getAttribute("content"), "#eef2f6");

  // Cross-tab storage event updates both palette and theme meta live (including sakura)
  for (const fn of winListeners.get("storage") || []) {
    fn({ key: "agy-dart-ui-palette", newValue: "sakura" });
  }
  assert.equal(metaEl.getAttribute("content"), "#FFF5F8");
  for (const fn of winListeners.get("storage") || []) {
    fn({ key: "agy-dart-ui-theme", newValue: "mocha" });
  }
  assert.equal(metaEl.getAttribute("content"), "#1A0E14");
  for (const fn of winListeners.get("storage") || []) {
    fn({ key: "agy-dart-ui-palette", newValue: "macaron" });
  }
  assert.equal(metaEl.getAttribute("content"), "#0F1116");
  for (const fn of winListeners.get("storage") || []) {
    fn({ key: "agy-dart-ui-theme", newValue: "light" });
  }
  assert.equal(metaEl.getAttribute("content"), "#F4F4F0");
  for (const fn of winListeners.get("storage") || []) {
    fn({ key: "agy-dart-ui-theme", newValue: "mocha" });
  }
  assert.equal(metaEl.getAttribute("content"), "#0F1116");
});

test("6. Topbar layout hides section-jump strip and right-aligns wrapped control pills without affecting popout mode", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const popoutIdx = css.indexOf("/* Companion Popout Slim Mode");
  assert.ok(popoutIdx > 0, "CSS must include Companion Popout Slim Mode section");
  const mainCss = css.slice(0, popoutIdx);
  const popoutCss = css.slice(popoutIdx);

  // Section-jump strip is hidden in the topbar and not re-shown by later display overrides
  const stripBlocks = [...css.matchAll(/\.section-jump-strip\s*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(stripBlocks.length >= 1, "CSS must declare .section-jump-strip rule");
  assert.match(stripBlocks[0], /\bdisplay:\s*none;/, ".section-jump-strip must be hidden with display: none");
  for (const block of stripBlocks.slice(1)) {
    assert.doesNotMatch(block, /\bdisplay:\s*(?!none\b)/, "No later .section-jump-strip override may re-enable display");
  }

  // Row 2 right-aligns wrapped .topbar-pills while preserving wide single-line two-ends layout via .header-actions margin-left: auto
  assert.match(
    mainCss,
    /\.topbar\s*>\s*\.topbar-row:nth-of-type\(2\)\s*\{[^}]*justify-content:\s*flex-end;/s,
    "Second .topbar-row must use justify-content: flex-end so wrapped .topbar-pills aligns right"
  );
  assert.match(
    mainCss,
    /\.topbar-pills\s*\{[^}]*justify-content:\s*flex-end;/s,
    ".topbar-pills must right-align its chips when occupying a full wrapped line"
  );
  assert.match(
    mainCss,
    /\.header-actions\s*\{[^}]*margin-left:\s*auto;/s,
    ".header-actions must keep margin-left: auto so wide single-line layout stays two-ends balanced"
  );
  assert.match(
    mainCss,
    /@media\s*\(max-width:\s*659px\)\s*\{[\s\S]*?\.topbar-pills\s*\{[^}]*flex:\s*1\s+1\s+100%;[^}]*justify-content:\s*flex-end;/s,
    "Narrow breakpoint must keep .topbar-pills full-width and right-aligned"
  );

  // Companion Popout Slim Mode (?popout=1) preserves left-to-right single-line layout
  assert.match(
    popoutCss,
    /\[data-popout="1"\]\s*\.topbar\s*>\s*\.topbar-row:nth-of-type\(2\)\s*\{[^}]*justify-content:\s*space-between;/s,
    "Popout mode must keep space-between on row 2"
  );
  assert.match(
    popoutCss,
    /\[data-popout="1"\]\s*\.topbar-pills\s*\{[^}]*justify-content:\s*flex-start;/s,
    "Popout mode must restore justify-content: flex-start on .topbar-pills"
  );
});

test("7. Topbar removes status/refresh buttons, shrinks topbar keepalive capsule, and merges palette + theme into one dropdown", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const headerStart = html.indexOf('<header class="topbar">');
  const headerEnd = html.indexOf("</header>", headerStart);
  assert.ok(headerStart > 0 && headerEnd > headerStart, "Sticky <header class=\"topbar\"> must exist");
  const headerHtml = html.slice(headerStart, headerEnd);

  // Removed buttons no longer appear in header HTML
  assert.equal(headerHtml.includes('id="toggle-active-btn"'), false, "#toggle-active-btn must be removed from topbar");
  assert.equal(headerHtml.includes('id="refresh-btn"'), false, "#refresh-btn must be removed from topbar");
  assert.equal(headerHtml.includes('id="palette-toggle-btn"'), false, "#palette-toggle-btn must be merged into #appearance-menu-fold");
  assert.equal(headerHtml.includes('id="theme-toggle-btn"'), false, "#theme-toggle-btn must be merged into #appearance-menu-fold");

  // Merged appearance dropdown exposes all 8 palettes and 3 theme modes
  for (const id of [
    "appearance-menu-fold",
    "appearance-menu-btn",
    "appearance-menu-popover",
    "appearance-palette-macaron",
    "appearance-palette-sakura",
    "appearance-palette-unit00",
    "appearance-palette-kairos",
    "appearance-palette-pandora",
    "appearance-palette-echo3",
    "appearance-palette-candy",
    "appearance-palette-classic",
    "appearance-theme-auto",
    "appearance-theme-light",
    "appearance-theme-mocha"
  ]) {
    assert.ok(headerHtml.includes(`id="${id}"`), `Topbar must include #${id}`);
  }

  // Compact topbar keepalive capsule CSS rules are scoped to non-popout topbar #kv-keepalive-group
  assert.match(
    css,
    /html:not\(\[data-popout="1"\]\)\s+\.topbar\s+#kv-keepalive-group\s+\.toggle-chip\s*\{[^}]*font-size:\s*11px;/s,
    "Topbar #kv-keepalive-group must have compact font-size styling"
  );
  assert.match(
    css,
    /html:not\(\[data-popout="1"\]\)\s+\.topbar\s+#kv-keepalive-group\s+\.keepalive-max-input\s*\{[^}]*width:\s*15px;/s,
    "Topbar #kv-keepalive-group must shrink max-count input width to compact 15px"
  );
  // Topbar interval selector renders as compact chevron-only dropdown while preserving readable option labels
  assert.ok(
    headerHtml.includes('class="keepalive-interval-wrap"') && headerHtml.includes('class="keepalive-interval-caret"'),
    "Topbar keepalive interval select must be wrapped with chevron indicator"
  );
  assert.match(
    css,
    /html:not\(\[data-popout="1"\]\)\s+\.topbar\s+#kv-keepalive-group\s+\.keepalive-interval-select\s*\{[^}]*width:\s*20px;[^}]*color:\s*transparent;/s,
    "Topbar keepalive interval select must collapse to a compact chevron-only box"
  );
  assert.match(
    css,
    /html:not\(\[data-popout="1"\]\)\s+\.topbar\s+#kv-keepalive-group\s+\.keepalive-interval-select\s+option\s*\{[^}]*color:\s*var\(--select-option-fg\);/s,
    "Dropdown options inside compact interval select must remain readable"
  );
  assert.match(
    css,
    /\[data-popout="1"\]\s+\.keepalive-interval-wrap,/,
    "Popout slim mode must also hide .keepalive-interval-wrap"
  );
  // Wide topbar keeps quota card on the left and stacked controls on the right (scoped away from popout)
  assert.match(
    css,
    /html:not\(\[data-popout="1"\]\)\s+\.topbar\s*>\s*\.topbar-row:nth-of-type\(2\):has\(>\s*#quota-header-card:not\(\.hidden\)\)\s+\.topbar-controls-stack\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*flex-end;/s,
    "Wide topbar must keep right-aligned stacked controls without affecting popout mode"
  );
  assert.match(
    css,
    /\.quota-header-card\s*\{[^}]*margin-right:\s*auto;/s,
    "Wide topbar quota card must stay anchored on the left"
  );
  // Narrow sidebar single-row quota header card shrinks to fit-content and aligns right
  assert.match(
    css,
    /@media\s*\(max-width:\s*569px\)\s*\{[\s\S]*?\.quota-header-card\s*\{[^}]*width:\s*fit-content;[^}]*margin-left:\s*auto;[^}]*margin-right:\s*0;/s,
    "Narrow single-row quota card must shrink to fit-content and align to the right edge"
  );
  assert.match(
    css,
    /@media\s*\(max-width:\s*569px\)\s*\{[\s\S]*?html:not\(\[data-popout="1"\]\)\s+\.topbar\s*>\s*\.topbar-row:nth-of-type\(2\):has\(>\s*#quota-header-card:not\(\.hidden\)\)\s+\.topbar-controls-stack\s*\{[^}]*flex:\s*1\s+1\s+100%;/s,
    "Narrow sidebar must wrap stacked controls onto their own full-width row below the quota card"
  );
  assert.match(
    css,
    /@media\s*\(max-width:\s*569px\)\s*\{[\s\S]*?\.quota-header-card\s+\.quota-mini-row\s*\{[^}]*minmax\(18px,\s*28px\)/s,
    "Single-row quota card must tighten mini progress track width"
  );
  // Popover prevents vertical clipping in short ?popout=1 windows via max-height scroll + 2-column compact palette grid
  assert.match(
    css,
    /\.appearance-menu-popover\s*\{[^}]*max-height:\s*calc\(100vh\s*-\s*42px\);[^}]*overflow-y:\s*auto;/s,
    "Appearance popover must bound height and allow scrolling on short viewports"
  );
  assert.match(
    css,
    /\[data-popout="1"\]\s+\.appearance-menu-popover\s*\{[^}]*max-height:\s*calc\(100vh\s*-\s*34px\);/s,
    "Popout appearance popover must bound height within compact companion window"
  );
  assert.match(
    css,
    /\[data-popout="1"\]\s+\.appearance-palette-list\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s,
    "Popout appearance popover must arrange palettes in a 2-column compact grid so light/dark controls remain reachable"
  );

  // Runtime dropdown selection, active sync, bilingual tooltip, outside-click & Escape close
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const storage = new Map();
  const docElAttrs = new Map();
  const docEl = {
    lang: "en",
    dataset: {},
    setAttribute: (k, v) => docElAttrs.set(k, String(v)),
    getAttribute: (k) => docElAttrs.get(k) || null,
    removeAttribute: (k) => docElAttrs.delete(k)
  };

  let triggerFocused = false;
  const foldListeners = new Map();
  const insideNode = { id: "inside-option" };
  const outsideNode = { id: "outside-area" };
  const foldEl = Object.assign(makeEl("appearance-menu-fold"), {
    open: false,
    contains: (node) => node === insideNode,
    addEventListener: (ev, fn) => foldListeners.set(ev, fn)
  });
  const menuBtn = Object.assign(makeEl("appearance-menu-btn", ["is-macaron"]), {
    focus: () => { triggerFocused = true; }
  });
  const paletteOptEls = [
    ["macaron", makeEl("appearance-palette-macaron", ["is-active"])],
    ["sakura", makeEl("appearance-palette-sakura")],
    ["unit00", makeEl("appearance-palette-unit00")],
    ["candy", makeEl("appearance-palette-candy")],
    ["classic", makeEl("appearance-palette-classic")]
  ];
  for (const [k, el] of paletteOptEls) el.setAttribute("data-palette-option", k);
  const themeOptEls = [
    ["auto", makeEl("appearance-theme-auto", ["is-active"])],
    ["light", makeEl("appearance-theme-light")],
    ["mocha", makeEl("appearance-theme-mocha")]
  ];
  for (const [k, el] of themeOptEls) el.setAttribute("data-theme-option", k);

  const els = new Map([
    ["appearance-menu-fold", foldEl],
    ["appearance-menu-btn", menuBtn],
    ["palette-icon-macaron", makeEl("palette-icon-macaron")],
    ["palette-icon-sakura", makeEl("palette-icon-sakura", ["hidden"])],
    ["palette-icon-unit00", makeEl("palette-icon-unit00", ["hidden"])],
    ["palette-icon-kairos", makeEl("palette-icon-kairos", ["hidden"])],
    ["palette-icon-pandora", makeEl("palette-icon-pandora", ["hidden"])],
    ["palette-icon-echo3", makeEl("palette-icon-echo3", ["hidden"])],
    ["palette-icon-candy", makeEl("palette-icon-candy", ["hidden"])],
    ["palette-icon-classic", makeEl("palette-icon-classic", ["hidden"])],
    ["theme-icon-auto", makeEl("theme-icon-auto")],
    ["theme-icon-light", makeEl("theme-icon-light", ["hidden"])],
    ["theme-icon-mocha", makeEl("theme-icon-mocha", ["hidden"])],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")],
    ...paletteOptEls.map(([k, el]) => [`appearance-palette-${k}`, el]),
    ...themeOptEls.map(([k, el]) => [`appearance-theme-${k}`, el])
  ]);
  const docListeners = new Map();
  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, URL, URLSearchParams, Headers, Promise,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: () => new Promise(() => {}),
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
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "[data-palette-option]") return paletteOptEls.map(([, el]) => el);
        if (sel === "[data-theme-option]") return themeOptEls.map(([, el]) => el);
        return [];
      },
      addEventListener: (ev, fn) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev).add(fn);
      }
    },
    window: {
      innerWidth: 820,
      innerHeight: 900,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "" },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  // Initial state: Macaron + Auto
  assert.equal(menuBtn.dataset.palette, "macaron");
  assert.equal(menuBtn.dataset.themeMode, "auto");
  assert.equal(menuBtn.getAttribute("aria-expanded"), "false");
  assert.ok(menuBtn.title.includes("Macaron") && menuBtn.title.includes("Auto"), `Unexpected EN tip: ${menuBtn.title}`);
  assert.equal(els.get("appearance-palette-macaron").getAttribute("aria-checked"), "true");
  assert.equal(els.get("appearance-theme-auto").getAttribute("aria-checked"), "true");

  // Open dropdown and select Sakura + Mocha in one open session (stays open for multi-axis preview)
  foldEl.open = true;
  foldListeners.get("toggle")?.();
  assert.equal(menuBtn.getAttribute("aria-expanded"), "true");

  sandbox.selectPaletteMode("sakura");
  assert.equal(docEl.getAttribute("data-palette"), "sakura");
  assert.equal(storage.get("agy-dart-ui-palette"), "sakura");
  assert.equal(foldEl.open, true, "Selecting a palette should keep the appearance dropdown open");
  assert.equal(menuBtn.classList.contains("is-sakura"), true);
  assert.equal(menuBtn.classList.contains("is-macaron"), false);
  assert.equal(els.get("appearance-palette-sakura").classList.contains("is-active"), true);
  assert.equal(els.get("appearance-palette-sakura").getAttribute("aria-checked"), "true");
  assert.equal(els.get("appearance-palette-macaron").classList.contains("is-active"), false);
  assert.equal(els.get("palette-icon-sakura").classList.contains("hidden"), false);
  assert.equal(els.get("palette-icon-macaron").classList.contains("hidden"), true);

  sandbox.selectThemeMode("mocha");
  assert.equal(docEl.getAttribute("data-theme"), "mocha");
  assert.equal(storage.get("agy-dart-ui-theme"), "mocha");
  assert.equal(foldEl.open, true, "Selecting a theme mode should keep the appearance dropdown open");
  assert.equal(els.get("appearance-theme-mocha").classList.contains("is-active"), true);
  assert.equal(els.get("appearance-theme-mocha").getAttribute("aria-checked"), "true");
  assert.equal(els.get("appearance-theme-auto").classList.contains("is-active"), false);
  assert.equal(els.get("theme-icon-mocha").classList.contains("hidden"), false);
  assert.equal(els.get("theme-icon-auto").classList.contains("hidden"), true);

  // Language switch updates dropdown trigger tooltip
  sandbox.setLanguage("zh", false);
  assert.ok(menuBtn.title.includes("樱花粉雪") && menuBtn.title.includes("Mocha"), `Unexpected ZH tip: ${menuBtn.title}`);
  assert.equal(menuBtn.getAttribute("aria-label"), menuBtn.title);

  // Clicking inside does not close; clicking outside closes
  for (const fn of docListeners.get("click") || []) fn({ target: insideNode });
  assert.equal(foldEl.open, true, "Click inside appearance menu must keep it open");
  for (const fn of docListeners.get("click") || []) fn({ target: outsideNode });
  assert.equal(foldEl.open, false, "Click outside appearance menu must close it");
  assert.equal(menuBtn.getAttribute("aria-expanded"), "false");

  // Reopen and press Escape -> closes and restores focus to trigger
  foldEl.open = true;
  foldListeners.get("toggle")?.();
  triggerFocused = false;
  for (const fn of docListeners.get("keydown") || []) fn({ key: "Escape" });
  assert.equal(foldEl.open, false, "Escape key must close appearance menu");
  assert.equal(menuBtn.getAttribute("aria-expanded"), "false");
  assert.equal(triggerFocused, true, "Escape key must restore focus to #appearance-menu-btn");
});

test("8. Borderlands comic-ink palettes (Kairos BL4, Pandora BL2, ECHO-3 BL3): tokens, font lock, WCAG AA contrast, anti-FOUC, comic linework & inked button text", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const rootVars = new Set([...css.match(/:root\s*\{([\s\S]*?)\}/)[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  const u00DarkEnd = css.indexOf(':root[data-palette="unit00"][data-theme="mocha"]');
  const media390Idx = css.indexOf("@media (max-width: 390px)");

  const readHex = (block, token) => {
    const m = block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `Expected hex token ${token}`);
    return m[1];
  };

  let prevIdx = u00DarkEnd;
  for (const [pal, label] of [["kairos", "Kairos BL4"], ["pandora", "Pandora BL2"], ["echo3", "ECHO-3 BL3"]]) {
    for (const [mode, isDark] of [["light", false], ["mocha", true]]) {
      const match = css.match(new RegExp(`:root\\[data-palette="${pal}"\\]\\[data-theme="${mode}"\\]\\s*\\{([\\s\\S]*?)\\}`));
      assert.ok(match, `CSS must define ${label} ${mode} token block`);
      assert.ok(match.index > prevIdx && match.index < media390Idx, `${label} ${mode} must cascade after Unit-00 and before @media (max-width: 390px)`);
      prevIdx = match.index;

      const block = match[1];
      assert.match(block, /--font-sans:\s*'Source Han Sans CN',\s*sans-serif;/, `${label} ${mode} must lock --font-sans to Source Han Sans CN`);
      assert.match(block, /--font-mono:\s*'Source Han Sans CN',\s*sans-serif;/, `${label} ${mode} must lock --font-mono to Source Han Sans CN`);
      const fontDecls = [...block.matchAll(/(?:--font-[a-z-]+|font-family)\s*:\s*([^;]+);/gi)].map((m) => m[1].trim());
      assert.ok(fontDecls.length === 2 && fontDecls.every((val) => val === "'Source Han Sans CN', sans-serif"), `${label} ${mode} must allowlist only Source Han Sans CN`);
      const overridden = [...block.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]);
      assert.ok(overridden.length >= 80, `${label} ${mode} must map full dashboard token surface`);
      for (const v of overridden) {
        assert.ok(rootVars.has(v), `${label} ${mode} variable ${v} must exist in :root`);
      }

      const checks = isDark
        ? [
            [`${label} dark placeholder`, readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
            [`${label} dark primary`, readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
            [`${label} dark secondary`, readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
            [`${label} dark muted`, readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
            [`${label} dark btn fg/accent`, readHex(block, "--accent-fg"), readHex(block, "--accent")],
            [`${label} dark btn fg/hover`, readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
            [`${label} dark accent-text`, readHex(block, "--accent-text"), readHex(block, "--bg-panel")],
            [`${label} dark ok-text`, readHex(block, "--ok-text"), readHex(block, "--bg-panel")],
            [`${label} dark warn-text`, readHex(block, "--warn-text"), readHex(block, "--bg-panel")],
            [`${label} dark danger-text`, readHex(block, "--danger-text"), readHex(block, "--bg-panel")]
          ]
        : [
            [`${label} light placeholder`, readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
            [`${label} light primary`, readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
            [`${label} light secondary`, readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
            [`${label} light muted`, readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
            [`${label} light btn fg/accent`, readHex(block, "--accent-fg"), readHex(block, "--accent")],
            [`${label} light btn fg/hover`, readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
            [`${label} light accent-text`, readHex(block, "--accent-text"), readHex(block, "--accent-soft")],
            [`${label} light ok-text`, readHex(block, "--ok-text"), readHex(block, "--ok-soft")],
            [`${label} light warn-text`, readHex(block, "--warn-text"), readHex(block, "--warn-soft")],
            [`${label} light danger-text`, readHex(block, "--danger-text"), readHex(block, "--danger-soft")]
          ];
      for (const [desc, fg, bg] of checks) {
        const ratio = wcagContrast(fg, bg);
        assert.ok(ratio >= 4.5, `${desc} must meet WCAG AA >= 4.5:1, got ${ratio.toFixed(2)}:1 (${fg} on ${bg})`);
      }
    }
  }

  // Comic-ink linework, cross-hatching shadow, hazard stripe, and paint-order stroke-fill inked button typography
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.btn-primary\s*\{[^}]*-webkit-text-stroke:[^;]+;[^}]*paint-order:\s*stroke\s+fill;/s);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\):not\(\[data-popout="1"\]\)\s*\.ctx-overview-box::after/);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\):not\(\[data-popout="1"\]\)\s*\.topbar::after/);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\[data-popout="1"\]\s*\.topbar/);

  // Anti-FOUC head script restores all 3 Borderlands palettes & updates theme-color meta
  const headInitCode = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i)[1];
  for (const [pal, mode, expectedHex] of [
    ["kairos", "light", "#E9EDF3"],
    ["kairos", "mocha", "#0E1117"],
    ["pandora", "light", "#EDE1C5"],
    ["pandora", "mocha", "#14171D"],
    ["echo3", "light", "#E4EEF6"],
    ["echo3", "mocha", "#0A0B1E"]
  ]) {
    const attrs = new Map();
    let metaContent = "";
    const root = { dataset: {}, setAttribute: (k, v) => attrs.set(k, String(v)) };
    const ctx = {
      localStorage: { getItem: (k) => (k === "agy-dart-ui-theme" ? mode : k === "agy-dart-ui-palette" ? pal : null) },
      window: { matchMedia: () => ({ matches: false }) },
      document: {
        documentElement: root,
        getElementById: (id) => (id === "theme-color-meta" ? { setAttribute: (_k, v) => { metaContent = v; } } : null)
      }
    };
    vm.createContext(ctx);
    vm.runInContext(headInitCode, ctx);
    assert.equal(attrs.get("data-palette"), pal);
    assert.equal(attrs.get("data-theme"), mode);
    assert.equal(metaContent, expectedHex);
  }
});

test("9. Borderlands 3-round upgrade: CSS stage/cel/halftone/motion rules, ghost DOM, reduced-motion guard & gated app.js HUD motion", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];

  // A. HTML ghost bar element sits inside .ctx-usage-track directly before #kv-ctx-bar-fill
  assert.match(
    html,
    /<div class="ctx-usage-track">\s*<div id="kv-ctx-bar-ghost" class="ctx-usage-fill-ghost" aria-hidden="true" style="width:\s*0%;"><\/div>\s*<div id="kv-ctx-bar-fill" class="ctx-usage-fill"/s,
    "index.html must mount #kv-ctx-bar-ghost before #kv-ctx-bar-fill inside .ctx-usage-track"
  );

  // B. Open-source font hard lock across the entire Borderlands refinement section (zero forbidden font names even in comments)
  const blSectionIdx = css.indexOf("/* Borderlands Comic-Ink Linework Refinements");
  assert.ok(blSectionIdx > 0, "Borderlands refinement section must exist");
  const media390Idx = css.indexOf("@media (max-width: 390px)");
  const blSection = css.slice(blSectionIdx, media390Idx);
  for (const forbidden of [
    "Microsoft YaHei", "PingFang", "Hiragino", "SimSun", "SimHei", "FangSong", "KaiTi", "DengXian",
    "Bahnschrift", "Consolas", "Segoe UI", "Arial", "Helvetica", "Times New Roman", "Cambria", "Georgia", "SF Pro", "SF Mono", "Menlo", "Monaco"
  ]) {
    assert.equal(blSection.includes(forbidden), false, `Borderlands CSS section must never mention forbidden font: ${forbidden}`);
  }

  // C. Round 1 CSS invariants: stage lighting + blueprint grid + edge-gathered dots + two-step hero drop + Bold 700 button text + composable shadows + L-bracket + skewed title + segmented track
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*body\s*\{[^}]*var\(--bl-glow[^}]*var\(--bl-vignette[^}]*var\(--bl-grid[^}]*24px 24px/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*body::before\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*0;[^}]*mask-image:\s*radial-gradient/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.shell\s*\{[^}]*z-index:\s*1;[^}]*background:\s*transparent;/s);
  assert.match(blSection, /\.ctx-hero-tokens[\s\S]*?text-shadow:\s*2px 2px 0 var\(--bl-ink-stroke\),\s*3\.5px 3\.5px 0 var\(--bl-hero-drop\);/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-hero-tokens\s*\{[^}]*display:\s*inline-block;[^}]*transform:\s*skewX\(-7deg\);/s);
  assert.match(blSection, /\.btn-primary\s*\{[^}]*font-weight:\s*700;[^}]*-webkit-text-stroke:\s*2\.6px var\(--bl-ink-stroke\);[^}]*paint-order:\s*stroke fill;[^}]*--bl-btn-inset:[^}]*var\(--bl-cel-hi\)[^}]*var\(--bl-cel-lo\)/s);
  assert.match(blSection, /\.btn-secondary[\s\S]*?font-weight:\s*700;[^}]*-webkit-text-stroke:\s*2\.2px var\(--bl-ink-stroke\);[^}]*paint-order:\s*stroke fill;/s);
  assert.match(blSection, /--_bl-lift:\s*var\(--bl-lift,\s*2px\);[^}]*box-shadow:\s*var\(--bl-btn-inset,\s*0 0 #0000\),\s*var\(--_bl-lift\)\s*var\(--_bl-lift\)\s*0\s*var\(--border-strong\);/s);
  assert.match(blSection, /:focus-visible\s*\{[^}]*outline:\s*2\.5px solid var\(--focus-ring\);/s);
  assert.match(blSection, /\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*not-allowed;[^}]*--_bl-lift:\s*0px;/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-overview-box::before[\s\S]*?top:\s*-5px;[^}]*left:\s*-5px;[^}]*width:\s*18px;[^}]*height:\s*18px;/s);
  assert.match(blSection, /\.band-title::before[\s\S]*?width:\s*8px;[^}]*height:\s*11px;[^}]*transform:\s*skewX\(-14deg\);/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.meta-tag\s*\{[^}]*box-shadow:\s*1\.5px 1\.5px 0 var\(--bl-ink-stroke\);/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-usage-track\s*\{[^}]*height:\s*11px;[^}]*border:\s*2px solid var\(--border-strong\);/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-usage-track::after\s*\{[^}]*repeating-linear-gradient\(90deg/s);
  assert.match(blSection, /\.ctx-usage-fill[\s\S]*?\.ttl-fill\s*\{[^}]*inset 0 2px 0 var\(--bl-cel-hi\)[^}]*2px 0 0 var\(--border-strong\)/s);
  assert.match(blSection, /\.comp-bar\s*\{[^}]*height:\s*12px;/s);
  assert.match(blSection, /\.comp-seg\s*\{[^}]*border-right:\s*1\.5px solid var\(--border-strong\);[^}]*var\(--bl-cel-hi\)/s);

  // D. Round 2 CSS invariants: spotlight left bar + graduated halftone + flat kpi-strip + box-shadow ok aura + glint sweep
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-spotlight-box\s*\{[^}]*isolation:\s*isolate;[^}]*border-left:\s*5px solid var\(--edge-ctx\);/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-spotlight-box::before\s*\{[^}]*background-blend-mode:\s*screen;[^}]*filter:\s*contrast\(20\);[^}]*mix-blend-mode:\s*multiply;/s);
  assert.match(blSection, /\[data-theme="mocha"\]:not\(\[data-popout="1"\]\)\s*\.ctx-spotlight-box::before\s*\{[^}]*filter:\s*contrast\(20\)\s*invert\(1\);[^}]*mix-blend-mode:\s*screen;/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*#ctx-overview-box\.is-ok\s*\{[^}]*box-shadow:[^}]*var\(--bl-ok-aura\)/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-spotlight-box::after\s*\{[^}]*animation:\s*bl-loot-glint 5\.8s/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.kpi-strip\s*\{[^}]*box-shadow:\s*none;/s);

  // E. Round 3 CSS invariants: ghost hidden by default, spring fill, low pulse, nudge/shake, pop, float-num & prefers-reduced-motion guard
  assert.match(blSection, /\.ctx-usage-fill-ghost\s*\{\s*display:\s*none;\s*\}/);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-usage-fill-ghost\s*\{[^}]*transition:\s*width 680ms cubic-bezier\(0\.4,\s*0,\s*0\.2,\s*1\)\s*300ms;/s);
  assert.match(blSection, /:not\(\[data-popout="1"\]\)\s*\.ctx-usage-fill\s*\{[^}]*transition:\s*width 460ms cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/s);
  assert.match(blSection, /@keyframes bl-low-pulse/);
  assert.match(blSection, /@keyframes bl-nudge\s*\{[^}]*translate:/s);
  assert.match(blSection, /@keyframes bl-shake\s*\{[^}]*translate:/s);
  assert.match(blSection, /@keyframes bl-pop\s*\{[^}]*scale:\s*1\.3;/s);
  assert.match(blSection, /@keyframes bl-float-up\s*\{[^}]*translate:/s);
  assert.match(blSection, /\.keepalive-group\s+\.toggle-chip:hover:not\(:disabled\):not\(\[aria-disabled="true"\]\)/);
  assert.match(blSection, /\.keepalive-group\s+\.toggle-chip:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)/);
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.ctx-spotlight-box::after[\s\S]*?\.ctx-usage-fill\.is-critical[\s\S]*?\.guidance-bar\.bl-hit-nudge[\s\S]*?\.guidance-bar\.bl-hit-shake[\s\S]*?\.bl-pop[\s\S]*?\.bl-float-num,\s*:is\([^)]+\):not\(\[data-popout="1"\]\)\s*\.ctx-usage-fill-ghost\s*\{[^}]*display:\s*none;/s,
    "prefers-reduced-motion must guard all Borderlands animations and hide ghost/float elements"
  );

  // F. Runtime app.js HUD motion gating, transition-only firing, float cap & auto-cleanup
  function createHudHarness({ palette = "kairos", popout = false, reducedMotion = false } = {}) {
    const timers = new Map();
    let nextTid = 1;
    const docElAttrs = new Map([["data-palette", palette], ["data-theme", "mocha"]]);
    if (popout) docElAttrs.set("data-popout", "1");

    const makeRichEl = (id, initialClasses = []) => {
      const listeners = new Map();
      const children = [];
      let cls = initialClasses.join(" ");
      const el = {
        id,
        textContent: "",
        innerText: "",
        innerHTML: "",
        title: "",
        value: "",
        offsetWidth: 120,
        parentElement: null,
        parentNode: null,
        children,
        options: [],
        dataset: {},
        style: {},
        get className() {
          return cls;
        },
        set className(v) {
          cls = String(v || "");
        },
        classList: {
          add(...cs) {
            const set = new Set(cls.split(/\s+/).filter(Boolean));
            for (const c of cs) if (c) set.add(c);
            cls = Array.from(set).join(" ");
          },
          remove(...cs) {
            const set = new Set(cls.split(/\s+/).filter(Boolean));
            for (const c of cs) set.delete(c);
            cls = Array.from(set).join(" ");
          },
          contains(c) {
            return cls.split(/\s+/).includes(c);
          }
        },
        attributes: new Map(),
        setAttribute(k, v) { this.attributes.set(k, String(v)); },
        getAttribute(k) { return this.attributes.get(k) || ""; },
        removeAttribute(k) { this.attributes.delete(k); },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        dispatch(type) {
          for (const fn of Array.from(listeners.get(type) || [])) {
            listeners.get(type)?.delete(fn);
            fn({ type, target: el });
          }
        },
        appendChild(child) {
          child.parentElement = el;
          child.parentNode = el;
          children.push(child);
          return child;
        },
        removeChild(child) {
          const i = children.indexOf(child);
          if (i >= 0) children.splice(i, 1);
          child.parentElement = null;
          child.parentNode = null;
          return child;
        },
        remove() {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      };
      return el;
    };

    const heroMainEl = makeRichEl("ctx-hero-main", ["ctx-hero-main"]);
    const ctxTokensEl = makeRichEl("kv-ctx-tokens", ["ctx-hero-tokens"]);
    heroMainEl.appendChild(ctxTokensEl);
    const barGhostEl = makeRichEl("kv-ctx-bar-ghost", ["ctx-usage-fill-ghost"]);
    barGhostEl.style.width = "0%";
    const barFillEl = makeRichEl("kv-ctx-bar-fill", ["ctx-usage-fill"]);
    const guidanceBarEl = makeRichEl("kv-guidance-bar", ["guidance-bar", "is-neutral"]);
    const guidanceTextEl = makeRichEl("kv-guidance-text", ["guidance-text"]);
    const ctxBoxEl = makeRichEl("ctx-overview-box", ["ctx-overview-box", "is-ok"]);
    const ctxPctEl = makeRichEl("kv-ctx-pct", ["ctx-hero-pct"]);
    const els = new Map([
      ["kv-ctx-tokens", ctxTokensEl],
      ["kv-ctx-bar-ghost", barGhostEl],
      ["kv-ctx-bar-fill", barFillEl],
      ["kv-guidance-bar", guidanceBarEl],
      ["kv-guidance-text", guidanceTextEl],
      ["ctx-overview-box", ctxBoxEl],
      ["kv-ctx-pct", ctxPctEl]
    ]);

    const storage = new Map([["agy-dart-ui-palette", palette], ["agy-dart-ui-theme", "mocha"]]);
    const docEl = {
      lang: "en",
      dataset: {},
      setAttribute: (k, v) => docElAttrs.set(k, String(v)),
      getAttribute: (k) => (docElAttrs.has(k) ? docElAttrs.get(k) : null),
      removeAttribute: (k) => docElAttrs.delete(k)
    };
    const sandbox = {
      console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, URL, URLSearchParams, Headers, Promise,
      setTimeout: (fn, ms) => {
        const id = nextTid++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout: (id) => { timers.delete(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      fetch: () => new Promise(() => {}),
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
        querySelector: (sel) => (sel === ".ctx-hero-main" ? heroMainEl : null),
        querySelectorAll: () => [],
        createElement: (tag) => makeRichEl(`dyn-${tag}`),
        addEventListener: () => {}
      },
      window: {
        innerWidth: 820,
        innerHeight: 900,
        scrollY: 0,
        scrollTo: () => {},
        location: { origin: "http://127.0.0.1:18765", pathname: "/", search: popout ? "?popout=1" : "" },
        matchMedia: (q) => ({
          matches: String(q || "").includes("prefers-reduced-motion") ? reducedMotion : false,
          addEventListener: () => {},
          removeEventListener: () => {}
        }),
        addEventListener: () => {},
        removeEventListener: () => {}
      }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(mainScript, sandbox);
    const activeFloats = () => heroMainEl.children.filter((c) => c.classList.contains("bl-float-num"));
    const flushTimers = () => {
      for (const [id, t] of Array.from(timers.entries())) {
        timers.delete(id);
        t.fn();
      }
    };
    return { sandbox, ctxTokensEl, barGhostEl, barFillEl, guidanceBarEl, activeFloats, flushTimers, timers };
  }

  const makeKv = (convId, tokens, watermark = "ok", extra = {}) => ({
    resolvedConversationId: convId,
    transcriptFound: true,
    turnsWithUsage: 5,
    currentContextTokens: tokens,
    modelProfile: { windowTokens: 200000, id: "claude-sonnet" },
    watermark,
    warnTokens: 130000,
    criticalTokens: 160000,
    weightedHitRate: 0.9,
    cacheTemperature: "hot",
    ttlStatus: "warm",
    ttlRemainingSec: 200,
    cacheTtlSec: 300,
    ...extra
  });

  // F1. Non-Borderlands (macaron), popout (?popout=1), and prefers-reduced-motion must suppress all HUD motion
  for (const cfg of [
    { name: "macaron", palette: "macaron", popout: false, reducedMotion: false },
    { name: "popout", palette: "kairos", popout: true, reducedMotion: false },
    { name: "reduced-motion", palette: "kairos", popout: false, reducedMotion: true }
  ]) {
    const h = createHudHarness(cfg);
    h.sandbox.renderKvCacheCard(makeKv("conv-a", 80000, "ok"));
    h.sandbox.renderKvCacheCard(makeKv("conv-a", 170000, "critical"));
    assert.equal(h.barGhostEl.style.width, "0%", `${cfg.name} must not mutate ghost bar width`);
    assert.equal(h.ctxTokensEl.classList.contains("bl-pop"), false, `${cfg.name} must not add .bl-pop`);
    assert.equal(h.activeFloats().length, 0, `${cfg.name} must not spawn .bl-float-num`);
    assert.equal(h.guidanceBarEl.classList.contains("bl-hit-nudge"), false, `${cfg.name} must not nudge guidance`);
    assert.equal(h.guidanceBarEl.classList.contains("bl-hit-shake"), false, `${cfg.name} must not shake guidance`);
  }

  // F2. Borderlands non-popout active flow: initial paint baseline, idempotent polls, >=1k threshold, cap=1, heal/crit variants, animationend + timeout cleanup, tone transitions & conv switch reset
  const bl = createHudHarness({ palette: "kairos", popout: false, reducedMotion: false });
  // Initial paint: sets baseline, snaps ghost, ZERO pop/float/shake
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 80000, "ok"));
  assert.equal(bl.barGhostEl.style.width, "40.0%");
  assert.equal(bl.barGhostEl.classList.contains("is-snap"), false);
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), false, "initial paint must not pop");
  assert.equal(bl.activeFloats().length, 0, "initial paint must not spawn float");
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-nudge"), false);
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-shake"), false);

  // Identical poll tick: zero animations
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 80000, "ok"));
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), false);
  assert.equal(bl.activeFloats().length, 0);

  // Sub-1000 delta: zero animations
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 80600, "ok"));
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), false);
  assert.equal(bl.activeFloats().length, 0);

  // +20k normal jump: pops & spawns 1 default float
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 100600, "ok"));
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), true);
  assert.equal(bl.activeFloats().length, 1);
  assert.equal(bl.activeFloats()[0].textContent, "+20k");
  assert.equal(bl.activeFloats()[0].classList.contains("is-crit"), false);
  assert.equal(bl.activeFloats()[0].classList.contains("is-heal"), false);
  assert.equal(bl.barGhostEl.style.width, "50.3%");

  // Rapid second jump into critical redline before prior float ends: capped at 1 active float, switches to .is-crit, and guidance shakes on real tone transition
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 165600, "critical"));
  assert.equal(bl.activeFloats().length, 1, "active floating numbers must be capped at 1");
  assert.equal(bl.activeFloats()[0].textContent, "+65k");
  assert.equal(bl.activeFloats()[0].classList.contains("is-crit"), true);
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-shake"), true, "transition into danger must trigger .bl-hit-shake");

  // animationend cleans up float & hit classes; repeating same critical poll must NOT re-trigger shake
  bl.activeFloats()[0].dispatch("animationend");
  bl.guidanceBarEl.dispatch("animationend");
  bl.ctxTokensEl.dispatch("animationend");
  assert.equal(bl.activeFloats().length, 0);
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-shake"), false);
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), false);
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 165600, "critical"));
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-shake"), false, "identical critical poll must not re-shake");
  assert.equal(bl.activeFloats().length, 0);

  // Compaction decrease (-32.5k) into warn guidance: spawns .is-heal float + triggers .bl-hit-nudge; timeout fallback removes both
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 133100, "warn", { compactAdvice: "high_reasoning_purify" }));
  assert.equal(bl.activeFloats().length, 1);
  assert.equal(bl.activeFloats()[0].textContent, "\u221232.5k");
  assert.equal(bl.activeFloats()[0].classList.contains("is-heal"), true);
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-nudge"), true, "transition into warn must trigger .bl-hit-nudge");
  bl.flushTimers();
  assert.equal(bl.activeFloats().length, 0, "timeout fallback must auto-clean floating number");
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-nudge"), false);

  // Repeat identical warn poll must NOT re-trigger nudge
  bl.sandbox.renderKvCacheCard(makeKv("conv-1", 133100, "warn", { compactAdvice: "high_reasoning_purify" }));
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-nudge"), false, "identical warn poll must not re-nudge");

  // Conversation switch to conv-2 already in critical: resets baseline with zero false pop/float/shake
  bl.sandbox.renderKvCacheCard(makeKv("conv-2", 180000, "critical"));
  assert.equal(bl.barGhostEl.style.width, "90.0%");
  assert.equal(bl.ctxTokensEl.classList.contains("bl-pop"), false, "switching conversation must not pop");
  assert.equal(bl.activeFloats().length, 0, "switching conversation must not spawn float");
  assert.equal(bl.guidanceBarEl.classList.contains("bl-hit-shake"), false, "switching conversation must not shake");
});

test("10. Candy Window (8th palette): tokens, cascade, font lock, WCAG AA >= 4.5, anti-FOUC, dot-grid & candy titlebars, popout rules & macaron default intact", () => {
  const html = readDashboardHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/i)[1];
  const rootVars = new Set([...css.match(/:root\s*\{([\s\S]*?)\}/)[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  const echo3DarkIdx = css.indexOf(':root[data-palette="echo3"][data-theme="mocha"]');
  const media390Idx = css.indexOf("@media (max-width: 390px)");
  assert.ok(echo3DarkIdx > 0 && media390Idx > echo3DarkIdx, "Baseline echo3 mocha and @media (max-width: 390px) anchors must exist");

  const readHex = (block, token) => {
    const m = block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `Expected hex token ${token}`);
    return m[1];
  };

  let prevIdx = echo3DarkIdx;
  for (const [mode, isDark] of [["light", false], ["mocha", true]]) {
    const match = css.match(new RegExp(`:root\\[data-palette="candy"\\]\\[data-theme="${mode}"\\]\\s*\\{([\\s\\S]*?)\\}`));
    assert.ok(match, `CSS must define Candy Window ${mode} token block`);
    assert.ok(match.index > prevIdx && match.index < media390Idx, `Candy Window ${mode} must cascade after echo3 mocha and before @media (max-width: 390px)`);
    prevIdx = match.index;

    const block = match[1];
    assert.match(block, /--font-sans:\s*'Source Han Sans CN',\s*sans-serif;/, `Candy ${mode} must lock --font-sans to Source Han Sans CN`);
    assert.match(block, /--font-mono:\s*'Source Han Sans CN',\s*sans-serif;/, `Candy ${mode} must lock --font-mono to Source Han Sans CN`);
    const fontDecls = [...block.matchAll(/(?:--font-[a-z-]+|font-family)\s*:\s*([^;]+);/gi)].map((m) => m[1].trim());
    assert.ok(fontDecls.length === 2 && fontDecls.every((val) => val === "'Source Han Sans CN', sans-serif"), `Candy ${mode} must allowlist only Source Han Sans CN`);
    const overridden = [...block.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]);
    assert.ok(overridden.length >= 80, `Candy ${mode} must map full dashboard token surface`);
    for (const v of overridden) {
      assert.ok(rootVars.has(v), `Candy ${mode} variable ${v} must exist in :root`);
    }

    const checks = isDark
      ? [
          ["Candy mocha placeholder", readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
          ["Candy mocha primary", readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
          ["Candy mocha secondary", readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
          ["Candy mocha muted", readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
          ["Candy mocha btn fg/accent", readHex(block, "--accent-fg"), readHex(block, "--accent")],
          ["Candy mocha btn fg/hover", readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
          ["Candy mocha accent-text", readHex(block, "--accent-text"), readHex(block, "--bg-panel")],
          ["Candy mocha ok-text", readHex(block, "--ok-text"), readHex(block, "--bg-panel")],
          ["Candy mocha warn-text", readHex(block, "--warn-text"), readHex(block, "--bg-panel")],
          ["Candy mocha danger-text", readHex(block, "--danger-text"), readHex(block, "--bg-panel")]
        ]
      : [
          ["Candy light placeholder", readHex(block, "--placeholder-color"), readHex(block, "--input-bg")],
          ["Candy light primary", readHex(block, "--text-primary"), readHex(block, "--bg-panel")],
          ["Candy light secondary", readHex(block, "--text-secondary"), readHex(block, "--bg-panel")],
          ["Candy light muted", readHex(block, "--text-muted"), readHex(block, "--bg-panel")],
          ["Candy light btn fg/accent", readHex(block, "--accent-fg"), readHex(block, "--accent")],
          ["Candy light btn fg/hover", readHex(block, "--accent-fg"), readHex(block, "--accent-hover")],
          ["Candy light accent-text", readHex(block, "--accent-text"), readHex(block, "--accent-soft")],
          ["Candy light ok-text", readHex(block, "--ok-text"), readHex(block, "--ok-soft")],
          ["Candy light warn-text", readHex(block, "--warn-text"), readHex(block, "--warn-soft")],
          ["Candy light danger-text", readHex(block, "--danger-text"), readHex(block, "--danger-soft")]
        ];
    for (const [desc, fg, bg] of checks) {
      const ratio = wcagContrast(fg, bg);
      assert.ok(ratio >= 4.5, `${desc} must meet WCAG AA >= 4.5:1, got ${ratio.toFixed(2)}:1 (${fg} on ${bg})`);
    }
  }

  // Candy Window refinement rules: dot-grid canvas, solid candy titlebars, safety head ghost pills, trigger .is-candy, popout compact rules, zero forbidden fonts
  const candySectionIdx = css.indexOf("/* Candy Window Neo-Brutalist Refinements");
  assert.ok(candySectionIdx > 0 && candySectionIdx < media390Idx, "Candy Window refinement section must appear before @media (max-width: 390px)");
  const candySection = css.slice(candySectionIdx, media390Idx);
  for (const forbidden of [
    "Microsoft YaHei", "PingFang", "Hiragino", "SimSun", "SimHei", "FangSong", "KaiTi", "DengXian",
    "Bahnschrift", "Consolas", "Segoe UI", "Arial", "Helvetica", "Times New Roman", "Cambria", "Georgia", "SF Pro", "SF Mono", "Menlo", "Monaco"
  ]) {
    assert.equal(candySection.includes(forbidden), false, `Candy CSS section must never mention forbidden font: ${forbidden}`);
  }
  assert.match(candySection, /\[data-palette="candy"\]\[data-theme="light"\]\s*body,[\s\S]*?radial-gradient\(rgba\(20,\s*20,\s*20,\s*0\.11\)\s*1px,\s*transparent\s*1px\)/);
  assert.match(candySection, /\[data-palette="candy"\]\[data-theme="light"\]\s*\.ctx-overview-box\s*>\s*\.band-head,[\s\S]*?background:\s*var\(--band-tint\);[\s\S]*?border-bottom:\s*1\.5px solid #141414;/);
  assert.match(candySection, /\[data-palette="candy"\]\[data-theme="light"\]\s*#safety-audit-card\s*>\s*\.safety-head-row\s+\.btn-ghost\s*\{[^}]*background:\s*#FFFFFF;[^}]*border:\s*1\.5px solid #141414;/s);
  assert.match(candySection, /\[data-palette="candy"\]\[data-theme="light"\]\s*\.icon-btn\.palette-btn\.is-candy\s*\{/);
  assert.match(css, /\[data-palette="candy"\]\[data-popout="1"\]\s*\.topbar\s*\{[^}]*background:\s*var\(--shell-bg\);[^}]*border-bottom:\s*none;/s);
  assert.match(css, /\[data-palette="candy"\]\[data-popout="1"\]\s*\.ctx-overview-box\s*\{[^}]*border-radius:\s*12px;/s);

  // Anti-FOUC head script restores candy & theme-color while empty storage keeps macaron default
  const headInitCode = html.match(/<script\s+data-theme-init>([\s\S]*?)<\/script>/i)[1];
  for (const [pal, mode, expectedPal, expectedHex] of [
    [null, null, "macaron", "#F4F4F0"],
    ["candy", "light", "candy", "#F4F4F0"],
    ["candy", "mocha", "candy", "#111520"]
  ]) {
    const attrs = new Map();
    let metaContent = "";
    const root = { dataset: {}, setAttribute: (k, v) => attrs.set(k, String(v)) };
    const ctx = {
      localStorage: { getItem: (k) => (k === "agy-dart-ui-theme" ? mode : k === "agy-dart-ui-palette" ? pal : null) },
      window: { matchMedia: () => ({ matches: false }) },
      document: {
        documentElement: root,
        getElementById: (id) => (id === "theme-color-meta" ? { setAttribute: (_k, v) => { metaContent = v; } } : null)
      }
    };
    vm.createContext(ctx);
    vm.runInContext(headInitCode, ctx);
    assert.equal(attrs.get("data-palette"), expectedPal);
    assert.equal(metaContent, expectedHex);
  }

  // Runtime selectPaletteMode('candy') updates menu trigger .is-candy, icon visibility & EN/ZH labels
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const storage = new Map();
  const docElAttrs = new Map();
  const docEl = {
    lang: "en",
    dataset: {},
    setAttribute: (k, v) => docElAttrs.set(k, String(v)),
    getAttribute: (k) => docElAttrs.get(k) || null,
    removeAttribute: (k) => docElAttrs.delete(k)
  };
  const menuBtn = makeEl("appearance-menu-btn", ["is-macaron"]);
  const candyOpt = makeEl("appearance-palette-candy");
  candyOpt.setAttribute("data-palette-option", "candy");
  const macOpt = makeEl("appearance-palette-macaron", ["is-active"]);
  macOpt.setAttribute("data-palette-option", "macaron");
  const els = new Map([
    ["appearance-menu-btn", menuBtn],
    ["appearance-palette-macaron", macOpt],
    ["appearance-palette-candy", candyOpt],
    ["palette-icon-macaron", makeEl("palette-icon-macaron")],
    ["palette-icon-candy", makeEl("palette-icon-candy", ["hidden"])],
    ["lang-zh-btn", makeEl("lang-zh-btn")],
    ["lang-en-btn", makeEl("lang-en-btn", ["is-active"])],
    ["cutoff-select", makeEl("cutoff-select")]
  ]);
  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, URL, URLSearchParams, Headers, Promise,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: () => new Promise(() => {}),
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
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === "[data-palette-option]" ? [macOpt, candyOpt] : []),
      addEventListener: () => {}
    },
    window: {
      innerWidth: 820,
      innerHeight: 900,
      scrollY: 0,
      scrollTo: () => {},
      location: { origin: "http://127.0.0.1:18765", pathname: "/", search: "" },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  assert.equal(docEl.getAttribute("data-palette"), "macaron", "Default palette must remain macaron");
  sandbox.selectPaletteMode("candy");
  assert.equal(docEl.getAttribute("data-palette"), "candy");
  assert.equal(storage.get("agy-dart-ui-palette"), "candy");
  assert.equal(menuBtn.classList.contains("is-candy"), true);
  assert.equal(menuBtn.classList.contains("is-macaron"), false);
  assert.equal(els.get("palette-icon-candy").classList.contains("hidden"), false);
  assert.equal(els.get("palette-icon-macaron").classList.contains("hidden"), true);
  assert.equal(candyOpt.getAttribute("aria-checked"), "true");
  assert.ok(menuBtn.title.includes("Candy Window"), `Expected EN Candy Window tooltip, got: ${menuBtn.title}`);
  sandbox.setLanguage("zh", false);
  assert.ok(menuBtn.title.includes("糖果弹窗"), `Expected ZH 糖果弹窗 tooltip, got: ${menuBtn.title}`);

  // Full-repo UI/SVG open-source font lock: Source Han Sans CN only across styles.css, diagnostics.html, and assets/*.svg
  const forbiddenFonts = [
    "Microsoft YaHei", "PingFang", "Hiragino", "SimSun", "SimHei", "FangSong", "KaiTi", "DengXian",
    "Bahnschrift", "Consolas", "Cascadia", "Segoe UI", "Roboto", "Arial", "Helvetica", "Times New Roman",
    "Cambria", "Georgia", "SF Pro", "SF Mono", "SFMono-Regular", "Menlo", "Monaco", "BlinkMacSystemFont",
    "-apple-system", "ui-monospace", "system-ui"
  ];
  const diagHtmlPath = path.resolve(ROOT, "context", "ui", "diagnostics.html");
  const diagHtml = fs.readFileSync(diagHtmlPath, "utf8");
  assert.ok(diagHtml.includes("'Source Han Sans CN', sans-serif"), "diagnostics.html must declare Source Han Sans CN");
  const svgNames = [
    "architecture-dark.svg",
    "architecture-dark.zh-CN.svg",
    "architecture-light.svg",
    "architecture-light.zh-CN.svg",
    "demo-comparison.svg",
    "demo-comparison.zh-CN.svg"
  ];
  const checkedFontTargets = [
    ["sidecars/dashboard/ui/styles.css", css],
    ["context/ui/diagnostics.html", diagHtml],
    ...svgNames.map((name) => [
      `assets/${name}`,
      fs.readFileSync(path.resolve(ROOT, "assets", name), "utf8")
    ])
  ];
  for (const [label, content] of checkedFontTargets) {
    assert.ok(content.includes("Source Han Sans CN"), `${label} must use Source Han Sans CN`);
    for (const forbidden of forbiddenFonts) {
      assert.equal(content.includes(forbidden), false, `${label} must never mention forbidden font: ${forbidden}`);
    }
  }
});
