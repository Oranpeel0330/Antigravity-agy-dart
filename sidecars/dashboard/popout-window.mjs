/**
 * Standalone auto-follow companion window ("独立小窗") launcher and Windows
 * topmost pin + DPI-aware compact bounds controller for the agy-dart dashboard.
 *
 * Security & portability invariants:
 *   - Accepts ONLY loopback HTTP URLs (`http://127.0.0.1:<port>/...`, `localhost`, `[::1]`).
 *   - Never invokes a shell (`shell: false`, `windowsHide: true`).
 *   - Win32 window focus / resize / topmost toggling targets ONLY Chromium or Firefox browser
 *     windows matching the companion title and launched with a dedicated profile.
 *   - Suppresses real OS spawns and profile disk writes under `node --test` unless custom
 *     hooks (`spawnFn`/`execFileFn`/`prepareProfileFn`/`isFirefoxProfileLockedFn`) are injected.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePopoutBrowser, parsePopoutBrowserPath } from "../../context/lib/config.js";
import { resolveVerifiedNativeIslandBinary, tripNativeIslandCircuit } from "./island-binary.mjs";

const __popoutModuleDir = path.dirname(fileURLToPath(import.meta.url));
export const POPOUT_ISLAND_WIN_SCRIPT = path.resolve(__popoutModuleDir, "popout-island-win.ps1");
export const POPOUT_ISLAND_MAC_SCRIPT = path.resolve(__popoutModuleDir, "popout-island-mac.js");

function sanitizeWindowsSystemRoot(rawRoot) {
  if (typeof rawRoot !== "string") return "";
  const trimmed = rawRoot.trim().replace(/[\\/]+$/, "");
  if (!trimmed || trimmed.length > 260) return "";
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return "";
  if (trimmed.startsWith("\\\\") || trimmed.includes("..")) return "";
  if (!/^[A-Za-z]:\\/.test(trimmed)) return "";
  return trimmed;
}

export function resolveWindowsSystemExecutable(
  relPath,
  fallbackName,
  { env = process.env, existsSync = null } = {}
) {
  const roots = [];
  const pushRoot = (r) => {
    const clean = sanitizeWindowsSystemRoot(r);
    if (clean && !roots.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      roots.push(clean);
    }
  };
  pushRoot(env?.SystemRoot);
  pushRoot(env?.SYSTEMROOT);
  pushRoot(env?.WINDIR);
  pushRoot(env?.windir);
  pushRoot(process.env.SystemRoot);
  pushRoot(process.env.WINDIR);
  pushRoot("C:\\Windows");

  const cleanRel = typeof relPath === "string" ? relPath.trim().replace(/^[\\/]+/, "") : "";
  if (!cleanRel) return fallbackName;

  for (const root of roots) {
    const candidate = path.win32.join(root, cleanRel);
    if (typeof existsSync === "function") {
      try {
        if (existsSync(candidate)) return candidate;
      } catch {}
    } else {
      return candidate;
    }
  }
  return fallbackName;
}

export const POPOUT_WINDOW_TITLE = "agy-dart Companion";
export const DEFAULT_POPOUT_WIDTH = 320;
export const DEFAULT_POPOUT_HEIGHT = 200;
const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const POPOUT_CHROME_THEMES = Object.freeze({
  "macaron:light": Object.freeze({
    dark: false,
    captionColor: "#F4F4F0",
    textColor: "#7A7A72",
    borderColor: "#DCDCD6"
  }),
  "macaron:mocha": Object.freeze({
    dark: true,
    captionColor: "#0F1116",
    textColor: "#7A8094",
    borderColor: "#242834"
  }),
  "sakura:light": Object.freeze({
    dark: false,
    captionColor: "#FFF5F8",
    textColor: "#85455A",
    borderColor: "#FFC2D1"
  }),
  "sakura:mocha": Object.freeze({
    dark: true,
    captionColor: "#1A0E14",
    textColor: "#C48EA2",
    borderColor: "#5C2E42"
  }),
  "unit00:light": Object.freeze({
    dark: false,
    captionColor: "#F8FCFF",
    textColor: "#3C6888",
    borderColor: "#BAD9EE"
  }),
  "unit00:mocha": Object.freeze({
    dark: true,
    captionColor: "#0A141E",
    textColor: "#82B0D2",
    borderColor: "#264866"
  }),
  "kairos:light": Object.freeze({
    dark: false,
    captionColor: "#E9EDF3",
    textColor: "#475569",
    borderColor: "#12161E"
  }),
  "kairos:mocha": Object.freeze({
    dark: true,
    captionColor: "#0E1117",
    textColor: "#8D9DB5",
    borderColor: "#3B4C69"
  }),
  "pandora:light": Object.freeze({
    dark: false,
    captionColor: "#EDE1C5",
    textColor: "#594B3B",
    borderColor: "#141414"
  }),
  "pandora:mocha": Object.freeze({
    dark: true,
    captionColor: "#14171D",
    textColor: "#94A6B5",
    borderColor: "#3B4C66"
  }),
  "echo3:light": Object.freeze({
    dark: false,
    captionColor: "#E4EEF6",
    textColor: "#47607E",
    borderColor: "#101929"
  }),
  "echo3:mocha": Object.freeze({
    dark: true,
    captionColor: "#0A0B1E",
    textColor: "#8CA9C4",
    borderColor: "#36716B"
  }),
  "candy:light": Object.freeze({
    dark: false,
    captionColor: "#F4F4F0",
    textColor: "#545760",
    borderColor: "#141414"
  }),
  "candy:mocha": Object.freeze({
    dark: true,
    captionColor: "#111520",
    textColor: "#9BA8C7",
    borderColor: "#384361"
  }),
  "classic:light": Object.freeze({
    dark: false,
    captionColor: "#EEF2F6",
    textColor: "#64748B",
    borderColor: "#CBD2DC"
  }),
  "classic:mocha": Object.freeze({
    dark: true,
    captionColor: "#09090F",
    textColor: "#6C7086",
    borderColor: "#1E1E2E"
  })
});

function sanitizeHexColor(raw) {
  return typeof raw === "string" && SAFE_HEX_COLOR_RE.test(raw.trim()) ? raw.trim().toUpperCase() : "";
}

export function hexToChromiumArgbInt32(hex) {
  const clean = sanitizeHexColor(hex);
  if (!clean) return null;
  const rgb = Number.parseInt(clean.slice(1), 16);
  const unsigned = (0xff000000 | rgb) >>> 0;
  return unsigned > 0x7fffffff ? unsigned - 0x100000000 : unsigned;
}

const VALID_POPOUT_PALETTES = new Set(["macaron", "sakura", "unit00", "kairos", "pandora", "echo3", "candy", "classic"]);

export function resolvePopoutChromeColors({ theme = "light", palette = "macaron" } = {}) {
  const safeTheme = String(theme || "").trim().toLowerCase() === "mocha" ? "mocha" : "light";
  const rawPalette = String(palette || "").trim().toLowerCase();
  const safePalette = VALID_POPOUT_PALETTES.has(rawPalette) ? rawPalette : "macaron";
  return POPOUT_CHROME_THEMES[`${safePalette}:${safeTheme}`];
}

function buildPopoutThemeEnv({ theme, palette } = {}) {
  if (theme === undefined && palette === undefined) return {};
  const chrome = resolvePopoutChromeColors({ theme, palette });
  const caption = sanitizeHexColor(chrome.captionColor);
  const text = sanitizeHexColor(chrome.textColor);
  const border = sanitizeHexColor(chrome.borderColor);
  return {
    AGY_DART_POPOUT_DARK: chrome.dark ? "1" : "0",
    ...(caption ? { AGY_DART_POPOUT_CAPTION_COLOR: caption } : {}),
    ...(text ? { AGY_DART_POPOUT_TEXT_COLOR: text } : {}),
    ...(border ? { AGY_DART_POPOUT_BORDER_COLOR: border } : {})
  };
}
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
export const POPOUT_ANTI_THROTTLE_ARGS = Object.freeze([
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling",
  "--disable-background-mode",
  "--disable-session-crashed-bubble",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--disable-default-apps",
  "--disk-cache-size=1048576",
  "--media-cache-size=1"
]);

export const FIREFOX_PROFILE_MANAGED_START = "/* agy-dart-popout-managed: start */";
export const FIREFOX_PROFILE_MANAGED_END = "/* agy-dart-popout-managed: end */";

export const FIREFOX_POPOUT_USER_JS = [
  FIREFOX_PROFILE_MANAGED_START,
  'user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);',
  'user_pref("browser.tabs.inTitlebar", 0);',
  'user_pref("dom.min_background_timeout_value", 4);',
  'user_pref("dom.min_background_timeout_value_without_budget_throttling", 4);',
  'user_pref("dom.timeout.enable_budget_timer_throttling", false);',
  'user_pref("dom.timeout.throttling_delay", 0);',
  'user_pref("browser.tabs.unloadOnLowMemory", false);',
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("browser.aboutwelcome.enabled", false);',
  'user_pref("trailhead.firstrun.didSeeAboutWelcome", true);',
  'user_pref("browser.startup.homepage_override.mstone", "ignore");',
  'user_pref("browser.sessionstore.resume_from_crash", false);',
  'user_pref("browser.sessionstore.max_resumed_crashes", 0);',
  'user_pref("browser.tabs.warnOnClose", false);',
  'user_pref("browser.warnOnQuit", false);',
  'user_pref("browser.warnOnQuitShortcut", false);',
  'user_pref("browser.toolbars.bookmarks.visibility", "never");',
  'user_pref("datareporting.policy.firstRunURL", "");',
  'user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);',
  'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
  'user_pref("sidebar.revamp", false);',
  'user_pref("sidebar.verticalTabs", false);',
  FIREFOX_PROFILE_MANAGED_END
].join("\n");

export const FIREFOX_POPOUT_USER_CHROME_CSS = [
  FIREFOX_PROFILE_MANAGED_START,
  "#TabsToolbar,",
  "#nav-bar,",
  "#PersonalToolbar,",
  "#toolbar-menubar,",
  "#sidebar-box,",
  "#sidebar-splitter,",
  "#sidebar-main,",
  "#navigator-toolbox {",
  "  visibility: collapse !important;",
  "  min-height: 0 !important;",
  "  max-height: 0 !important;",
  "  height: 0 !important;",
  "  overflow: hidden !important;",
  "  border: none !important;",
  "}",
  "",
  ":root,",
  "#main-window,",
  "#browser,",
  "#tabbrowser-tabbox,",
  "#appcontent {",
  "  min-width: 280px !important;",
  "  min-height: 140px !important;",
  "}",
  FIREFOX_PROFILE_MANAGED_END
].join("\n");

export { parsePopoutBrowser, parsePopoutBrowserPath };

export function isSafeLoopbackPopoutUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512 || /[\r\n\t\0"'<>\\`]/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:") return false;
    if (parsed.username || parsed.password) return false;
    if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) return false;
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
    return true;
  } catch {
    return false;
  }
}

export function isPopoutTestSuppressed(env = process.env) {
  return Boolean(
    env?.AGY_DART_DISABLE_OS_POPOUT === "1" ||
      (typeof env?.NODE_TEST_CONTEXT === "string" && env.NODE_TEST_CONTEXT.trim() !== "") ||
      (Array.isArray(process.execArgv) && process.execArgv.includes("--test"))
  );
}

export function clampPopoutDimensions(width = DEFAULT_POPOUT_WIDTH, height = DEFAULT_POPOUT_HEIGHT) {
  const safeW = Number.isFinite(Number(width))
    ? Math.min(960, Math.max(320, Math.floor(Number(width))))
    : DEFAULT_POPOUT_WIDTH;
  const safeH = Number.isFinite(Number(height))
    ? Math.min(1200, Math.max(150, Math.floor(Number(height))))
    : DEFAULT_POPOUT_HEIGHT;
  return { width: safeW, height: safeH };
}

function listChromiumAppCandidates({ platform = process.platform, env = process.env } = {}) {
  const candidates = [];
  if (platform === "win32") {
    const pf = env?.ProgramFiles || "C:\\Program Files";
    const pf86 = env?.["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localApp = env?.LOCALAPPDATA || "";
    candidates.push(
      { kind: "edge", file: path.win32.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe") },
      { kind: "edge", file: path.win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe") },
      ...(localApp ? [{ kind: "edge", file: path.win32.join(localApp, "Microsoft", "Edge", "Application", "msedge.exe") }] : []),
      { kind: "chrome", file: path.win32.join(pf, "Google", "Chrome", "Application", "chrome.exe") },
      { kind: "chrome", file: path.win32.join(pf86, "Google", "Chrome", "Application", "chrome.exe") },
      ...(localApp ? [{ kind: "chrome", file: path.win32.join(localApp, "Google", "Chrome", "Application", "chrome.exe") }] : []),
      { kind: "brave", file: path.win32.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      { kind: "brave", file: path.win32.join(pf86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      ...(localApp ? [{ kind: "brave", file: path.win32.join(localApp, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") }] : [])
    );
  } else if (platform === "darwin") {
    candidates.push(
      { kind: "chrome", file: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { kind: "edge", file: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { kind: "brave", file: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" }
    );
  } else {
    candidates.push(
      { kind: "chrome", file: "/usr/bin/google-chrome" },
      { kind: "chrome", file: "/usr/bin/google-chrome-stable" },
      { kind: "chromium", file: "/usr/bin/chromium" },
      { kind: "chromium", file: "/usr/bin/chromium-browser" },
      { kind: "edge", file: "/usr/bin/microsoft-edge" },
      { kind: "brave", file: "/usr/bin/brave-browser" },
      { kind: "brave", file: "/usr/bin/brave" }
    );
  }
  return candidates;
}

const WINDOWS_CHROMIUM_EXE_BY_KIND = Object.freeze({
  edge: "msedge.exe",
  chrome: "chrome.exe",
  brave: "brave.exe"
});

export function lookupWindowsAppPath(
  exeName,
  {
    env = process.env,
    existsSync = fs.existsSync,
    execFileSyncFn = execFileSync
  } = {}
) {
  if (typeof exeName !== "string" || !/^[a-z0-9._-]+\.exe$/i.test(exeName.trim())) {
    return "";
  }
  if (execFileSyncFn === execFileSync && isPopoutTestSuppressed(env)) {
    return "";
  }
  const cleanExe = exeName.trim();
  const regExe = resolveWindowsSystemExecutable("System32\\reg.exe", "reg.exe", { env });
  const keys = [
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${cleanExe}`,
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${cleanExe}`
  ];
  for (const key of keys) {
    try {
      const stdout = execFileSyncFn(regExe, ["query", key, "/ve"], {
        encoding: "utf8",
        timeout: 1500,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"]
      });
      if (typeof stdout !== "string" || !stdout) continue;
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/REG_(?:EXPAND_)?SZ\s+(.+)$/i);
        if (!match) continue;
        const candidate = parsePopoutBrowserPath(match[1]);
        if (candidate && path.win32.isAbsolute(candidate) && existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {}
  }
  return "";
}

export function resolveCustomPopoutBrowserPath(
  rawPath,
  {
    platform = process.platform,
    existsSync = fs.existsSync
  } = {}
) {
  const cleaned = parsePopoutBrowserPath(rawPath);
  if (!cleaned) return null;
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  if (!pathMod.isAbsolute(cleaned)) return null;
  try {
    if (!existsSync(cleaned)) return null;
  } catch {
    return null;
  }
  const base = pathMod.basename(cleaned).toLowerCase();
  if (
    base.includes("firefox") ||
    base.includes("librewolf") ||
    base.includes("waterfox") ||
    base.includes("zen")
  ) {
    return { executable: cleaned, kind: "firefox", engine: "firefox" };
  }
  if (base.includes("msedge") || base.includes("edge")) {
    return { executable: cleaned, kind: "edge", engine: "chromium" };
  }
  if (base.includes("brave")) {
    return { executable: cleaned, kind: "brave", engine: "chromium" };
  }
  if (base.includes("chromium")) {
    return { executable: cleaned, kind: "chromium", engine: "chromium" };
  }
  return { executable: cleaned, kind: "chrome", engine: "chromium" };
}

export function findChromiumAppBrowser({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  preferredKind = undefined,
  execFileSyncFn = execFileSync
} = {}) {
  const all = listChromiumAppCandidates({ platform, env });
  const normalizedKind =
    typeof preferredKind === "string" && preferredKind.trim() ? preferredKind.trim().toLowerCase() : "";
  const ordered =
    normalizedKind && normalizedKind !== "auto"
      ? [...all.filter((item) => item.kind === normalizedKind), ...all.filter((item) => item.kind !== normalizedKind)]
      : all;

  for (const item of ordered) {
    try {
      if (item.file && existsSync(item.file)) {
        return { executable: item.file, kind: item.kind };
      }
    } catch {}
  }
  if (platform === "win32") {
    const seenKinds = new Set();
    for (const item of ordered) {
      if (seenKinds.has(item.kind)) continue;
      seenKinds.add(item.kind);
      const exeName = WINDOWS_CHROMIUM_EXE_BY_KIND[item.kind];
      if (!exeName) continue;
      const regPath = lookupWindowsAppPath(exeName, { env, existsSync, execFileSyncFn });
      if (regPath) {
        return { executable: regPath, kind: item.kind };
      }
    }
  }
  return null;
}

export function findFirefoxBrowser({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  execFileSyncFn = execFileSync
} = {}) {
  const candidates = [];
  if (platform === "win32") {
    const pf = env?.ProgramFiles || "C:\\Program Files";
    const pf86 = env?.["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localApp = env?.LOCALAPPDATA || "";
    candidates.push(
      path.win32.join(pf, "Mozilla Firefox", "firefox.exe"),
      path.win32.join(pf86, "Mozilla Firefox", "firefox.exe"),
      ...(localApp ? [path.win32.join(localApp, "Mozilla Firefox", "firefox.exe")] : []),
      path.win32.join(pf, "Firefox Developer Edition", "firefox.exe"),
      path.win32.join(pf86, "Firefox Developer Edition", "firefox.exe"),
      ...(localApp ? [path.win32.join(localApp, "Firefox Developer Edition", "firefox.exe")] : []),
      path.win32.join(pf, "Firefox Nightly", "firefox.exe"),
      ...(localApp ? [path.win32.join(localApp, "Firefox Nightly", "firefox.exe")] : [])
    );
  } else if (platform === "darwin") {
    const home = typeof env?.HOME === "string" ? env.HOME.trim() : "";
    candidates.push(
      "/Applications/Firefox.app/Contents/MacOS/firefox",
      "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox",
      "/Applications/Firefox Nightly.app/Contents/MacOS/firefox",
      ...(home ? [path.posix.join(home, "Applications", "Firefox.app", "Contents", "MacOS", "firefox")] : []),
      ...(home
        ? [path.posix.join(home, "Applications", "Firefox Developer Edition.app", "Contents", "MacOS", "firefox")]
        : [])
    );
  } else {
    const home = typeof env?.HOME === "string" ? env.HOME.trim() : "";
    candidates.push(
      "/usr/bin/firefox",
      "/usr/bin/firefox-esr",
      "/usr/local/bin/firefox",
      "/snap/bin/firefox",
      "/var/lib/flatpak/exports/bin/org.mozilla.firefox",
      ...(home
        ? [path.posix.join(home, ".local", "share", "flatpak", "exports", "bin", "org.mozilla.firefox")]
        : [])
    );
  }

  for (const file of candidates) {
    try {
      if (file && existsSync(file)) {
        return { executable: file, kind: "firefox", engine: "firefox" };
      }
    } catch {}
  }
  if (platform === "win32") {
    const regPath = lookupWindowsAppPath("firefox.exe", { env, existsSync, execFileSyncFn });
    if (regPath) {
      return { executable: regPath, kind: "firefox", engine: "firefox" };
    }
  }
  return null;
}

export function findPopoutBrowser({
  preferredBrowser = undefined,
  preferredBrowserPath = undefined,
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  execFileSyncFn = execFileSync
} = {}) {
  const pref = parsePopoutBrowser(preferredBrowser) ?? parsePopoutBrowser(env?.AGY_DART_POPOUT_BROWSER) ?? "auto";
  if (pref === "default") {
    return null;
  }
  const customPath = preferredBrowserPath ?? env?.AGY_DART_POPOUT_BROWSER_PATH;
  if (customPath) {
    const customBrowser = resolveCustomPopoutBrowserPath(customPath, { platform, existsSync });
    if (customBrowser) return customBrowser;
  }
  if (pref === "firefox") {
    const ff = findFirefoxBrowser({ platform, env, existsSync, execFileSyncFn });
    if (ff) return ff;
    const chromium = findChromiumAppBrowser({ platform, env, existsSync, execFileSyncFn });
    return chromium ? { ...chromium, engine: "chromium" } : null;
  }
  const preferredKind = pref === "auto" ? undefined : pref;
  const chromium = findChromiumAppBrowser({ platform, env, existsSync, preferredKind, execFileSyncFn });
  if (chromium) {
    return { ...chromium, engine: "chromium" };
  }
  return findFirefoxBrowser({ platform, env, existsSync, execFileSyncFn });
}

function isSafeProfilePath(rawPath) {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 360 || /[\0\r\n"'<>`]/.test(trimmed)) {
    return false;
  }
  return true;
}

export function resolvePopoutProfileDir({
  browser = "chromium",
  platform = process.platform,
  env = process.env,
  homedirFn = os.homedir
} = {}) {
  const safeBrowser =
    typeof browser === "string" && /^[a-z0-9_-]+$/i.test(browser.trim())
      ? browser.trim().toLowerCase()
      : "chromium";
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const overrideRaw = typeof env?.AGY_DART_POPOUT_PROFILE_DIR === "string" ? env.AGY_DART_POPOUT_PROFILE_DIR.trim() : "";
  if (overrideRaw) {
    return isSafeProfilePath(overrideRaw) && pathMod.isAbsolute(overrideRaw) ? overrideRaw : "";
  }
  let baseHome = "";
  if (platform === "win32") {
    baseHome =
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      "";
    if (!baseHome && typeof homedirFn === "function") {
      try {
        const candidate = String(homedirFn() || "").trim();
        if (path.win32.isAbsolute(candidate)) baseHome = candidate;
      } catch {}
    }
  } else {
    baseHome =
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      "";
    if (!baseHome && typeof homedirFn === "function") {
      try {
        const candidate = String(homedirFn() || "").trim();
        if (path.posix.isAbsolute(candidate)) baseHome = candidate;
      } catch {}
    }
  }
  if (!isSafeProfilePath(baseHome) || !pathMod.isAbsolute(baseHome)) {
    return "";
  }
  const resolved = pathMod.join(baseHome, ".agy-dart", "popout-profile", safeBrowser);
  return isSafeProfilePath(resolved) ? resolved : "";
}

export const DEFAULT_POPOUT_PROFILE_MAX_IDLE_MS = 14 * 86400_000;
export const ISLAND_MODE_PROFILE_IDLE_MS = 3600_000;

function resolvePopoutProfileRoot({
  baseDir,
  platform = process.platform,
  env = process.env,
  homedirFn = os.homedir
} = {}) {
  if (baseDir !== undefined && baseDir !== null && String(baseDir).trim() !== "") {
    if (typeof baseDir !== "string") return "";
    const trimmed = baseDir.trim();
    if (!isSafeProfilePath(trimmed)) return "";
    if (trimmed.split(/[\\/]+/).includes("..")) return "";
    const resolved = path.resolve(trimmed);
    const baseName = path.basename(resolved).toLowerCase();
    return baseName === "popout-profile" ? resolved : path.join(resolved, "popout-profile");
  }
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  let baseHome = "";
  if (platform === "win32") {
    baseHome =
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      "";
    if (!baseHome && typeof homedirFn === "function") {
      try {
        const candidate = String(homedirFn() || "").trim();
        if (path.win32.isAbsolute(candidate)) baseHome = candidate;
      } catch {}
    }
  } else {
    baseHome =
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      "";
    if (!baseHome && typeof homedirFn === "function") {
      try {
        const candidate = String(homedirFn() || "").trim();
        if (path.posix.isAbsolute(candidate)) baseHome = candidate;
      } catch {}
    }
  }
  if (!isSafeProfilePath(baseHome) || !pathMod.isAbsolute(baseHome)) {
    return "";
  }
  const resolved = pathMod.join(baseHome, ".agy-dart", "popout-profile");
  return isSafeProfilePath(resolved) ? resolved : "";
}

function inspectProfileSubdir(dirPath, fsMod = fs) {
  let totalBytes = 0;
  let newestFileMtimeMs = -1;
  let newestDirMtimeMs = -1;
  let hasFiles = false;
  try {
    const rootSt = fsMod.lstatSync(dirPath);
    if (Number.isFinite(rootSt?.mtimeMs)) newestDirMtimeMs = rootSt.mtimeMs;
  } catch {}

  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fsMod.readdirSync(cur);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry);
      let st;
      try {
        st = fsMod.lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (Number.isFinite(st.mtimeMs) && st.mtimeMs > newestDirMtimeMs) {
          newestDirMtimeMs = st.mtimeMs;
        }
        stack.push(full);
      } else if (st.isFile()) {
        hasFiles = true;
        if (Number.isFinite(st.size) && st.size > 0) totalBytes += st.size;
        if (Number.isFinite(st.mtimeMs) && st.mtimeMs > newestFileMtimeMs) {
          newestFileMtimeMs = st.mtimeMs;
        }
      }
    }
  }
  return {
    totalBytes,
    newestMtimeMs: hasFiles ? newestFileMtimeMs : newestDirMtimeMs
  };
}

function isPidAlive(pid, killFn = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0 || typeof killFn !== "function") return false;
  try {
    killFn(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function isPopoutProfileDirLocked(
  profileDir,
  browserLower,
  {
    platform = process.platform,
    fsMod = fs,
    killFn = process.kill,
    execFileSyncFn = execFileSync,
    env = process.env
  } = {}
) {
  if (browserLower.startsWith("firefox")) {
    if (isFirefoxProfileLocked(profileDir, { platform, fsMod, killFn, execFileSyncFn, env })) {
      return true;
    }
  }

  // Chromium SingletonLock (POSIX symlink host-pid or regular lock file)
  const singletonLock = path.join(profileDir, "SingletonLock");
  try {
    const slStat = fsMod.lstatSync(singletonLock);
    if (slStat.isSymbolicLink()) {
      try {
        const target = String(fsMod.readlinkSync(singletonLock) || "");
        const match = target.match(/-(\d+)$/);
        if (match) {
          if (isPidAlive(Number(match[1]), killFn)) return true;
        } else {
          return true;
        }
      } catch {
        return true;
      }
    } else if (slStat.isFile()) {
      try {
        const fd = fsMod.openSync(singletonLock, "r+");
        try { fsMod.closeSync(fd); } catch {}
      } catch (err) {
        const code = err?.code;
        if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return true;
      }
      try {
        const raw = String(fsMod.readFileSync(singletonLock, "utf8") || "").trim().slice(0, 128);
        const match = raw.match(/(?:^|-)(\d+)$/);
        if (match && isPidAlive(Number(match[1]), killFn)) return true;
      } catch {}
    }
  } catch {}

  // Windows exclusive handle locks (Chromium root lockfile, Default/LOCK, Firefox parent.lock)
  const exclusiveLockFiles = [
    path.join(profileDir, "lockfile"),
    path.join(profileDir, "Default", "LOCK"),
    path.join(profileDir, "parent.lock")
  ];
  for (const lockFile of exclusiveLockFiles) {
    let st;
    try {
      st = fsMod.lstatSync(lockFile);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    try {
      const fd = fsMod.openSync(lockFile, "r+");
      try { fsMod.closeSync(fd); } catch {}
    } catch (err) {
      const code = err?.code;
      if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return true;
    }
    if (path.basename(lockFile) === "lockfile") {
      try {
        const raw = String(fsMod.readFileSync(lockFile, "utf8") || "").trim().slice(0, 64);
        if (/^\d+$/.test(raw) && isPidAlive(Number(raw), killFn)) return true;
      } catch {}
    }
  }
  return false;
}

export function pruneStalePopoutProfiles({
  baseDir,
  maxIdleMs = DEFAULT_POPOUT_PROFILE_MAX_IDLE_MS,
  activeMode,
  keepBrowser,
  nowMs = Date.now(),
  platform = process.platform,
  env = process.env,
  homedirFn = os.homedir,
  fsMod = fs,
  killFn = process.kill,
  execFileSyncFn = execFileSync
} = {}) {
  const removed = [];
  const skipped = [];
  let reclaimedBytes = 0;

  const profileRoot = resolvePopoutProfileRoot({ baseDir, platform, env, homedirFn });
  if (!profileRoot) {
    return { removed, skipped, reclaimedBytes };
  }

  let rootStat;
  try {
    rootStat = fsMod.lstatSync(profileRoot);
  } catch {
    return { removed, skipped, reclaimedBytes };
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { removed, skipped, reclaimedBytes };
  }

  let realRoot = profileRoot;
  if (typeof fsMod.realpathSync === "function") {
    try {
      realRoot = fsMod.realpathSync(profileRoot);
    } catch {
      return { removed, skipped, reclaimedBytes };
    }
  }
  const caseInsensitive = platform === "win32";
  const normRoot = caseInsensitive ? realRoot.toLowerCase() : realRoot;
  const rootPrefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;

  let names;
  try {
    names = fsMod.readdirSync(profileRoot);
  } catch {
    return { removed, skipped, reclaimedBytes };
  }
  names.sort((a, b) => a.localeCompare(b));

  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const parsedMaxIdle = Number(maxIdleMs);
  const effectiveMaxIdleMs =
    Number.isFinite(parsedMaxIdle) && parsedMaxIdle >= 0 ? parsedMaxIdle : DEFAULT_POPOUT_PROFILE_MAX_IDLE_MS;
  const activeModeLower = typeof activeMode === "string" ? activeMode.trim().toLowerCase() : "";
  const keepLower = typeof keepBrowser === "string" ? keepBrowser.trim().toLowerCase() : "";

  for (const name of names) {
    if (!/^[a-z0-9_-]+$/i.test(name)) {
      skipped.push(name);
      continue;
    }
    const childPath = path.join(profileRoot, name);
    let childStat;
    try {
      childStat = fsMod.lstatSync(childPath);
    } catch {
      skipped.push(name);
      continue;
    }
    if (!childStat.isDirectory() || childStat.isSymbolicLink()) {
      skipped.push(name);
      continue;
    }
    if (typeof fsMod.realpathSync === "function") {
      try {
        const realChild = fsMod.realpathSync(childPath);
        const normChild = caseInsensitive ? realChild.toLowerCase() : realChild;
        if (!normChild.startsWith(rootPrefix)) {
          skipped.push(name);
          continue;
        }
      } catch {
        skipped.push(name);
        continue;
      }
    }

    const nameLower = name.toLowerCase();
    if (keepLower && nameLower === keepLower) {
      skipped.push(name);
      continue;
    }

    const stats = inspectProfileSubdir(childPath, fsMod);
    const idleMs = stats.newestMtimeMs >= 0 ? Math.max(0, effectiveNowMs - stats.newestMtimeMs) : Number.POSITIVE_INFINITY;
    const staleByMaxIdle = effectiveMaxIdleMs === 0 ? true : idleMs > effectiveMaxIdleMs;
    const staleInIslandMode = activeModeLower === "island" && idleMs > ISLAND_MODE_PROFILE_IDLE_MS;
    if (!staleByMaxIdle && !staleInIslandMode) {
      skipped.push(name);
      continue;
    }

    if (
      isPopoutProfileDirLocked(childPath, nameLower, {
        platform,
        fsMod,
        killFn,
        execFileSyncFn,
        env
      })
    ) {
      skipped.push(name);
      continue;
    }

    try {
      fsMod.rmSync(childPath, { recursive: true, force: true });
      removed.push(name);
      reclaimedBytes += stats.totalBytes;
    } catch {
      // Fail-open on EACCES / EBUSY / EPERM when a browser holds an open handle
      skipped.push(name);
    }
  }

  return { removed, skipped, reclaimedBytes };
}

export function preparePopoutProfileDir(profileDir, { fsMod = fs, theme = undefined, palette = undefined } = {}) {
  if (!isSafeProfilePath(profileDir)) {
    return { ok: false, error: "invalid_profile_dir" };
  }
  try {
    const defaultDir = path.join(profileDir, "Default");
    fsMod.mkdirSync(defaultDir, { recursive: true });
    const firstRunFile = path.join(profileDir, "First Run");
    try {
      fsMod.writeFileSync(firstRunFile, "", { flag: "wx" });
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
    }
    const prefsFile = path.join(defaultDir, "Preferences");
    let existing = {};
    let hadFile = false;
    if (fsMod.existsSync(prefsFile)) {
      hadFile = true;
      try {
        const raw = fsMod.readFileSync(prefsFile, "utf8");
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: true, profileDir, wrotePrefs: false };
        }
        existing = parsed;
      } catch {
        // Avoid clobbering an existing Preferences file that Edge may be flushing concurrently.
        return { ok: true, profileDir, wrotePrefs: false };
      }
    }
    const isPlainObj = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v));
    const curBg = isPlainObj(existing.background_mode) ? existing.background_mode : {};
    const curSleep = isPlainObj(existing.sleeping_tabs) ? existing.sleeping_tabs : {};
    const curEff = isPlainObj(existing.efficiency_mode) ? existing.efficiency_mode : {};
    const curBrowser = isPlainObj(existing.browser) ? existing.browser : {};
    const curBrowserTheme = isPlainObj(curBrowser.theme) ? curBrowser.theme : {};
    const curExtensions = isPlainObj(existing.extensions) ? existing.extensions : {};
    const curExtTheme = isPlainObj(curExtensions.theme) ? curExtensions.theme : {};
    const curAutogen = isPlainObj(existing.autogenerated) ? existing.autogenerated : {};
    const curAutogenTheme = isPlainObj(curAutogen.theme) ? curAutogen.theme : {};
    const curProfile = isPlainObj(existing.profile) ? existing.profile : {};
    const chrome = resolvePopoutChromeColors({ theme: theme ?? "light", palette: palette ?? "macaron" });
    const targetColorInt = hexToChromiumArgbInt32(chrome.captionColor);
    const targetColorScheme = chrome.dark ? 2 : 1;
    const needsThemeWrite =
      targetColorInt !== null &&
      (curExtTheme.id !== "autogenerated_theme_id" ||
        curAutogenTheme.color !== targetColorInt ||
        curBrowserTheme.color_scheme2 !== targetColorScheme);
    const needsWrite =
      !hadFile ||
      curBg.enabled !== false ||
      curSleep.enabled !== false ||
      curEff.enabled !== 0 ||
      curBrowser.has_seen_welcome_page !== true ||
      curProfile.exit_type !== "Normal" ||
      curProfile.exited_cleanly !== true ||
      needsThemeWrite;
    if (needsWrite) {
      const merged = {
        ...existing,
        background_mode: { ...curBg, enabled: false },
        sleeping_tabs: { ...curSleep, enabled: false },
        efficiency_mode: { ...curEff, enabled: 0 },
        browser: {
          ...curBrowser,
          has_seen_welcome_page: true,
          theme: { ...curBrowserTheme, color_scheme2: targetColorScheme }
        },
        ...(targetColorInt !== null
          ? {
              extensions: {
                ...curExtensions,
                theme: { ...curExtTheme, id: "autogenerated_theme_id" }
              },
              autogenerated: {
                ...curAutogen,
                theme: { ...curAutogenTheme, color: targetColorInt }
              }
            }
          : {}),
        profile: { ...curProfile, exit_type: "Normal", exited_cleanly: true }
      };
      const payload = JSON.stringify(merged);
      if (typeof fsMod.renameSync === "function") {
        const tmpFile = path.join(defaultDir, `.Preferences.tmp.${process.pid}.${Date.now()}`);
        try {
          fsMod.writeFileSync(tmpFile, payload, "utf8");
          fsMod.renameSync(tmpFile, prefsFile);
        } catch (writeErr) {
          try { fsMod.unlinkSync?.(tmpFile); } catch {}
          throw writeErr;
        }
      } else {
        fsMod.writeFileSync(prefsFile, payload, "utf8");
      }
    }
    return { ok: true, profileDir, wrotePrefs: needsWrite };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || "profile_prepare_failed") };
  }
}

function writeFileAtomic(filePath, payload, fsMod = fs) {
  if (typeof fsMod.renameSync === "function") {
    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const tmpFile = path.join(dir, `.${base}.tmp.${process.pid}.${Date.now()}`);
    try {
      fsMod.writeFileSync(tmpFile, payload, "utf8");
      fsMod.renameSync(tmpFile, filePath);
    } catch (writeErr) {
      try { fsMod.unlinkSync?.(tmpFile); } catch {}
      throw writeErr;
    }
  } else {
    fsMod.writeFileSync(filePath, payload, "utf8");
  }
}

function upsertManagedBlock(existingContent, startMarker, endMarker, managedBlock) {
  const existingNorm = String(existingContent || "").replace(/\r\n/g, "\n");
  const startIdx = existingNorm.indexOf(startMarker);
  const endIdx = startIdx >= 0 ? existingNorm.indexOf(endMarker, startIdx + startMarker.length) : -1;
  let next;
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = existingNorm.slice(0, startIdx);
    const after = existingNorm.slice(endIdx + endMarker.length);
    next = `${before}${managedBlock}${after}`;
    if (!next.endsWith("\n")) next += "\n";
  } else if (!existingNorm.trim()) {
    next = `${managedBlock}\n`;
  } else {
    next = `${existingNorm.trimEnd()}\n\n${managedBlock}\n`;
  }
  return { content: next, changed: next !== existingNorm };
}

export function prepareFirefoxPopoutProfileDir(profileDir, { fsMod = fs } = {}) {
  if (!isSafeProfilePath(profileDir)) {
    return { ok: false, error: "invalid_profile_dir" };
  }
  try {
    const chromeDir = path.join(profileDir, "chrome");
    fsMod.mkdirSync(chromeDir, { recursive: true });

    const userJsFile = path.join(profileDir, "user.js");
    const existingUserJs = fsMod.existsSync(userJsFile) ? fsMod.readFileSync(userJsFile, "utf8") : "";
    const nextUserJs = upsertManagedBlock(
      existingUserJs,
      FIREFOX_PROFILE_MANAGED_START,
      FIREFOX_PROFILE_MANAGED_END,
      FIREFOX_POPOUT_USER_JS
    );
    if (nextUserJs.changed) {
      writeFileAtomic(userJsFile, nextUserJs.content, fsMod);
    }

    const userChromeFile = path.join(chromeDir, "userChrome.css");
    const existingUserChrome = fsMod.existsSync(userChromeFile) ? fsMod.readFileSync(userChromeFile, "utf8") : "";
    const nextUserChrome = upsertManagedBlock(
      existingUserChrome,
      FIREFOX_PROFILE_MANAGED_START,
      FIREFOX_PROFILE_MANAGED_END,
      FIREFOX_POPOUT_USER_CHROME_CSS
    );
    if (nextUserChrome.changed) {
      writeFileAtomic(userChromeFile, nextUserChrome.content, fsMod);
    }

    return {
      ok: true,
      profileDir,
      wrotePrefs: nextUserJs.changed || nextUserChrome.changed,
      wroteUserJs: nextUserJs.changed,
      wroteUserChrome: nextUserChrome.changed
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || "firefox_profile_prepare_failed") };
  }
}

function isProfileDirActiveInPsOutput(psStdout, profileDir) {
  const needle = String(profileDir || "").replace(/\/+$/, "");
  if (!needle) return false;
  for (const rawLine of String(psStdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/firefox/i.test(line)) continue;
    let idx = line.indexOf(needle);
    while (idx >= 0) {
      const prev = idx > 0 ? line[idx - 1] : " ";
      const next = idx + needle.length < line.length ? line[idx + needle.length] : "";
      const prevOk = prev === " " || prev === "\t" || prev === "=" || prev === '"' || prev === "'";
      const nextOk = next === "" || next === " " || next === "\t" || next === '"' || next === "'";
      if (prevOk && nextOk) return true;
      idx = line.indexOf(needle, idx + 1);
    }
  }
  return false;
}

export function isFirefoxProfileLocked(
  profileDir,
  {
    platform = process.platform,
    fsMod = fs,
    killFn = process.kill,
    execFileSyncFn = execFileSync,
    env = process.env
  } = {}
) {
  if (!isSafeProfilePath(profileDir)) return false;
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") {
    const lockFile = pathMod.join(profileDir, "parent.lock");
    try {
      if (!fsMod.existsSync(lockFile)) return false;
      const fd = fsMod.openSync(lockFile, "r+");
      try { fsMod.closeSync(fd); } catch {}
      return false;
    } catch (err) {
      const code = err?.code;
      return code === "EBUSY" || code === "EPERM" || code === "EACCES";
    }
  }
  const lockSymlink = pathMod.join(profileDir, "lock");
  try {
    const target = String(fsMod.readlinkSync(lockSymlink) || "");
    const match = target.match(/:\+(\d+)$/);
    if (match) {
      const pid = Number(match[1]);
      if (Number.isInteger(pid) && pid > 0) {
        try {
          killFn(pid, 0);
          return true;
        } catch (killErr) {
          if (killErr?.code === "EPERM") return true;
        }
      }
    }
  } catch {}
  if (platform === "darwin") {
    const parentLockFile = pathMod.join(profileDir, ".parentlock");
    try {
      if (!fsMod.existsSync(parentLockFile)) return false;
    } catch {
      return false;
    }
    if (execFileSyncFn === execFileSync && isPopoutTestSuppressed(env)) {
      return false;
    }
    try {
      const psOut = execFileSyncFn("ps", ["-ax", "-o", "args="], {
        encoding: "utf8",
        timeout: 1500,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"]
      });
      return isProfileDirActiveInPsOutput(psOut, profileDir);
    } catch {
      return false;
    }
  }
  return false;
}

function replaceFirefoxProfileDirArg(args, newProfileDir) {
  const out = [];
  let replaced = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--profile" && i + 1 < args.length) {
      out.push("--profile", newProfileDir);
      i += 1;
      replaced = true;
      continue;
    }
    out.push(args[i]);
  }
  if (!replaced) {
    return ["--no-remote", "--profile", newProfileDir, ...out];
  }
  return out;
}

export function buildNativeIslandLaunchSpec(
  url,
  {
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    existsSync = fs.existsSync,
    preferredBrowser = undefined,
    preferredBrowserPath = undefined,
    allowNativeIsland = true,
    allowNativeExe = true,
    homedirFn = undefined,
    expectedVersion = undefined,
    fsMod = fs,
    pathMod = undefined,
    publicKeyPem = undefined
  } = {}
) {
  if (!allowNativeIsland || !isSafeLoopbackPopoutUrl(url)) return null;
  if (parsePopoutBrowserPath(preferredBrowserPath)) return null;
  const rawPref = preferredBrowser === undefined ? "auto" : parsePopoutBrowser(preferredBrowser);
  if (rawPref !== "auto" && rawPref !== "island") return null;

  if (platform === "win32") {
    if (allowNativeExe) {
      const verifiedExe = resolveVerifiedNativeIslandBinary({
        expectedVersion,
        platform,
        arch,
        env,
        homedirFn,
        existsSync,
        fsMod,
        pathMod,
        ...(publicKeyPem !== undefined ? { publicKeyPem } : {})
      });
      if (verifiedExe?.exePath) {
        return {
          cmd: verifiedExe.exePath,
          args: [],
          mode: "island",
          browser: "native-island-win",
          binaryPath: verifiedExe.exePath,
          binarySource: verifiedExe.source
        };
      }
    }
    let hasScript = false;
    try {
      hasScript = Boolean(existsSync(POPOUT_ISLAND_WIN_SCRIPT));
    } catch {
      hasScript = false;
    }
    if (!hasScript) return null;
    const powershellExe = resolveWindowsSystemExecutable(
      "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      "powershell.exe",
      { env, existsSync }
    );
    if (rawPref !== "island") {
      let hasPs = false;
      try {
        hasPs = Boolean(existsSync(powershellExe));
      } catch {
        hasPs = false;
      }
      if (!hasPs) return null;
    }
    return {
      cmd: powershellExe,
      args: [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-STA",
        "-WindowStyle",
        "Hidden",
        "-File",
        POPOUT_ISLAND_WIN_SCRIPT
      ],
      mode: "island",
      browser: "wpf-island",
      scriptPath: POPOUT_ISLAND_WIN_SCRIPT
    };
  }

  if (platform === "darwin") {
    let hasScript = false;
    let hasOsa = false;
    try {
      hasScript = Boolean(existsSync(POPOUT_ISLAND_MAC_SCRIPT));
      hasOsa = Boolean(existsSync("/usr/bin/osascript"));
    } catch {
      hasScript = false;
      hasOsa = false;
    }
    if (!hasScript || (rawPref !== "island" && !hasOsa)) return null;
    return {
      cmd: "/usr/bin/osascript",
      args: ["-l", "JavaScript", POPOUT_ISLAND_MAC_SCRIPT],
      mode: "island",
      browser: "macos-wkwebview",
      scriptPath: POPOUT_ISLAND_MAC_SCRIPT
    };
  }

  return null;
}

export function buildPopoutLaunchSpec(
  url,
  {
    width = DEFAULT_POPOUT_WIDTH,
    height = DEFAULT_POPOUT_HEIGHT,
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    existsSync = fs.existsSync,
    profileDir = undefined,
    preferredBrowser = undefined,
    preferredBrowserPath = undefined,
    allowNativeIsland = true,
    allowNativeExe = true,
    execFileSyncFn = execFileSync,
    homedirFn = undefined,
    expectedVersion = undefined,
    fsMod = fs,
    pathMod = undefined,
    publicKeyPem = undefined
  } = {}
) {
  if (!isSafeLoopbackPopoutUrl(url)) {
    return null;
  }
  const nativeSpec = buildNativeIslandLaunchSpec(url, {
    platform,
    arch,
    env,
    existsSync,
    preferredBrowser,
    preferredBrowserPath,
    allowNativeIsland,
    allowNativeExe,
    homedirFn,
    expectedVersion,
    fsMod,
    pathMod,
    publicKeyPem
  });
  if (nativeSpec) {
    return nativeSpec;
  }
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const browser = findPopoutBrowser({
    preferredBrowser,
    preferredBrowserPath,
    platform,
    env,
    existsSync,
    execFileSyncFn
  });
  if (browser) {
    const pathMod = platform === "win32" ? path.win32 : path.posix;
    const explicitProfile = typeof profileDir === "string" ? profileDir.trim() : "";
    const resolvedProfileDir =
      profileDir === null || profileDir === false
        ? ""
        : typeof profileDir === "string"
          ? (isSafeProfilePath(explicitProfile) && pathMod.isAbsolute(explicitProfile) && !explicitProfile.startsWith("-")
              ? explicitProfile
              : "")
          : resolvePopoutProfileDir({ browser: browser.kind, platform, env, homedirFn });
    if (browser.engine === "firefox") {
      const args = [
        ...(resolvedProfileDir ? ["--no-remote", "--profile", resolvedProfileDir] : []),
        "-width",
        String(safeW),
        "-height",
        String(safeH),
        "--new-window",
        url
      ];
      return {
        cmd: browser.executable,
        args,
        mode: "app",
        browser: "firefox",
        ...(resolvedProfileDir ? { profileDir: resolvedProfileDir } : {})
      };
    }
    const args = [
      `--app=${url}`,
      `--window-size=${safeW},${safeH}`,
      ...(resolvedProfileDir ? [`--user-data-dir=${resolvedProfileDir}`] : []),
      ...POPOUT_ANTI_THROTTLE_ARGS
    ];
    return {
      cmd: browser.executable,
      args,
      mode: "app",
      browser: browser.kind,
      ...(resolvedProfileDir ? { profileDir: resolvedProfileDir } : {})
    };
  }
  if (platform === "win32") {
    return {
      cmd: resolveWindowsSystemExecutable("explorer.exe", "explorer.exe", { env, existsSync }),
      args: [url],
      mode: "browser",
      browser: "default"
    };
  }
  if (platform === "darwin") {
    return {
      cmd: "open",
      args: [url],
      mode: "browser",
      browser: "default"
    };
  }
  return {
    cmd: "xdg-open",
    args: [url],
    mode: "browser",
    browser: "default"
  };
}

export const WIN32_WINDOW_HELPER_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$targetTitle = $env:AGY_DART_POPOUT_TITLE",
  "$action = $env:AGY_DART_POPOUT_WIN_ACTION",
  "$wantPin = $env:AGY_DART_POPOUT_PIN -eq '1'",
  "$wantDedupe = $env:AGY_DART_POPOUT_DEDUPE -eq '1'",
  "$exactOnly = $env:AGY_DART_POPOUT_EXACT_ONLY -eq '1'",
  "$excludeRaw = $env:AGY_DART_POPOUT_EXCLUDE_HWNDS",
  "$darkRaw = $env:AGY_DART_POPOUT_DARK",
  "$captionHex = $env:AGY_DART_POPOUT_CAPTION_COLOR",
  "$textHex = $env:AGY_DART_POPOUT_TEXT_COLOR",
  "$borderHex = $env:AGY_DART_POPOUT_BORDER_COLOR",
  "$reqW = 320; [void][int]::TryParse($env:AGY_DART_POPOUT_WIDTH, [ref]$reqW)",
  "$reqH = 200; [void][int]::TryParse($env:AGY_DART_POPOUT_HEIGHT, [ref]$reqH)",
  "$waitMs = 0; [void][int]::TryParse($env:AGY_DART_POPOUT_WAIT_MS, [ref]$waitMs)",
  "if ($reqW -lt 320) { $reqW = 320 }",
  "if ($reqH -lt 150) { $reqH = 200 }",
  "if ($waitMs -lt 0) { $waitMs = 0 }",
  "if ($waitMs -gt 10000) { $waitMs = 10000 }",
  "if ([string]::IsNullOrWhiteSpace($targetTitle)) { Write-Output 'NOT_FOUND'; exit 0 }",
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Collections.Generic;",
  "using System.Diagnostics;",
  "using System.Runtime.InteropServices;",
  "using System.Text;",
  "[StructLayout(LayoutKind.Sequential)]",
  "public struct AgyDartRect { public int Left, Top, Right, Bottom; }",
  "[StructLayout(LayoutKind.Sequential)]",
  "public struct AgyDartMonitorInfo {",
  "  public int cbSize;",
  "  public AgyDartRect rcMonitor;",
  "  public AgyDartRect rcWork;",
  "  public uint dwFlags;",
  "}",
  "public static class AgyDartPopoutWin32 {",
  "  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);",
  "  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsWindow(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);",
  "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool IsZoomed(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);",
  "  [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);",
  "  [DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr hWnd, out AgyDartRect lpRect);",
  "  [DllImport(\"user32.dll\")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);",
  "  [DllImport(\"user32.dll\")] public static extern uint GetDpiForWindow(IntPtr hWnd);",
  "  [DllImport(\"user32.dll\")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint dwFlags);",
  "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref AgyDartMonitorInfo lpmi);",
  "  [DllImport(\"user32.dll\")] public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, out AgyDartRect pvParam, uint fWinIni);",
  "  [DllImport(\"dwmapi.dll\")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref uint attrValue, int attrSize);",
  "  public static bool TryParseColorRef(string hex, out uint colorRef) {",
  "    colorRef = 0;",
  "    if (string.IsNullOrEmpty(hex) || hex.Length != 7 || hex[0] != '#') return false;",
  "    uint rgb;",
  "    if (!uint.TryParse(hex.Substring(1), System.Globalization.NumberStyles.HexNumber, null, out rgb)) return false;",
  "    uint r = (rgb >> 16) & 0xFF;",
  "    uint g = (rgb >> 8) & 0xFF;",
  "    uint b = rgb & 0xFF;",
  "    colorRef = r | (g << 8) | (b << 16);",
  "    return true;",
  "  }",
  "  public static bool ApplyDwmTheme(IntPtr hWnd, string darkRaw, string captionHex, string textHex, string borderHex) {",
  "    bool anyApplied = false;",
  "    if (darkRaw == \"1\" || darkRaw == \"0\") {",
  "      uint darkVal = darkRaw == \"1\" ? 1u : 0u;",
  "      try { if (DwmSetWindowAttribute(hWnd, 20, ref darkVal, sizeof(uint)) == 0) anyApplied = true; } catch {}",
  "    }",
  "    uint cRef;",
  "    if (TryParseColorRef(captionHex, out cRef)) {",
  "      try { if (DwmSetWindowAttribute(hWnd, 35, ref cRef, sizeof(uint)) == 0) anyApplied = true; } catch {}",
  "    }",
  "    if (TryParseColorRef(textHex, out cRef)) {",
  "      try { if (DwmSetWindowAttribute(hWnd, 36, ref cRef, sizeof(uint)) == 0) anyApplied = true; } catch {}",
  "    }",
  "    if (TryParseColorRef(borderHex, out cRef)) {",
  "      try { if (DwmSetWindowAttribute(hWnd, 34, ref cRef, sizeof(uint)) == 0) anyApplied = true; } catch {}",
  "    }",
  "    return anyApplied;",
  "  }",
  "  public static void EnableDpiAwareness() {",
  "    try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}",
  "  }",
  "  public static bool IsTopMost(IntPtr hWnd) {",
  "    return (GetWindowLong(hWnd, -20) & 0x0008) != 0;",
  "  }",
  "  public static uint GetSafeDpi(IntPtr hWnd) {",
  "    try { uint d = GetDpiForWindow(hWnd); return d >= 96 ? d : 96; } catch { return 96; }",
  "  }",
  "  public static AgyDartRect GetWorkArea(IntPtr hWnd) {",
  "    IntPtr mon = MonitorFromWindow(hWnd, 2);",
  "    if (mon != IntPtr.Zero) {",
  "      var mi = new AgyDartMonitorInfo();",
  "      mi.cbSize = Marshal.SizeOf(typeof(AgyDartMonitorInfo));",
  "      if (GetMonitorInfo(mon, ref mi)) return mi.rcWork;",
  "    }",
  "    AgyDartRect fallback = new AgyDartRect();",
  "    SystemParametersInfo(0x0030, 0, out fallback, 0);",
  "    return fallback;",
  "  }",
  "  public static HashSet<long> ParseHwndSet(string raw) {",
  "    var set = new HashSet<long>();",
  "    if (string.IsNullOrWhiteSpace(raw)) return set;",
  "    foreach (var part in raw.Split(new char[] { ',', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries)) {",
  "      long v = 0;",
  "      if (long.TryParse(part.Trim(), out v) && v > 0) set.Add(v);",
  "    }",
  "    return set;",
  "  }",
  "  public static bool IsFirefoxExactTitle(string trimmedTitle, string cleanExpected) {",
  "    if (string.IsNullOrEmpty(trimmedTitle) || string.IsNullOrEmpty(cleanExpected)) return false;",
  "    if (string.Equals(trimmedTitle, cleanExpected, StringComparison.OrdinalIgnoreCase)) return true;",
  "    if (!trimmedTitle.StartsWith(cleanExpected, StringComparison.OrdinalIgnoreCase)) return false;",
  "    string suffix = trimmedTitle.Substring(cleanExpected.Length);",
  "    return suffix.Equals(\" \\u2014 Mozilla Firefox\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" - Mozilla Firefox\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" \\u2014 Firefox\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" - Firefox\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" \\u2014 Firefox Developer Edition\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" - Firefox Developer Edition\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" \\u2014 Firefox Nightly\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" - Firefox Nightly\", StringComparison.OrdinalIgnoreCase) ||",
  "           suffix.Equals(\" \\u2014 Mozilla Firefox (Private Browsing)\", StringComparison.OrdinalIgnoreCase);",
  "  }",
  "  public static readonly HashSet<uint> OwnedPids = new HashSet<uint>();",
  "  [DllImport(\"shell32.dll\", CharSet = CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string cmd, out int count);",
  "  [DllImport(\"kernel32.dll\")] static extern IntPtr LocalFree(IntPtr ptr);",
  "  public static bool IsOwnedBrowserCommandLine(string cmd, bool firefox, string[] profiles) {",
  "    if (string.IsNullOrEmpty(cmd) || profiles == null) return false;",
  "    int count;",
  "    IntPtr argv = CommandLineToArgvW(cmd, out count);",
  "    if (argv == IntPtr.Zero) return false;",
  "    try {",
  "      string[] args = new string[count];",
  "      for (int i = 0; i < count; i++) args[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));",
  "      string profile = null, url = null;",
  "      bool noRemote = false;",
  "      for (int i = 1; i < count; i++) {",
  "        if (firefox && args[i] == \"--no-remote\") noRemote = true;",
  "        else if (firefox && args[i] == \"--profile\" && i + 1 < count) profile = args[++i];",
  "        else if (firefox && args[i] == \"--new-window\" && i + 1 < count) url = args[++i];",
  "        else if (!firefox && args[i].StartsWith(\"--user-data-dir=\", StringComparison.Ordinal)) profile = args[i].Substring(16);",
  "        else if (!firefox && args[i].StartsWith(\"--app=\", StringComparison.Ordinal)) url = args[i].Substring(6);",
  "      }",
  "      Uri page;",
  "      if ((firefox && !noRemote) || string.IsNullOrEmpty(profile) || !Uri.TryCreate(url, UriKind.Absolute, out page) || page.Scheme != \"http\" || !page.IsLoopback) return false;",
  "      return Array.Exists(profiles, p => string.Equals(p, profile, StringComparison.OrdinalIgnoreCase));",
  "    } finally { LocalFree(argv); }",
  "  }",
  "  public static IntPtr[] FindCompanionWindows(string expectedTitle, bool exactOnly, string excludeCsv) {",
  "    var excluded = ParseHwndSet(excludeCsv);",
  "    var exactMatches = new List<IntPtr>();",
  "    var fallbackMatches = new List<IntPtr>();",
  "    string cleanExpected = (expectedTitle ?? \"\").Trim();",
  "    EnumWindows((hWnd, lParam) => {",
  "      if (!IsWindowVisible(hWnd)) return true;",
  "      if (excluded.Contains(hWnd.ToInt64())) return true;",
  "      var sb = new StringBuilder(512);",
  "      int len = GetWindowText(hWnd, sb, sb.Capacity);",
  "      if (len <= 0) return true;",
  "      string title = sb.ToString();",
  "      if (title.IndexOf(cleanExpected, StringComparison.OrdinalIgnoreCase) < 0) return true;",
  "      uint pid = 0;",
  "      GetWindowThreadProcessId(hWnd, out pid);",
  "      if (!OwnedPids.Contains(pid)) return true;",
  "      string proc = \"\";",
  "      try {",
  "        using (var p = Process.GetProcessById((int)pid)) {",
  "          proc = p.ProcessName.ToLowerInvariant();",
  "        }",
  "      } catch { return true; }",
  "      bool isChromium = (proc == \"msedge\" || proc == \"chrome\" || proc == \"chromium\" || proc == \"brave\" || proc == \"vivaldi\" || proc == \"opera\" || proc == \"arc\");",
  "      bool isFirefox = (proc == \"firefox\" || proc == \"firefox-esr\" || proc == \"firefoxdeveloperedition\");",
  "      if (!isChromium && !isFirefox) return true;",
  "      string trimmedTitle = title.Trim();",
  "      bool isExact = isFirefox",
  "        ? IsFirefoxExactTitle(trimmedTitle, cleanExpected)",
  "        : string.Equals(trimmedTitle, cleanExpected, StringComparison.OrdinalIgnoreCase);",
  "      if (!isExact && exactOnly) return true;",
  "      if (isExact) exactMatches.Add(hWnd);",
  "      else fallbackMatches.Add(hWnd);",
  "      return true;",
  "    }, IntPtr.Zero);",
  "    if (exactMatches.Count > 0) return exactMatches.ToArray();",
  "    return exactOnly ? new IntPtr[0] : fallbackMatches.ToArray();",
  "  }",
  "  public static IntPtr FindCompanionWindow(string expectedTitle) {",
  "    var list = FindCompanionWindows(expectedTitle, false, \"\");",
  "    return list.Length > 0 ? list[0] : IntPtr.Zero;",
  "  }",
  "  public static void RequestClose(IntPtr hWnd) {",
  "    try { PostMessage(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero); } catch {}",
  "  }",
  "}",
  "'@",
  "[AgyDartPopoutWin32]::EnableDpiAwareness()",
  "$profiles = $env:AGY_DART_POPOUT_OWNED_PROFILES -split \"\`n\"",
  "function Update-OwnedBrowserPids {",
  "  [AgyDartPopoutWin32]::OwnedPids.Clear()",
  "  $browserProcesses = Get-CimInstance -ClassName Win32_Process -Filter \"Name = 'firefox.exe' OR Name = 'firefox-esr.exe' OR Name = 'firefoxdeveloperedition.exe' OR Name = 'msedge.exe' OR Name = 'chrome.exe' OR Name = 'brave.exe' OR Name = 'chromium.exe'\" -Property ProcessId,Name,CommandLine -ErrorAction SilentlyContinue",
  "  foreach ($bp in $browserProcesses) {",
  "    if ([AgyDartPopoutWin32]::IsOwnedBrowserCommandLine($bp.CommandLine, $bp.Name.StartsWith('firefox', [StringComparison]::OrdinalIgnoreCase), $profiles)) {",
  "      [void][AgyDartPopoutWin32]::OwnedPids.Add([uint32]$bp.ProcessId)",
  "    }",
  "  }",
  "}",
  "Update-OwnedBrowserPids",
  "$lastOwnershipCheck = [DateTime]::UtcNow",
  "if ($action -eq 'close') {",
  "  $targets = @([AgyDartPopoutWin32]::FindCompanionWindows($targetTitle, $true, $excludeRaw))",
  "  if ($targets.Length -eq 0) { Write-Output 'NONE'; exit 0 }",
  "  foreach ($tw in $targets) { [AgyDartPopoutWin32]::RequestClose($tw) }",
  "  $closeDeadline = [DateTime]::UtcNow.AddMilliseconds([Math]::Max(200, $waitMs))",
  "  while ([DateTime]::UtcNow -lt $closeDeadline) {",
  "    $alive = @($targets | Where-Object { [AgyDartPopoutWin32]::IsWindow($_) -and [AgyDartPopoutWin32]::IsWindowVisible($_) })",
  "    if ($alive.Length -eq 0) { Write-Output ('CLOSED:' + $targets.Length); exit 0 }",
  "    Start-Sleep -Milliseconds 50",
  "  }",
  "  $still = @($targets | Where-Object { [AgyDartPopoutWin32]::IsWindow($_) -and [AgyDartPopoutWin32]::IsWindowVisible($_) } | ForEach-Object { $_.ToInt64().ToString() })",
  "  if ($still.Length -eq 0) { Write-Output ('CLOSED:' + $targets.Length) } else { Write-Output ('STILL_OPEN:' + ($still -join ',')) }",
  "  exit 0",
  "}",
  "$deadline = [DateTime]::UtcNow.AddMilliseconds($waitMs)",
  "$foundWins = @([AgyDartPopoutWin32]::FindCompanionWindows($targetTitle, $exactOnly, $excludeRaw))",
  "while ($foundWins.Length -eq 0 -and [DateTime]::UtcNow -lt $deadline) {",
  "  Start-Sleep -Milliseconds 100",
  "  if (([DateTime]::UtcNow - $lastOwnershipCheck).TotalMilliseconds -ge 1000) { Update-OwnedBrowserPids; $lastOwnershipCheck = [DateTime]::UtcNow }",
  "  $foundWins = @([AgyDartPopoutWin32]::FindCompanionWindows($targetTitle, $exactOnly, $excludeRaw))",
  "}",
  "if ($foundWins.Length -eq 0) { Write-Output 'NOT_FOUND'; exit 0 }",
  "$h = $foundWins[0]",
  "if ($action -eq 'configure' -and $foundWins.Length -gt 1) {",
  "  $nonTop = @($foundWins | Where-Object { -not [AgyDartPopoutWin32]::IsTopMost($_) })",
  "  if ($nonTop.Length -gt 0) { $h = $nonTop[0] }",
  "}",
  "if ($action -eq 'focus') {",
  "  if ([AgyDartPopoutWin32]::IsIconic($h)) { [void][AgyDartPopoutWin32]::ShowWindow($h, 9) }",
  "  if ($wantPin) { [void][AgyDartPopoutWin32]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0040) }",
  "  if ($darkRaw -or $captionHex -or $textHex -or $borderHex) { [void][AgyDartPopoutWin32]::ApplyDwmTheme($h, $darkRaw, $captionHex, $textHex, $borderHex) }",
  "  [void][AgyDartPopoutWin32]::SetForegroundWindow($h)",
  "  Write-Output 'FOCUSED'",
  "  exit 0",
  "}",
  "if ($action -eq 'theme') {",
  "  $themeApplied = [AgyDartPopoutWin32]::ApplyDwmTheme($h, $darkRaw, $captionHex, $textHex, $borderHex)",
  "  if ($themeApplied) { Write-Output 'THEME_OK' } else { Write-Output 'THEME_UNSUPPORTED' }",
  "  exit 0",
  "}",
  "if ($action -eq 'pin' -or $action -eq 'unpin') {",
  "  $after = if ($action -eq 'pin') { [IntPtr](-1) } else { [IntPtr](-2) }",
  "  $ok = [AgyDartPopoutWin32]::SetWindowPos($h, $after, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010)",
  "  $isTop = [AgyDartPopoutWin32]::IsTopMost($h)",
  "  $matched = if ($action -eq 'pin') { $isTop } else { -not $isTop }",
  "  if ($ok -and $matched) { Write-Output 'PIN_OK' } else { Write-Output 'PIN_FAIL' }",
  "  exit 0",
  "}",
  "if ($action -eq 'configure') {",
  "  function Apply-CompanionBounds([IntPtr]$hwnd) {",
  "    if ([AgyDartPopoutWin32]::IsIconic($hwnd) -or [AgyDartPopoutWin32]::IsZoomed($hwnd)) { [void][AgyDartPopoutWin32]::ShowWindow($hwnd, 9) }",
  "    $dpi = [AgyDartPopoutWin32]::GetSafeDpi($hwnd)",
  "    $scale = [double]$dpi / 96.0",
  "    $wa = [AgyDartPopoutWin32]::GetWorkArea($hwnd)",
  "    $waPhysW = [Math]::Max(320, $wa.Right - $wa.Left)",
  "    $waPhysH = [Math]::Max(150, $wa.Bottom - $wa.Top)",
  "    $waLogW = [double]$waPhysW / $scale",
  "    $waLogH = [double]$waPhysH / $scale",
  "    $maxLogW = [Math]::Max(320, [int][Math]::Floor($waLogW * 0.34))",
  "    $maxLogH = [Math]::Max(150, [int][Math]::Floor($waLogH - 28))",
  "    $logW = [Math]::Min([Math]::Max(320, $reqW), $maxLogW)",
  "    $logH = [Math]::Min([Math]::Max(150, $reqH), $maxLogH)",
  "    $physW = [int][Math]::Round($logW * $scale)",
  "    $physH = [int][Math]::Round($logH * $scale)",
  "    $margin = [int][Math]::Round(12 * $scale)",
  "    $posX = [Math]::Max($wa.Left, $wa.Right - $physW - $margin)",
  "    $posY = $wa.Top + $margin",
  "    $after = if ($wantPin) { [IntPtr](-1) } else { [IntPtr](-2) }",
  "    [void][AgyDartPopoutWin32]::SetWindowPos($hwnd, $after, $posX, $posY, $physW, $physH, 0x0040 -bor 0x0010)",
  "    if ($wantPin -and -not [AgyDartPopoutWin32]::IsTopMost($hwnd)) {",
  "      [void][AgyDartPopoutWin32]::SetWindowPos($hwnd, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010)",
  "    }",
  "    return @($physW, $physH)",
  "  }",
  "  $dims = Apply-CompanionBounds $h",
  "  if ($darkRaw -or $captionHex -or $textHex -or $borderHex) { [void][AgyDartPopoutWin32]::ApplyDwmTheme($h, $darkRaw, $captionHex, $textHex, $borderHex) }",
  "  $topNow = $false",
  "  for ($attempt = 0; $attempt -lt 5; $attempt++) {",
  "    Start-Sleep -Milliseconds 260",
  "    $rc = New-Object AgyDartRect",
  "    [void][AgyDartPopoutWin32]::GetWindowRect($h, [ref]$rc)",
  "    $curW = $rc.Right - $rc.Left",
  "    $curH = $rc.Bottom - $rc.Top",
  "    $topNow = [AgyDartPopoutWin32]::IsTopMost($h)",
  "    $boundsOk = [Math]::Abs($curW - $dims[0]) -le 16 -and [Math]::Abs($curH - $dims[1]) -le 16",
  "    $pinOk = (-not $wantPin) -or $topNow",
  "    if ($boundsOk -and $pinOk) { break }",
  "    $dims = Apply-CompanionBounds $h",
  "    $topNow = [AgyDartPopoutWin32]::IsTopMost($h)",
  "  }",
  "  if ($wantDedupe) {",
  "    $exactAll = @([AgyDartPopoutWin32]::FindCompanionWindows($targetTitle, $true, ''))",
  "    $keepId = $h.ToInt64()",
  "    foreach ($dup in $exactAll) {",
  "      if ($dup.ToInt64() -ne $keepId) { [AgyDartPopoutWin32]::RequestClose($dup) }",
  "    }",
  "  }",
  "  if ($topNow) { Write-Output 'CONFIG_OK_PINNED' } else { Write-Output 'CONFIG_OK_UNPINNED' }",
  "  exit 0",
  "}",
  "Write-Output 'NOOP'"
].join("\n");

function runWin32WindowAction(
  action,
  {
    title = POPOUT_WINDOW_TITLE,
    platform = process.platform,
    execFileFn = execFile,
    env = process.env,
    profileDir = "",
    timeoutMs = 8000,
    extraEnv = null
  } = {}
) {
  if (platform !== "win32") {
    return Promise.resolve({ ok: false, supported: false, output: "UNSUPPORTED" });
  }
  if (execFileFn === execFile && isPopoutTestSuppressed(env)) {
    return Promise.resolve({ ok: true, supported: true, suppressedInTest: true, output: "NOT_FOUND" });
  }
  const cleanTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 120) : POPOUT_WINDOW_TITLE;
  const ownedProfiles = ["edge", "chrome", "brave", "chromium", "firefox", "firefox-2"].map(
    (browser) => resolvePopoutProfileDir({ browser, platform, env })
  );
  if (isSafeProfilePath(profileDir) && path.win32.isAbsolute(profileDir)) ownedProfiles.push(profileDir);
  const powershellExe = resolveWindowsSystemExecutable(
    "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    "powershell.exe",
    { env }
  );
  return new Promise((resolve) => {
    try {
      execFileFn(
        powershellExe,
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", WIN32_WINDOW_HELPER_PS],
        {
          cwd: os.tmpdir(),
          encoding: "utf8",
          timeout: timeoutMs,
          windowsHide: true,
          env: {
            ...env,
            ...(extraEnv || {}),
            AGY_DART_POPOUT_OWNED_PROFILES: [...new Set(ownedProfiles.filter(Boolean))].join("\n"),
            AGY_DART_POPOUT_TITLE: cleanTitle,
            AGY_DART_POPOUT_WIN_ACTION: action
          }
        },
        (err, stdout) => {
          if (err) {
            resolve({ ok: false, supported: true, error: String(err.message || err), output: "" });
            return;
          }
          const lines = String(stdout || "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          resolve({ ok: true, supported: true, output: lines.length > 0 ? lines[lines.length - 1] : "" });
        }
      );
    } catch (err) {
      resolve({ ok: false, supported: true, error: String(err?.message || err), output: "" });
    }
  });
}

export async function focusExistingPopoutWindow(options = {}) {
  const { alwaysOnTop = false, exactTitleOnly = false, theme = undefined, palette = undefined, ...rest } = options || {};
  const res = await runWin32WindowAction("focus", {
    ...rest,
    extraEnv: {
      AGY_DART_POPOUT_PIN: alwaysOnTop ? "1" : "0",
      AGY_DART_POPOUT_EXACT_ONLY: exactTitleOnly ? "1" : "0",
      ...buildPopoutThemeEnv({ theme, palette })
    }
  });
  return {
    ok: res.ok,
    supported: res.supported,
    focused: res.output === "FOCUSED",
    ...(res.suppressedInTest ? { suppressedInTest: true } : {}),
    ...(res.error ? { error: res.error } : {})
  };
}

export async function closeExistingPopoutWindows({
  title = POPOUT_WINDOW_TITLE,
  profileDir = "",
  waitMs = 1200,
  platform = process.platform,
  execFileFn = execFile,
  env = process.env
} = {}) {
  const safeWait = Number.isFinite(Number(waitMs)) ? Math.min(3000, Math.max(200, Math.floor(Number(waitMs)))) : 1200;
  const res = await runWin32WindowAction("close", {
    title,
    profileDir,
    platform,
    execFileFn,
    env,
    timeoutMs: Math.max(8000, safeWait + 4500),
    extraEnv: {
      AGY_DART_POPOUT_WAIT_MS: String(safeWait)
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, closedCount: 0, stillOpenHwnds: [] };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, closedCount: 0, stillOpenHwnds: [], suppressedInTest: true };
  }
  if (!res.ok) {
    return { ok: false, supported: true, closedCount: 0, stillOpenHwnds: [], error: res.error || "win32_close_failed" };
  }
  const out = res.output || "";
  if (out === "NONE" || out === "NOT_FOUND") {
    return { ok: true, supported: true, closedCount: 0, stillOpenHwnds: [] };
  }
  if (out.startsWith("CLOSED:")) {
    const n = Number(out.slice("CLOSED:".length));
    return { ok: true, supported: true, closedCount: Number.isFinite(n) && n > 0 ? Math.floor(n) : 1, stillOpenHwnds: [] };
  }
  if (out.startsWith("STILL_OPEN:")) {
    const hwnds = out
      .slice("STILL_OPEN:".length)
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s));
    return { ok: true, supported: true, closedCount: 0, stillOpenHwnds: hwnds };
  }
  return { ok: true, supported: true, closedCount: 0, stillOpenHwnds: [] };
}

export async function setPopoutWindowAlwaysOnTop(enabled, options = {}) {
  const action = enabled ? "pin" : "unpin";
  const res = await runWin32WindowAction(action, {
    timeoutMs: 8000,
    ...options,
    extraEnv: {
      AGY_DART_POPOUT_WAIT_MS: "1000"
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, pinned: false, error: "always_on_top_unsupported_platform" };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, pinned: Boolean(enabled), found: false, suppressedInTest: true };
  }
  if (!res.ok) {
    return { ok: false, supported: true, pinned: false, found: false, error: res.error || "win32_pin_failed" };
  }
  if (res.output === "NOT_FOUND") {
    return { ok: false, supported: true, pinned: false, found: false, error: "popout_window_not_found" };
  }
  const applied = res.output === "PIN_OK";
  return {
    ok: applied,
    supported: true,
    pinned: applied ? Boolean(enabled) : false,
    found: true,
    ...(applied ? {} : { error: "set_window_pos_failed" })
  };
}

export async function setPopoutWindowTheme({ theme = "light", palette = "macaron" } = {}, options = {}) {
  const chrome = resolvePopoutChromeColors({ theme, palette });
  const res = await runWin32WindowAction("theme", {
    timeoutMs: 8000,
    ...options,
    extraEnv: {
      AGY_DART_POPOUT_WAIT_MS: "500",
      ...buildPopoutThemeEnv({ theme, palette })
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, applied: false, found: false, chrome, error: "window_theme_unsupported_platform" };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, applied: true, found: false, suppressedInTest: true, chrome };
  }
  if (!res.ok) {
    return { ok: false, supported: true, applied: false, found: false, chrome, error: res.error || "win32_theme_failed" };
  }
  if (res.output === "NOT_FOUND") {
    return { ok: false, supported: true, applied: false, found: false, chrome, error: "popout_window_not_found" };
  }
  const applied = res.output === "THEME_OK";
  return {
    ok: true,
    supported: applied,
    applied,
    found: true,
    chrome
  };
}

export async function configurePopoutWindow({
  title = POPOUT_WINDOW_TITLE,
  profileDir = "",
  width = DEFAULT_POPOUT_WIDTH,
  height = DEFAULT_POPOUT_HEIGHT,
  alwaysOnTop = true,
  theme = undefined,
  palette = undefined,
  waitMs = 7500,
  excludeHwnds = [],
  dedupe = false,
  exactTitleOnly = false,
  platform = process.platform,
  execFileFn = execFile,
  env = process.env
} = {}) {
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const safeWait = Number.isFinite(Number(waitMs)) ? Math.min(10000, Math.max(0, Math.floor(Number(waitMs)))) : 7500;
  const excludeCsv = Array.isArray(excludeHwnds)
    ? excludeHwnds
        .map((v) => String(v ?? "").trim())
        .filter((s) => /^\d+$/.test(s))
        .slice(0, 16)
        .join(",")
    : "";
  const res = await runWin32WindowAction("configure", {
    title,
    profileDir,
    platform,
    execFileFn,
    env,
    timeoutMs: safeWait + 6000,
    extraEnv: {
      AGY_DART_POPOUT_WIDTH: String(safeW),
      AGY_DART_POPOUT_HEIGHT: String(safeH),
      AGY_DART_POPOUT_PIN: alwaysOnTop ? "1" : "0",
      AGY_DART_POPOUT_WAIT_MS: String(safeWait),
      AGY_DART_POPOUT_DEDUPE: dedupe ? "1" : "0",
      AGY_DART_POPOUT_EXACT_ONLY: exactTitleOnly ? "1" : "0",
      ...buildPopoutThemeEnv({ theme, palette }),
      ...(excludeCsv ? { AGY_DART_POPOUT_EXCLUDE_HWNDS: excludeCsv } : {})
    }
  });
  if (!res.supported) {
    return { ok: false, supported: false, pinned: false, found: false };
  }
  if (res.suppressedInTest) {
    return { ok: true, supported: true, pinned: Boolean(alwaysOnTop), found: false, suppressedInTest: true };
  }
  if (!res.ok) {
    return { ok: false, supported: true, pinned: false, found: false, error: res.error || "win32_configure_failed" };
  }
  if (res.output === "NOT_FOUND") {
    return { ok: false, supported: true, pinned: false, found: false, error: "popout_window_not_found" };
  }
  if (res.output === "CONFIG_OK_PINNED" || res.output === "CONFIG_OK_UNPINNED") {
    return {
      ok: true,
      supported: true,
      pinned: res.output === "CONFIG_OK_PINNED",
      found: true
    };
  }
  return { ok: false, supported: true, pinned: false, found: false, error: "win32_configure_unexpected_output" };
}

export function sanitizeIslandLogPath(rawPath, platform = process.platform) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 512) return "";
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return "";
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return "";
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) return "";
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  if (!pathMod.isAbsolute(trimmed)) return "";
  return trimmed;
}

export async function openPopoutCompanionWindow(
  url,
  {
    width = DEFAULT_POPOUT_WIDTH,
    height = DEFAULT_POPOUT_HEIGHT,
    title = POPOUT_WINDOW_TITLE,
    focusExisting = true,
    closeExistingBeforeLaunch = undefined,
    focusPin = undefined,
    alwaysOnTop = true,
    theme = undefined,
    palette = undefined,
    lang = undefined,
    showQuota = true,
    hostOnly = true,
    autoLaunch = false,
    apiToken = "",
    conversationId = undefined,
    parentPid = undefined,
    crashLogPath = undefined,
    lockPath = undefined,
    allowNativeIsland = true,
    allowNativeExe = true,
    onIslandSpawned = null,
    configureAfterLaunch = true,
    profileDir = undefined,
    preferredBrowser = undefined,
    preferredBrowserPath = undefined,
    prepareProfileFn = undefined,
    isFirefoxProfileLockedFn = undefined,
    sleepFn = undefined,
    platform = process.platform,
    arch = process.arch,
    homedirFn = undefined,
    expectedVersion = undefined,
    fsMod = fs,
    pathMod = undefined,
    publicKeyPem = undefined,
    env = process.env,
    existsSync = fs.existsSync,
    spawnFn = spawn,
    execFileFn = execFile,
    execFileSyncFn = execFileSync
  } = {}
) {
  const { width: safeW, height: safeH } = clampPopoutDimensions(width, height);
  const spec = buildPopoutLaunchSpec(url, {
    width: safeW,
    height: safeH,
    platform,
    arch,
    env,
    existsSync,
    profileDir,
    preferredBrowser,
    preferredBrowserPath,
    allowNativeIsland,
    allowNativeExe,
    homedirFn,
    expectedVersion,
    fsMod,
    pathMod,
    publicKeyPem,
    execFileSyncFn
  });
  if (!spec) {
    return { ok: false, launched: false, error: "invalid_loopback_popout_url" };
  }
  if (spec.mode === "island") {
    const wantIslandPin = Boolean(alwaysOnTop);
    if (spawnFn === spawn && isPopoutTestSuppressed(env)) {
      return {
        ok: true,
        launched: false,
        focusedExisting: false,
        suppressedInTest: true,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported: true,
        alwaysOnTop: wantIslandPin
      };
    }
    const parsedLoopback = new URL(url);
    const apiBase = `${parsedLoopback.protocol}//${parsedLoopback.host}`;
    const framelessUrl = new URL(url);
    framelessUrl.searchParams.set("frameless", "1");
    const safeTheme = String(theme || "").trim().toLowerCase() === "mocha" ? "mocha" : "light";
    const rawPal = String(palette || "").trim().toLowerCase();
    const safePalette = VALID_POPOUT_PALETTES.has(rawPal) ? rawPal : "macaron";
    const safeLang = String(lang || "").trim().toLowerCase() === "en" ? "en" : "zh";
    const safeParentPid = Number.isInteger(parentPid) && parentPid > 1 ? String(parentPid) : "";
    const safeLogPath = sanitizeIslandLogPath(crashLogPath, platform);
    const defaultMacLockPath =
      spec.browser === "macos-wkwebview"
        ? sanitizeIslandLogPath(lockPath || env?.AGY_DART_ISLAND_LOCK_PATH || "", "darwin")
        : "";
    framelessUrl.searchParams.set("lang", safeLang);
    if (spec.browser === "macos-wkwebview") {
      framelessUrl.searchParams.set("theme", safeTheme);
      framelessUrl.searchParams.set("palette", safePalette);
    }
    const islandEnv = {
      ...env,
      AGY_DART_ISLAND_API_BASE: apiBase,
      AGY_DART_ISLAND_URL: framelessUrl.toString(),
      ...(typeof apiToken === "string" && apiToken.trim() ? { AGY_DART_ISLAND_TOKEN: apiToken.trim() } : {}),
      AGY_DART_ISLAND_THEME: safeTheme,
      AGY_DART_ISLAND_PALETTE: safePalette,
      AGY_DART_ISLAND_LANG: safeLang,
      AGY_DART_ISLAND_PIN: wantIslandPin ? "1" : "0",
      AGY_DART_ISLAND_SHOW_QUOTA: showQuota === false ? "0" : "1",
      AGY_DART_ISLAND_HOST_ONLY: hostOnly === false ? "0" : "1",
      AGY_DART_ISLAND_AUTO_LAUNCH: autoLaunch === true ? "1" : "0",
      AGY_DART_ISLAND_WIDTH: String(safeW),
      AGY_DART_ISLAND_HEIGHT: String(safeH),
      ...(safeParentPid ? { AGY_DART_ISLAND_PARENT_PID: safeParentPid } : {}),
      ...(safeLogPath ? { AGY_DART_ISLAND_LOG_PATH: safeLogPath } : {}),
      ...(defaultMacLockPath ? { AGY_DART_ISLAND_LOCK_PATH: defaultMacLockPath } : {}),
      ...(typeof conversationId === "string" && conversationId.trim()
        ? { AGY_DART_ISLAND_CONV_ID: conversationId.trim().slice(0, 128) }
        : {})
    };
    if (!safeParentPid) delete islandEnv.AGY_DART_ISLAND_PARENT_PID;
    if (!safeLogPath) delete islandEnv.AGY_DART_ISLAND_LOG_PATH;
    if (!defaultMacLockPath && spec.browser === "macos-wkwebview") delete islandEnv.AGY_DART_ISLAND_LOCK_PATH;
    const retryOnIslandSpawnFailure = () => {
      const retryBaseOpts = {
        width: safeW,
        height: safeH,
        title,
        focusExisting,
        closeExistingBeforeLaunch,
        focusPin,
        alwaysOnTop,
        theme,
        palette,
        lang,
        showQuota,
        hostOnly,
        autoLaunch,
        apiToken,
        conversationId,
        parentPid,
        crashLogPath,
        lockPath,
        onIslandSpawned,
        configureAfterLaunch,
        profileDir,
        preferredBrowser,
        preferredBrowserPath,
        prepareProfileFn,
        isFirefoxProfileLockedFn,
        sleepFn,
        platform,
        arch,
        homedirFn,
        expectedVersion,
        fsMod,
        pathMod,
        publicKeyPem,
        env,
        existsSync,
        spawnFn,
        execFileFn,
        execFileSyncFn
      };
      // Tier-1 fallback: native WinExe spawn failure -> trip session circuit breaker and fall back
      // to WPF PowerShell island with all island params preserved (even when preferredBrowser==="island").
      if (spec.browser === "native-island-win" && allowNativeExe) {
        tripNativeIslandCircuit("spawn_error");
        return openPopoutCompanionWindow(url, {
          ...retryBaseOpts,
          allowNativeExe: false,
          allowNativeIsland: true
        });
      }
      // Tier-2 fallback: WPF/macOS island spawn failure -> Chromium/browser app fallback unless pinned to island.
      if (parsePopoutBrowser(preferredBrowser) !== "island") {
        return openPopoutCompanionWindow(url, {
          ...retryBaseOpts,
          allowNativeExe: false,
          allowNativeIsland: false
        });
      }
      return null;
    };
    try {
      // On Windows, `detached: true` + `windowsHide: true` makes libuv pass `DETACHED_PROCESS`
      // instead of `CREATE_NO_WINDOW`, causing console-subsystem `powershell.exe` to exit silently
      // with code 0 before executing `-File popout-island-win.ps1`. Keep `detached: false` on win32
      // so `windowsHide: true` emits `CREATE_NO_WINDOW` (zero console flash, reliable WPF startup).
      const child = spawnFn(spec.cmd, spec.args, {
        cwd: os.tmpdir(),
        detached: platform !== "win32",
        stdio: "ignore",
        windowsHide: true,
        shell: false,
        env: islandEnv
      });
      const spawnRes = await (async () => {
        if (!child || typeof child !== "object") return { ok: true };
        const hasOnce =
          typeof child.once === "function" &&
          (typeof child.removeListener === "function" || typeof child.off === "function");
        if (hasOnce) {
          return new Promise((resolve) => {
            let settled = false;
            const rm = (ev, fn) => {
              try {
                if (typeof child.off === "function") child.off(ev, fn);
                else child.removeListener?.(ev, fn);
              } catch {}
            };
            const onSpawn = () => {
              if (settled) return;
              settled = true;
              rm("error", onErr);
              try { child.on?.("error", () => {}); } catch {}
              resolve({ ok: true });
            };
            const onErr = (err) => {
              if (settled) return;
              settled = true;
              rm("spawn", onSpawn);
              resolve({ ok: false, error: err });
            };
            child.once("spawn", onSpawn);
            child.once("error", onErr);
          });
        }
        return new Promise((resolve) => {
          let settled = false;
          let spawnErr = null;
          try {
            child.on?.("error", (err) => {
              spawnErr = err;
              if (!settled) {
                settled = true;
                resolve({ ok: false, error: err });
              }
            });
          } catch {}
          setImmediate(() => {
            if (!settled) {
              settled = true;
              resolve(spawnErr ? { ok: false, error: spawnErr } : { ok: true });
            }
          });
        });
      })();
      if (!spawnRes.ok) {
        const fallbackPromise = retryOnIslandSpawnFailure();
        if (fallbackPromise) return fallbackPromise;
        return {
          ok: false,
          launched: false,
          focusedExisting: false,
          url,
          mode: spec.mode,
          browser: spec.browser,
          alwaysOnTopSupported: true,
          alwaysOnTop: false,
          error: String(spawnRes.error?.message || spawnRes.error || "island_launch_failed")
        };
      }
      try {
        onIslandSpawned?.(child, spec);
      } catch {}
      child?.unref?.();
      if (
        spawnFn === spawn &&
        !isPopoutTestSuppressed(env) &&
        !isPopoutTestSuppressed(process.env) &&
        profileDir === undefined
      ) {
        try {
          pruneStalePopoutProfiles({ activeMode: "island", platform, env });
        } catch {}
      }
      return {
        ok: true,
        launched: true,
        focusedExisting: false,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported: true,
        alwaysOnTop: wantIslandPin,
        configured: true
      };
    } catch (err) {
      const fallbackPromise = retryOnIslandSpawnFailure();
      if (fallbackPromise) return fallbackPromise;
      return {
        ok: false,
        launched: false,
        focusedExisting: false,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported: true,
        alwaysOnTop: false,
        error: String(err?.message || err || "island_launch_failed")
      };
    }
  }
  const firefoxProfileError = (error) => ({
    ok: false, launched: false, browser: "firefox", alwaysOnTopSupported: false, error
  });
  if (spec.browser === "firefox" && !spec.profileDir) {
    return firefoxProfileError("firefox_profile_unavailable");
  }
  const alwaysOnTopSupported = platform === "win32" && spec.mode === "app" && Boolean(spec.profileDir);
  const wantPin = alwaysOnTopSupported && Boolean(alwaysOnTop);
  const wantFocusPin = alwaysOnTopSupported && Boolean(focusPin !== undefined ? focusPin : alwaysOnTop);
  const wantCloseStale =
    alwaysOnTopSupported &&
    (closeExistingBeforeLaunch !== undefined ? Boolean(closeExistingBeforeLaunch) : !focusExisting);

  if (spawnFn === spawn && isPopoutTestSuppressed(env)) {
    return {
      ok: true,
      launched: false,
      focusedExisting: false,
      suppressedInTest: true,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported,
      alwaysOnTop: wantPin
    };
  }

  if (focusExisting && alwaysOnTopSupported) {
    const focusRes = await focusExistingPopoutWindow({
      title,
      profileDir: spec.profileDir,
      alwaysOnTop: wantFocusPin,
      theme,
      palette,
      exactTitleOnly: spec.mode === "app",
      platform,
      execFileFn,
      env
    });
    if (focusRes.focused) {
      return {
        ok: true,
        launched: false,
        focusedExisting: true,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported,
        ...(wantFocusPin ? { alwaysOnTop: true } : {})
      };
    }
  }

  let excludeHwnds = [];
  let closedOldCount = 0;
  if (wantCloseStale) {
    const closeRes = await closeExistingPopoutWindows({
      title,
      profileDir: spec.profileDir,
      platform,
      execFileFn,
      env
    });
    if (Number.isFinite(closeRes?.closedCount) && closeRes.closedCount > 0) {
      closedOldCount = closeRes.closedCount;
    }
    if (Array.isArray(closeRes.stillOpenHwnds) && closeRes.stillOpenHwnds.length > 0) {
      excludeHwnds = closeRes.stillOpenHwnds;
    }
  }

  let spawnArgs = spec.args;
  let launchedProfile = spec.profileDir;
  if (spec.mode === "app" && spec.profileDir) {
    const hasLiveStaleWindow = excludeHwnds.length > 0;
    const isRealRun = spawnFn === spawn && !isPopoutTestSuppressed(env) && !isPopoutTestSuppressed(process.env);
    if (spec.browser === "firefox") {
      let activeProfileDir = spec.profileDir;
      const shouldCheckLock = typeof isFirefoxProfileLockedFn === "function" || isRealRun;
      if (shouldCheckLock) {
        const lockCheck =
          typeof isFirefoxProfileLockedFn === "function"
            ? (dir) => Boolean(isFirefoxProfileLockedFn(dir))
            : (dir) => isFirefoxProfileLocked(dir, { platform, env });
        const waitStep =
          typeof sleepFn === "function"
            ? sleepFn
            : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        if (closedOldCount > 0 && lockCheck(activeProfileDir)) {
          for (let attempt = 0; attempt < 15; attempt += 1) {
            await waitStep(100);
            if (!lockCheck(activeProfileDir)) break;
          }
        }
        if (hasLiveStaleWindow || lockCheck(activeProfileDir)) {
          const fallbackSlot =
            profileDir === undefined
              ? resolvePopoutProfileDir({ browser: "firefox-2", platform, env })
              : "";
          if (fallbackSlot && fallbackSlot !== activeProfileDir && !lockCheck(fallbackSlot)) {
            activeProfileDir = fallbackSlot;
            spawnArgs = replaceFirefoxProfileDirArg(spawnArgs, activeProfileDir);
          } else {
            return firefoxProfileError("firefox_profile_in_use");
          }
        }
      }
      if (activeProfileDir) {
        const shouldPrepareFirefoxOnDisk = typeof prepareProfileFn === "function" || isRealRun;
        if (shouldPrepareFirefoxOnDisk) {
          const prepFn = typeof prepareProfileFn === "function" ? prepareProfileFn : prepareFirefoxPopoutProfileDir;
          let prepRes = { ok: false };
          try {
            prepRes = prepFn(activeProfileDir) || { ok: false };
          } catch {
            prepRes = { ok: false };
          }
          if (!prepRes.ok) {
            return firefoxProfileError("firefox_profile_prepare_failed");
          }
        }
      }
      launchedProfile = activeProfileDir;
    } else {
      const shouldPrepareOnDisk = typeof prepareProfileFn === "function" || (!hasLiveStaleWindow && isRealRun);
      if (shouldPrepareOnDisk) {
        const prepFn = typeof prepareProfileFn === "function" ? prepareProfileFn : preparePopoutProfileDir;
        let prepRes = { ok: false };
        try {
          prepRes = prepFn(spec.profileDir, { theme, palette }) || { ok: false };
        } catch {
          prepRes = { ok: false };
        }
        if (!prepRes.ok) {
          spawnArgs = spec.args.filter((arg) => !String(arg).startsWith("--user-data-dir="));
          launchedProfile = "";
        }
      }
    }
  }

  const awaitChildSpawn = (child) => {
    if (!child || typeof child !== "object") {
      return Promise.resolve({ ok: true });
    }
    const hasEmitterOnce =
      typeof child.once === "function" &&
      (typeof child.removeListener === "function" || typeof child.off === "function");

    if (hasEmitterOnce) {
      return new Promise((resolve) => {
        let settled = false;
        const removeListener = (event, fn) => {
          try {
            if (typeof child.off === "function") child.off(event, fn);
            else if (typeof child.removeListener === "function") child.removeListener(event, fn);
          } catch {}
        };
        const onSpawn = () => {
          if (settled) return;
          settled = true;
          removeListener("error", onError);
          try {
            child.on?.("error", () => {});
          } catch {}
          resolve({ ok: true });
        };
        const onError = (err) => {
          if (settled) return;
          settled = true;
          removeListener("spawn", onSpawn);
          resolve({ ok: false, error: err });
        };
        child.once("spawn", onSpawn);
        child.once("error", onError);
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      let spawnErr = null;
      const onError = (err) => {
        spawnErr = err;
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: err });
        }
      };
      try {
        child.on?.("error", onError);
      } catch {}
      setImmediate(() => {
        if (!settled) {
          settled = true;
          resolve(spawnErr ? { ok: false, error: spawnErr } : { ok: true });
        }
      });
    });
  };

  try {
    const child = spawnFn(spec.cmd, spawnArgs, {
      cwd: os.tmpdir(),
      detached: true,
      stdio: "ignore",
      windowsHide: spec.mode !== "app",
      shell: false
    });
    const spawnRes = await awaitChildSpawn(child);
    if (!spawnRes.ok) {
      return {
        ok: false,
        launched: false,
        focusedExisting: false,
        url,
        mode: spec.mode,
        browser: spec.browser,
        alwaysOnTopSupported,
        alwaysOnTop: false,
        error: String(spawnRes.error?.message || spawnRes.error || "popout_launch_failed")
      };
    }
    child?.unref?.();
    if (
      spawnFn === spawn &&
      !isPopoutTestSuppressed(env) &&
      !isPopoutTestSuppressed(process.env) &&
      profileDir === undefined
    ) {
      try {
        pruneStalePopoutProfiles({ activeMode: "app", keepBrowser: spec.browser, platform, env });
      } catch {}
    }

    let configured = false;
    let appliedAlwaysOnTop = false;
    if (alwaysOnTopSupported && launchedProfile && configureAfterLaunch) {
      const cfg = await configurePopoutWindow({
        title,
        profileDir: launchedProfile,
        width: safeW,
        height: safeH,
        alwaysOnTop: wantPin,
        theme,
        palette,
        excludeHwnds,
        dedupe: true,
        exactTitleOnly: spec.mode === "app",
        platform,
        execFileFn,
        env
      });
      configured = Boolean(cfg.ok);
      appliedAlwaysOnTop = Boolean(cfg.ok && cfg.pinned);
    }

    return {
      ok: true,
      launched: true,
      focusedExisting: false,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported: Boolean(alwaysOnTopSupported && launchedProfile),
      alwaysOnTop: appliedAlwaysOnTop,
      configured
    };
  } catch (err) {
    return {
      ok: false,
      launched: false,
      focusedExisting: false,
      url,
      mode: spec.mode,
      browser: spec.browser,
      alwaysOnTopSupported,
      alwaysOnTop: false,
      error: String(err?.message || err || "popout_launch_failed")
    };
  }
}
