import { isSameFilePath, suppressSqliteExperimentalWarning } from "../../hooks/compile-cache.mjs";
import crypto from "node:crypto";
import { emptyHostIdleWakeups } from "../../context/lib/idle-wakeup-guard.js";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import os from "node:os";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VERSION_ROUTE, readLocalVersion } from "./version-check.mjs";
import "./ui/handoff-prompt.js";
import { UPDATE_MARKER_NAME, UPDATE_ROUTE, hasActiveUpdateMarker } from "./version-update.mjs";
import { createHostLivenessGuard } from "./host-liveness.mjs";
import {
  ensureNativeIslandBinary,
  parseIslandEngine,
  tripNativeIslandCircuit
} from "./island-binary.mjs";
import {
  DEFAULT_POPOUT_HEIGHT,
  DEFAULT_POPOUT_WIDTH,
  isPopoutTestSuppressed,
  openPopoutCompanionWindow,
  POPOUT_WINDOW_TITLE,
  pruneStalePopoutProfiles,
  resolvePopoutChromeColors,
  resolveWindowsSystemExecutable,
  setPopoutWindowAlwaysOnTop,
  setPopoutWindowTheme
} from "./popout-window.mjs";
import {
  isAllowedHostHeader,
  isAllowedOriginHeader,
  isAllowedRefererHeader,
  isCrossSiteFetchHeader,
  isJsonContentType,
  isUncPath,
  MAX_REQUEST_BODY_BYTES,
  readBoundedJsonBody,
  resolveStandalonePort,
  resolveTargetSession,
  sendJson,
  shouldUseSidecarApp,
  timingSafeTokenMatch,
  validateAndNormalizeSearchInput,
  validateStringFields
} from "./http-security.mjs";
import { AUTO_UPDATE_ROUTE, createUpdateCoordinator } from "./update-coordinator.mjs";
import { QUOTA_ROUTE, createQuotaCoordinator, validateQuotaRequest } from "./quota-fetcher.mjs";
import { getConfigSnapshot, getEffectiveConfig, parsePopoutBrowser } from "../../context/lib/config.js";
import {
  clearConversationApiBackoff,
  getConversationViaApi,
  isConversationApiUnsupportedBackedOff,
  isConversationServiceConfigured,
  markConversationApiUnsupported,
  resolveConversationApiEndpointKey
} from "../../context/lib/conversation-api.js";
import { executionReceiptsFromSteps, fastToolClaimsFromSteps } from "../../context/lib/execution-receipts.js";
import { buildHandoffBrief, inferWorkspaceFromStore } from "../../context/lib/handoff.js";
import { distillSessionToMemory } from "../../context/lib/memory-bank.js";
import {
  maskRemoteNotifyConfigForUi,
  resolveRemoteNotifyConfig,
  saveRemoteNotifyConfigToStore
} from "../../context/lib/remote-notify.js";
import {
  auditSafetyMonitor,
  formatSafetyAuditMarkdown,
  resetSafetyAuditCache
} from "../../context/lib/safety-monitor-audit.js";
import {
  DEFAULT_STALE_LEASE_MS,
  WatchdogMonitor,
  clearConversationSummaryCache,
  collectChildSubagentActivity,
  classifyTranscriptGenesisFile,
  computeEffectiveKeepaliveMinRemainSec,
  hasPendingKeepaliveColdCheck,
  inspectLatestTurnInSteps,
  isCliTranscriptPath,
  isHeadlessWorkerPrompt,
  isKeepalivePendingAckActive,
  isKeepaliveTurnFlushedForRound,
  isSameWorkspacePath,
  isTrajectoryMetadataSubagent,
  listWatchdogLeases,
  lookupConversationSummary,
  readWatchdogLease,
  readWatchdogTranscriptTail,
  resolveCandidateTranscriptPath,
  resolveTrustedCheckpointSessionId,
  sendDesktopNotification,
  WATCHDOG_PHASES,
  writeWatchdogLeaseIfUnchanged
} from "../../context/lib/watchdog.js";
import { createAnnotationViewObserver } from "../../context/lib/watchdog-summaries.js";
import {
  analyzeTranscriptCache,
  clearTranscriptScanCache,
  computeCacheWarmth,
  CONTEXT_CRITICAL_TOKENS,
  CONTEXT_WARN_TOKENS,
  createEmptyContextComposition,
  createEmptyDriftBreakdown,
  createEmptyShortGapColdSummary,
  createEmptySubagentBreakdown,
  deduplicateTranscriptSteps,
  DEFAULT_CACHE_TTL_SEC,
  doesPassResolveFailure,
  extractCheckIdentity,
  findTranscriptForConversation,
  isHighReasoningModel,
  isSafeConversationId,
  isSubagentStep,
  MIN_CACHEABLE_CONTEXT_TOKENS,
  parseExplicitStepIndex,
  parseTranscriptLines,
  readTranscriptFullLight,
  readTranscriptStepsIncremental,
  readTranscriptTail,
  resetIncrementalTranscriptCache,
  resolveModelProfile,
  resolveSiblingCompactTranscript
} from "../../context/lib/cache-analyzer.js";

// Dynamically load store.js AFTER suppressSqliteExperimentalWarning() runs so Node 22 does not emit
// `ExperimentalWarning: SQLite` during static ESM builtin linking before compile-cache.mjs executes.
suppressSqliteExperimentalWarning();
const { ContextModeStore, FILE_CATEGORIES, HANDOFF_GREETING_MODES, UI_PALETTES, UI_THEME_MODES } = await import("../../context/lib/store.js");

const __selfPath = path.resolve(fileURLToPath(import.meta.url));
const __dirname = path.dirname(__selfPath);
const HTML_FILE = path.join(__dirname, "index.html");
const UI_DIR = path.join(__dirname, "ui");
const { formatSemanticHandoffPrompt } = globalThis.__AGY_DART_HANDOFF_PROMPT__;
export { formatSemanticHandoffPrompt };
export const UI_STATIC_ASSETS = Object.freeze({
  "/ui/styles.css": Object.freeze({ file: path.join(UI_DIR, "styles.css"), contentType: "text/css; charset=utf-8" }),
  "/ui/theme-init.js": Object.freeze({ file: path.join(UI_DIR, "theme-init.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/i18n.js": Object.freeze({ file: path.join(UI_DIR, "i18n.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/search-state.js": Object.freeze({ file: path.join(UI_DIR, "search-state.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/theme-nav.js": Object.freeze({ file: path.join(UI_DIR, "theme-nav.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/handoff-prompt.js": Object.freeze({ file: path.join(UI_DIR, "handoff-prompt.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/popout-worker.js": Object.freeze({ file: path.join(UI_DIR, "popout-worker.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/app.js": Object.freeze({ file: path.join(UI_DIR, "app.js"), contentType: "application/javascript; charset=utf-8" }),
  "/ui/favicon.svg": Object.freeze({ file: path.join(__dirname, "../../assets/logo.svg"), contentType: "image/svg+xml; charset=utf-8" })
});
const uiAssetCache = new Map();
const SIDECAR_CSRF_TOKEN = crypto.randomBytes(24).toString("hex");
export {
  AUTO_UPDATE_ROUTE,
  isAllowedHostHeader,
  isAllowedOriginHeader,
  isAllowedRefererHeader,
  isCrossSiteFetchHeader,
  isJsonContentType,
  MAX_REQUEST_BODY_BYTES,
  readBoundedJsonBody,
  resolveStandalonePort,
  shouldUseSidecarApp,
  timingSafeTokenMatch
};

let _runtimeStore = null;
let _testFallbackDbDir = "";
let _testFallbackExitHookInstalled = false;
let _appStartTime = null;
let _hostStartTime = null;
let _hostSessionId = "";
let _runtimeInitialized = false;
let _watchdogMonitor = null;
const _convProjectIdCache = new Map();
let _activeFastMetadataHandler = null;
let _lastSidecarHostFocus = { conversationId: "", ts: 0, title: "" };
let _annotationViewObserver = null;
let _lastObservedAnnotationView = { conversationId: "", viewMs: 0 };
let _popoutCompanionServer = null;
let _popoutCompanionPendingServer = null;
let _popoutCompanionEpoch = 0;
let _popoutCompanionUrl = "";
let _popoutCompanionToken = "";
let _popoutCompanionStartPromise = null;
let _popoutAlwaysOnTop = false;
let _popoutSupportsPin = null;
let _popoutOpenPromise = null;
let _popoutMode = "";
let _popoutBrowser = "";
let _popoutIslandChild = null;
let _popoutLivePrefs = { theme: "", palette: "", lang: "", showQuota: null, hostOnly: null, autoLaunch: null, prefsSeq: 0, focusSeq: 0 };
let _lastUiAppearanceSync = { ts: 0, themeMode: "", palette: "", effectiveTheme: "" };
const ISLAND_SHOW_QUOTA_META_KEY = "island_show_quota";
const ISLAND_HOST_ONLY_META_KEY = "island_host_only";
const ISLAND_AUTO_LAUNCH_META_KEY = "island_auto_launch";
const ISLAND_LAUNCH_PREFS_META_KEY = "island_launch_prefs";
const ISLAND_RESTORE_META_KEY = "island_restore_state:session:app";
const ISLAND_DISMISSED_SESSION_META_KEY = "island_dismissed_session:session:app";
const _shuttingDownIslandChildren = new WeakSet();
let _sidecarShuttingDown = false;
let _islandAutoFollowState = { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };

function saveIslandLaunchPrefs(prefs = {}, { store = null, env = process.env } = {}) {
  try {
    const targetStore = store || getRuntimeStore();
    if (!targetStore || typeof targetStore.setMeta !== "function") return null;
    const rawTheme = typeof prefs?.theme === "string" ? prefs.theme.trim().toLowerCase() : "";
    const theme = POPOUT_ALLOWED_THEMES.has(rawTheme)
      ? rawTheme
      : resolvePopoutLiveTheme({ store: targetStore });
    const rawPalette = typeof prefs?.palette === "string" ? prefs.palette.trim().toLowerCase() : "";
    const palette = POPOUT_ALLOWED_PALETTES.has(rawPalette)
      ? rawPalette
      : resolvePopoutLivePalette({ store: targetStore });
    const rawLang = typeof prefs?.lang === "string" ? prefs.lang.trim().toLowerCase() : "";
    const lang = POPOUT_ALLOWED_LANGS.has(rawLang) ? rawLang : resolvePopoutLiveLang({ env });
    const alwaysOnTop = typeof prefs?.alwaysOnTop === "boolean" ? prefs.alwaysOnTop : Boolean(_popoutAlwaysOnTop);
    const payload = { v: 1, mode: "island", theme, palette, lang, alwaysOnTop };
    targetStore.setMeta(ISLAND_LAUNCH_PREFS_META_KEY, JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

function readIslandLaunchPrefs({ store = null, env = process.env } = {}) {
  const targetStore = store || getRuntimeStore();
  let savedAppearance = null;
  try {
    if (targetStore && typeof targetStore.getUiAppearancePref === "function") {
      const pref = targetStore.getUiAppearancePref();
      if (pref && pref.source === "sqlite") savedAppearance = pref;
    }
  } catch {}
  const defaults = {
    v: 1,
    open: true,
    mode: "island",
    theme: resolvePopoutLiveTheme({ store: targetStore }),
    palette: resolvePopoutLivePalette({ store: targetStore }),
    lang: resolvePopoutLiveLang({ env }),
    alwaysOnTop: true
  };
  try {
    if (!targetStore || typeof targetStore.getMeta !== "function") return defaults;
    const raw = targetStore.getMeta(ISLAND_LAUNCH_PREFS_META_KEY, "");
    if (typeof raw !== "string" || !raw.trim()) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaults;
    const appearanceTheme =
      savedAppearance && POPOUT_ALLOWED_THEMES.has(savedAppearance.themeMode) ? savedAppearance.themeMode : "";
    const appearancePalette =
      savedAppearance && POPOUT_ALLOWED_PALETTES.has(savedAppearance.palette) ? savedAppearance.palette : "";
    return {
      v: 1,
      open: true,
      mode: "island",
      theme:
        appearanceTheme ||
        (typeof parsed.theme === "string" && POPOUT_ALLOWED_THEMES.has(parsed.theme) ? parsed.theme : defaults.theme),
      palette:
        appearancePalette ||
        (typeof parsed.palette === "string" && POPOUT_ALLOWED_PALETTES.has(parsed.palette)
          ? parsed.palette
          : defaults.palette),
      lang: typeof parsed.lang === "string" && POPOUT_ALLOWED_LANGS.has(parsed.lang) ? parsed.lang : defaults.lang,
      alwaysOnTop: typeof parsed.alwaysOnTop === "boolean" ? parsed.alwaysOnTop : defaults.alwaysOnTop
    };
  } catch {
    return defaults;
  }
}

export function markIslandSessionDismissed({ store = null } = {}) {
  const targetStore = store || _runtimeStore;
  if (!targetStore || typeof targetStore.setMeta !== "function") return false;
  try {
    targetStore.setMeta(ISLAND_DISMISSED_SESSION_META_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export function clearIslandSessionDismissed({ store = null } = {}) {
  const targetStore = store || _runtimeStore;
  if (!targetStore || typeof targetStore.setMeta !== "function") return false;
  try {
    targetStore.setMeta(ISLAND_DISMISSED_SESSION_META_KEY, "");
    return true;
  } catch {
    return false;
  }
}

export function isIslandSessionDismissed({ store = null } = {}) {
  try {
    const targetStore = store || getRuntimeStore();
    if (!targetStore || typeof targetStore.getMeta !== "function") return false;
    return targetStore.getMeta(ISLAND_DISMISSED_SESSION_META_KEY, "") === "1";
  } catch {
    return false;
  }
}

export function saveIslandRestoreState(
  prefs = {},
  { store = null, hostStartTs = undefined, hostSessionId = undefined, nowMs = Date.now() } = {}
) {
  try {
    const targetStore = store || getRuntimeStore();
    if (!targetStore || typeof targetStore.setMeta !== "function") return null;
    const rawTheme = typeof prefs?.theme === "string" ? prefs.theme.trim().toLowerCase() : "";
    const theme = POPOUT_ALLOWED_THEMES.has(rawTheme)
      ? rawTheme
      : resolvePopoutLiveTheme({ store: targetStore });
    const rawPalette = typeof prefs?.palette === "string" ? prefs.palette.trim().toLowerCase() : "";
    const palette = POPOUT_ALLOWED_PALETTES.has(rawPalette)
      ? rawPalette
      : resolvePopoutLivePalette({ store: targetStore });
    const rawLang = typeof prefs?.lang === "string" ? prefs.lang.trim().toLowerCase() : "";
    const lang = POPOUT_ALLOWED_LANGS.has(rawLang) ? rawLang : resolvePopoutLiveLang();
    const alwaysOnTop = typeof prefs?.alwaysOnTop === "boolean" ? prefs.alwaysOnTop : Boolean(_popoutAlwaysOnTop);
    const resolvedHostStartTs =
      hostStartTs !== undefined
        ? Number.isFinite(Number(hostStartTs)) && Number(hostStartTs) > 0
          ? Math.floor(Number(hostStartTs))
          : 0
        : getHostStartTime();
    const resolvedHostSessionId =
      hostSessionId !== undefined ? String(hostSessionId || "").trim() : String(_hostSessionId || "").trim();
    const savedAt = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now();
    const payload = {
      v: 1,
      open: true,
      mode: "island",
      theme,
      palette,
      lang,
      alwaysOnTop,
      hostStartTs: resolvedHostStartTs,
      hostSessionId: resolvedHostSessionId,
      savedAt
    };
    targetStore.setMeta(ISLAND_RESTORE_META_KEY, JSON.stringify(payload));
    saveIslandLaunchPrefs({ theme, palette, lang, alwaysOnTop }, { store: targetStore });
    return payload;
  } catch {
    return null;
  }
}

export function clearIslandRestoreState({ store = null } = {}) {
  const targetStore = store || _runtimeStore;
  if (!targetStore || typeof targetStore.setMeta !== "function") return false;
  try {
    targetStore.setMeta(ISLAND_RESTORE_META_KEY, "");
    return true;
  } catch {
    return false;
  }
}

export function readIslandRestoreState({
  store = null,
  hostStartTs = undefined,
  hostSessionId = undefined,
  nowMs = Date.now(),
  maxFallbackAgeMs = 5 * 60_000
} = {}) {
  try {
    const targetStore = store || getRuntimeStore();
    if (!targetStore || typeof targetStore.getMeta !== "function") return null;
    const raw = targetStore.getMeta(ISLAND_RESTORE_META_KEY, "");
    if (typeof raw !== "string" || !raw.trim()) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.open !== true || parsed.mode !== "island") {
      return null;
    }
    if (typeof parsed.theme !== "string" || !POPOUT_ALLOWED_THEMES.has(parsed.theme)) return null;
    if (typeof parsed.palette !== "string" || !POPOUT_ALLOWED_PALETTES.has(parsed.palette)) return null;
    if (typeof parsed.lang !== "string" || !POPOUT_ALLOWED_LANGS.has(parsed.lang)) return null;
    if (typeof parsed.alwaysOnTop !== "boolean") return null;

    const savedHostSessionId = typeof parsed.hostSessionId === "string" ? parsed.hostSessionId.trim() : "";
    const curHostStartTs =
      hostStartTs !== undefined
        ? Number.isFinite(Number(hostStartTs)) && Number(hostStartTs) > 0
          ? Math.floor(Number(hostStartTs))
          : 0
        : getHostStartTime();
    const curHostSessionId =
      hostSessionId !== undefined ? String(hostSessionId || "").trim() : String(_hostSessionId || "").trim();
    const savedHostStartTs =
      Number.isFinite(Number(parsed.hostStartTs)) && Number(parsed.hostStartTs) > 0
        ? Math.floor(Number(parsed.hostStartTs))
        : 0;
    const savedAt = Number.isFinite(Number(parsed.savedAt)) ? Math.floor(Number(parsed.savedAt)) : 0;
    const curNowMs = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now();
    const safeMaxAge =
      Number.isFinite(Number(maxFallbackAgeMs)) && Number(maxFallbackAgeMs) > 0
        ? Number(maxFallbackAgeMs)
        : 5 * 60_000;

    if (savedHostSessionId && curHostSessionId) {
      if (savedHostSessionId !== curHostSessionId) return null;
    } else if (savedHostStartTs > 0 && curHostStartTs > 0) {
      if (Math.abs(savedHostStartTs - curHostStartTs) > 5000) return null;
    } else {
      if (savedAt <= 0) return null;
      const age = curNowMs - savedAt;
      if (age < -60_000 || age > safeMaxAge) return null;
    }

    return {
      v: 1,
      open: true,
      mode: "island",
      theme: parsed.theme,
      palette: parsed.palette,
      lang: parsed.lang,
      alwaysOnTop: parsed.alwaysOnTop,
      hostStartTs: savedHostStartTs,
      hostSessionId: savedHostSessionId,
      savedAt
    };
  } catch {
    return null;
  }
}

export async function maybeRestorePersistedIsland({
  store = null,
  env = process.env,
  platform = process.platform,
  hostStartTs = undefined,
  hostSessionId = undefined,
  nowMs = Date.now(),
  isShuttingDown = () => false,
  openPopoutFn = null
} = {}) {
  const hasExplicitSuppressEnv = Boolean(
    env?.AGY_DART_DISABLE_ISLAND_AUTORESTORE === "1" ||
      env?.AGY_DART_TEST_SUPPRESS_POPOUT === "1" ||
      env?.AGY_DART_DISABLE_OS_POPOUT === "1" ||
      (typeof env?.NODE_TEST_CONTEXT === "string" && env.NODE_TEST_CONTEXT.trim() !== "")
  );
  const testSuppressed =
    hasExplicitSuppressEnv ||
    (typeof openPopoutFn !== "function" && (isRunningUnderNodeTest(env) || isPopoutTestSuppressed(env)));
  if ((typeof isShuttingDown === "function" && isShuttingDown()) || isLiveIslandChild() || testSuppressed) {
    return { attempted: false, reason: "suppressed" };
  }
  const saved = readIslandRestoreState({ store, hostStartTs, hostSessionId, nowMs });
  const runner =
    typeof openPopoutFn === "function"
      ? openPopoutFn
      : (prefs) =>
          handlePopoutMutation(
            {
              action: "open",
              focusExisting: false,
              theme: prefs.theme,
              palette: prefs.palette,
              lang: prefs.lang,
              alwaysOnTop: prefs.alwaysOnTop
            },
            {
              resolveUrl: () => ensurePopoutCompanionServer(),
              env,
              platform
            }
          );
  if (saved) {
    const result = await runner(saved);
    return { attempted: true, reason: "restored", state: saved, result };
  }
  if (!isIslandSessionDismissed({ store }) && resolvePopoutAutoLaunch({ store, env })) {
    const launchPrefs = readIslandLaunchPrefs({ store, env });
    const result = await runner(launchPrefs);
    return { attempted: true, reason: "auto_launch", state: launchPrefs, result };
  }
  return { attempted: false, reason: "none" };
}

export function resolvePopoutAutoLaunch({ store = null, env = process.env } = {}) {
  let cfgSnap = null;
  try {
    cfgSnap = getConfigSnapshot({ env });
  } catch {}
  if (cfgSnap?.sources?.islandAutoLaunch === "env") {
    return Boolean(cfgSnap.values.islandAutoLaunch);
  }
  if (!store && typeof _popoutLivePrefs.autoLaunch === "boolean") {
    return _popoutLivePrefs.autoLaunch;
  }
  try {
    const targetStore = store || getRuntimeStore();
    if (targetStore && typeof targetStore.getMeta === "function") {
      const raw = targetStore.getMeta(ISLAND_AUTO_LAUNCH_META_KEY, "");
      if (raw === "0") {
        if (!store) _popoutLivePrefs.autoLaunch = false;
        return false;
      }
      if (raw === "1") {
        if (!store) _popoutLivePrefs.autoLaunch = true;
        return true;
      }
    }
  } catch {}
  return Boolean(cfgSnap?.values?.islandAutoLaunch);
}

function resolvePopoutShowQuota({ store = null } = {}) {
  if (typeof _popoutLivePrefs.showQuota === "boolean") {
    return _popoutLivePrefs.showQuota;
  }
  try {
    const targetStore = store || getRuntimeStore();
    if (targetStore && typeof targetStore.getMeta === "function") {
      const raw = targetStore.getMeta(ISLAND_SHOW_QUOTA_META_KEY, "");
      if (raw === "0") {
        _popoutLivePrefs.showQuota = false;
        return false;
      }
      if (raw === "1") {
        _popoutLivePrefs.showQuota = true;
        return true;
      }
    }
  } catch {}
  return true;
}

function resolvePopoutHostOnly({ store = null } = {}) {
  if (typeof _popoutLivePrefs.hostOnly === "boolean") {
    return _popoutLivePrefs.hostOnly;
  }
  try {
    const targetStore = store || getRuntimeStore();
    if (targetStore && typeof targetStore.getMeta === "function") {
      const raw = targetStore.getMeta(ISLAND_HOST_ONLY_META_KEY, "");
      if (raw === "0") {
        _popoutLivePrefs.hostOnly = false;
        return false;
      }
      if (raw === "1") {
        _popoutLivePrefs.hostOnly = true;
        return true;
      }
    }
  } catch {}
  return true;
}

function resolvePopoutLiveTheme({ store = null } = {}) {
  const useLiveCache = !store || store === _runtimeStore;
  if (useLiveCache && POPOUT_ALLOWED_THEMES.has(_popoutLivePrefs.theme)) {
    return _popoutLivePrefs.theme;
  }
  try {
    const targetStore = store || getRuntimeStore();
    if (targetStore && typeof targetStore.getUiAppearancePref === "function") {
      const pref = targetStore.getUiAppearancePref();
      if (pref && pref.source === "sqlite" && POPOUT_ALLOWED_THEMES.has(pref.themeMode)) {
        if (useLiveCache) _popoutLivePrefs.theme = pref.themeMode;
        return pref.themeMode;
      }
    }
    if (targetStore && typeof targetStore.getMeta === "function") {
      const raw = targetStore.getMeta(ISLAND_LAUNCH_PREFS_META_KEY, "");
      if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.theme === "string" && POPOUT_ALLOWED_THEMES.has(parsed.theme)) {
          if (useLiveCache) _popoutLivePrefs.theme = parsed.theme;
          return parsed.theme;
        }
      }
    }
  } catch {}
  return "light";
}

function resolvePopoutLivePalette({ store = null } = {}) {
  const useLiveCache = !store || store === _runtimeStore;
  if (useLiveCache && POPOUT_ALLOWED_PALETTES.has(_popoutLivePrefs.palette)) {
    return _popoutLivePrefs.palette;
  }
  try {
    const targetStore = store || getRuntimeStore();
    if (targetStore && typeof targetStore.getUiAppearancePref === "function") {
      const pref = targetStore.getUiAppearancePref();
      if (pref && pref.source === "sqlite" && POPOUT_ALLOWED_PALETTES.has(pref.palette)) {
        if (useLiveCache) _popoutLivePrefs.palette = pref.palette;
        return pref.palette;
      }
    }
    if (targetStore && typeof targetStore.getMeta === "function") {
      const raw = targetStore.getMeta(ISLAND_LAUNCH_PREFS_META_KEY, "");
      if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.palette === "string" && POPOUT_ALLOWED_PALETTES.has(parsed.palette)) {
          if (useLiveCache) _popoutLivePrefs.palette = parsed.palette;
          return parsed.palette;
        }
      }
    }
  } catch {}
  return "macaron";
}

function resolvePopoutLiveLang({ explicitLang = undefined, env = process.env } = {}) {
  if (explicitLang === "zh" || explicitLang === "en") return explicitLang;
  if (_popoutLivePrefs.lang === "zh" || _popoutLivePrefs.lang === "en") return _popoutLivePrefs.lang;
  const envLang = typeof env?.AGY_DART_UI_LANG === "string" ? env.AGY_DART_UI_LANG.trim().toLowerCase() : "";
  if (envLang === "zh" || envLang === "en") return envLang;
  try {
    if (_runtimeStore && typeof _runtimeStore.getUiLangInfo === "function") {
      const info = _runtimeStore.getUiLangInfo();
      if (info && info.source !== "default" && (info.lang === "zh" || info.lang === "en")) {
        return info.lang;
      }
    }
  } catch {}
  return getEffectiveConfig({ env }).uiLang === "zh" ? "zh" : "en";
}

function isLiveIslandChild() {
  return Boolean(
    _popoutIslandChild &&
      _popoutIslandChild.exitCode === null &&
      !_popoutIslandChild.killed &&
      _popoutMode === "island"
  );
}

export function attachIslandChild(child, spec, { onEarlyCrashFallback = null, now = Date.now } = {}) {
  _popoutIslandChild = child || null;
  _popoutMode = spec?.mode || "island";
  _popoutBrowser = spec?.browser || "";
  const spawnedAt = now();
  if (child && typeof child.once === "function") {
    let exitHandled = false;
    let fallbackInvoked = false;
    const clearActiveRef = () => {
      const wasActive = _popoutIslandChild === child;
      if (wasActive) {
        _popoutIslandChild = null;
        _islandAutoFollowState = { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };
        if (_popoutMode === "island") {
          _popoutMode = "";
          _popoutBrowser = "";
          _popoutSupportsPin = null;
        }
      }
      return wasActive;
    };
    child.once("exit", (code, signal) => {
      if (exitHandled) return;
      exitHandled = true;
      const wasActive = clearActiveRef();
      if (_shuttingDownIslandChildren.has(child) || !wasActive) {
        return;
      }
      if (code === 10 || code === 11) {
        return;
      }
      if (code === 0) {
        clearIslandRestoreState();
        markIslandSessionDismissed();
        return;
      }
      const uptimeMs = Math.max(0, now() - spawnedAt);
      const isWinNativeEarlyCrash = spec?.browser === "native-island-win" && uptimeMs < 5000;
      const isMacIslandEarlyCrash = spec?.browser === "macos-wkwebview" && uptimeMs < 5000;
      if (isWinNativeEarlyCrash) {
        tripNativeIslandCircuit("early_exit");
      }
      if ((isWinNativeEarlyCrash || isMacIslandEarlyCrash) && typeof onEarlyCrashFallback === "function" && !fallbackInvoked) {
        fallbackInvoked = true;
        const fallbackLabel = isWinNativeEarlyCrash ? "WPF PS1" : "browser companion window";
        console.error(
          `[agy-dart popout] ${spec.browser} exited early (code=${code ?? "null"}, signal=${signal || "none"}, uptimeMs=${uptimeMs}); falling back to ${fallbackLabel}`
        );
        void Promise.resolve()
          .then(() => onEarlyCrashFallback({ code, signal, uptimeMs, spec }))
          .catch((fbErr) => {
            console.error(
              `[agy-dart popout] ${fallbackLabel} fallback after early ${spec.browser} exit failed: ${fbErr?.message || fbErr}`
            );
            clearIslandRestoreState();
            markIslandSessionDismissed();
          });
        return;
      }
      console.error(
        `[agy-dart popout] island exited unexpectedly (code=${code ?? "null"}, signal=${signal || "none"})`
      );
      clearIslandRestoreState();
      markIslandSessionDismissed();
    });
    child.once("close", () => {
      clearActiveRef();
    });
  }
}

export function createIslandEarlyCrashFallback({
  url,
  openOpts = {},
  openWindowFn = openPopoutCompanionWindow,
  isShuttingDown = () => _sidecarShuttingDown
} = {}) {
  let triggered = false;
  return async function runEarlyCrashFallback(info = {}) {
    if (triggered) return null;
    triggered = true;
    if (typeof isShuttingDown === "function" && isShuttingDown()) {
      clearIslandRestoreState();
      markIslandSessionDismissed();
      return { ok: false, error: "shutting_down" };
    }
    const crashedBrowser = info?.spec?.browser || "";
    const isMacCrash = crashedBrowser === "macos-wkwebview";
    if (isMacCrash && parsePopoutBrowser(openOpts?.preferredBrowser) === "island") {
      clearIslandRestoreState();
      markIslandSessionDismissed();
      return { ok: false, error: "island_pinned_no_fallback" };
    }
    try {
      const fallbackRes = await openWindowFn(url, {
        ...openOpts,
        focusExisting: false,
        allowNativeExe: false,
        allowNativeIsland: !isMacCrash,
        onIslandSpawned: (fbChild, fbSpec) => attachIslandChild(fbChild, fbSpec)
      });
      if (fallbackRes?.ok) {
        if (typeof fallbackRes.mode === "string") _popoutMode = fallbackRes.mode;
        if (typeof fallbackRes.browser === "string") _popoutBrowser = fallbackRes.browser;
        if (typeof fallbackRes.alwaysOnTop === "boolean") _popoutAlwaysOnTop = fallbackRes.alwaysOnTop;
        if (typeof fallbackRes.alwaysOnTopSupported === "boolean") {
          _popoutSupportsPin = fallbackRes.alwaysOnTopSupported;
        }
        if (fallbackRes.mode && fallbackRes.mode !== "island") {
          clearIslandRestoreState();
        }
        return fallbackRes;
      }
      clearIslandRestoreState();
      markIslandSessionDismissed();
      return fallbackRes || { ok: false, error: isMacCrash ? "browser_fallback_failed" : "ps1_fallback_failed" };
    } catch (err) {
      clearIslandRestoreState();
      markIslandSessionDismissed();
      return { ok: false, error: String(err?.message || err || (isMacCrash ? "browser_fallback_failed" : "ps1_fallback_failed")) };
    }
  };
}

export function scheduleNativeIslandBinaryWarmup({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  lang = undefined,
  source = "auto",
  isShuttingDown = () => _sidecarShuttingDown,
  ensureFn = ensureNativeIslandBinary,
  autoUpdateEnabledFn = null,
  fetchImpl = undefined
} = {}) {
  if (platform !== "win32" || arch !== "x64") return false;
  if (typeof isShuttingDown === "function" && isShuttingDown()) return false;
  if (parseIslandEngine(env) === "ps1") return false;
  if (typeof fetchImpl !== "function" && isPopoutTestSuppressed(env)) return false;
  const checkAutoEnabled = typeof autoUpdateEnabledFn === "function" ? autoUpdateEnabledFn : isAutoUpdateCheckEnabled;
  if (typeof checkAutoEnabled === "function" && !checkAutoEnabled()) return false;
  const curVer = readLocalVersion() || getPackageVersion();
  if (!curVer) return false;
  const effectiveLang = lang || resolvePopoutLiveLang({ env });
  void Promise.resolve()
    .then(() =>
      ensureFn({
        currentVersion: curVer,
        source,
        lang: effectiveLang,
        env,
        platform,
        arch,
        ...(fetchImpl ? { fetchImpl } : {})
      })
    )
    .catch(() => {});
  return true;
}

function terminateLiveIslandChild() {
  const child = _popoutIslandChild;
  _popoutIslandChild = null;
  _popoutMode = "";
  _popoutBrowser = "";
  if (child) {
    _shuttingDownIslandChildren.add(child);
  }
  if (child && child.exitCode === null && !child.killed) {
    try {
      child.kill();
    } catch {}
  }
}
export const POPOUT_ROUTE = "/api/popout";
export const ISLAND_STATE_ROUTE = "/api/island-state";
export const ISLAND_STREAM_ROUTE = "/api/island-stream";
const ISLAND_STREAM_MAX_CLIENTS = 8;
export const ISLAND_STREAM_POLL_MS = 2500;
const ISLAND_STREAM_KEEPALIVE_MS = 15_000;
const _islandStreamListeners = new Set();

function notifyIslandSubscribers(reason = "mutation") {
  if (_islandStreamListeners.size === 0) return;
  for (const listener of [..._islandStreamListeners]) {
    try {
      listener(reason);
    } catch {}
  }
}
const POPOUT_ALLOWED_KEYS = new Set(["action", "enabled", "width", "height", "focusExisting", "alwaysOnTop", "conversationId", "theme", "palette", "lang"]);
const POPOUT_ALLOWED_ACTIONS = new Set(["open", "status", "setAlwaysOnTop", "setTheme", "setShowQuota", "setHostOnly", "setAutoLaunch"]);
const POPOUT_ALLOWED_THEMES = new Set(["light", "mocha"]);
const POPOUT_ALLOWED_PALETTES = new Set(["macaron", "sakura", "unit00", "kairos", "pandora", "echo3", "candy", "classic"]);
const POPOUT_ALLOWED_LANGS = new Set(["zh", "en"]);
const HOST_FOCUS_SAME_CONV_COALESCE_MS = 300;
const FAST_METADATA_ROUTE = "/_sidecar/get-conversation-metadata";
const FAST_METADATA_CACHE_MAX_ENTRIES = 64;
const FAST_METADATA_CACHE_TTL_MS = 60_000;
const FAST_METADATA_NOT_FOUND_TTL_MS = 5_000;

function setBoundedConvProjectId(conversationId, projectId) {
  if (!conversationId || typeof projectId !== "string" || !projectId.trim()) return;
  const cleanProjectId = projectId.trim();
  if (_convProjectIdCache.has(conversationId)) {
    _convProjectIdCache.delete(conversationId);
  } else if (_convProjectIdCache.size >= 100) {
    const oldest = _convProjectIdCache.keys().next().value;
    if (oldest !== undefined) _convProjectIdCache.delete(oldest);
  }
  _convProjectIdCache.set(conversationId, cleanProjectId);
}

/**
 * Non-blocking, HTTP-first, LRU-cached replacement for sidecar_sdk's default
 * `/_sidecar/get-conversation-metadata` route.
 *
 * sidecar_sdk's preload.js fires POST /_sidecar/get-conversation-metadata on EVERY
 * iframe load/reload (window switch). sidecar_sdk's default handler calls synchronous
 * `execFileSync(agentapi)`, freezing the entire single-threaded Node.js sidecar server
 * for 0.5-2.5s and stalling all /ui/* and /api/* requests.
 */
export function createFastConversationMetadataHandler({
  getConversationFn = null,
  execFn = runAgentApiAsync,
  lsAddress = "",
  csrfToken = "",
  nowFn = () => Date.now(),
  ttlMs = FAST_METADATA_CACHE_TTL_MS,
  notFoundTtlMs = FAST_METADATA_NOT_FOUND_TTL_MS,
  maxEntries = FAST_METADATA_CACHE_MAX_ENTRIES,
  apiTimeoutMs = 1200,
  cliTimeoutMs = 8000,
  ResponseCtor = null,
  env = process.env
} = {}) {
  const cache = new Map(); // convId -> { payload, expiresAt }
  const inFlight = new Map(); // convId -> Promise<payload>

  const makeInvalidResponse = (error) =>
    ResponseCtor
      ? new ResponseCtor(JSON.stringify({ error }), { contentType: "application/json", status: 400 })
      : { error };

  const readCache = (convId, nowMs) => {
    const entry = cache.get(convId);
    if (!entry) return null;
    if (entry.expiresAt <= nowMs) {
      cache.delete(convId);
      return null;
    }
    // O(1) LRU refresh
    cache.delete(convId);
    cache.set(convId, entry);
    return entry.payload;
  };

  const writeCache = (convId, payload, entryTtlMs, nowMs) => {
    if (!(entryTtlMs > 0) || maxEntries <= 0) return;
    if (cache.has(convId)) {
      cache.delete(convId);
    } else {
      while (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }
    cache.set(convId, { payload, expiresAt: nowMs + entryTtlMs });
  };

  const handler = async (rawData) => {
    if (rawData !== undefined && (!rawData || typeof rawData !== "object" || Array.isArray(rawData))) {
      return makeInvalidResponse("Request body must be a JSON object");
    }
    const conversationId = typeof rawData?.conversationId === "string" ? rawData.conversationId.trim() : "";
    if (!isSafeConversationId(conversationId) || /^-/.test(conversationId) || conversationId === "__unbound__") {
      return makeInvalidResponse("invalid_conversation_id");
    }

    const nowMs = nowFn();
    const cached = readCache(conversationId, nowMs);
    if (cached) return cached;

    const existingPromise = inFlight.get(conversationId);
    if (existingPromise) return existingPromise;

    const resolvePromise = (async () => {
      const shouldTryConvApi =
        typeof getConversationFn === "function" ||
        Boolean(lsAddress && csrfToken) ||
        isConversationServiceConfigured(env);
      const convApiEndpointKey = shouldTryConvApi
        ? resolveConversationApiEndpointKey({ lsAddress, env, customFn: getConversationFn })
        : null;

      if (shouldTryConvApi && !isConversationApiUnsupportedBackedOff(convApiEndpointKey, nowFn())) {
        try {
          const apiRes =
            typeof getConversationFn === "function"
              ? await getConversationFn(conversationId)
              : await getConversationViaApi(conversationId, { lsAddress, csrfToken, env, timeoutMs: apiTimeoutMs });
          if (apiRes?.unsupported) {
            markConversationApiUnsupported(convApiEndpointKey, { nowMs: nowFn() });
          }
          if (apiRes && apiRes.ok) {
            if (apiRes.found) {
              const fallbackProjectId =
                _convProjectIdCache.get(conversationId) ||
                (typeof env?.ANTIGRAVITY_PROJECT_ID === "string" ? env.ANTIGRAVITY_PROJECT_ID.trim() : "");
              const resolvedProjectId =
                (typeof apiRes.projectId === "string" && apiRes.projectId.trim()) || fallbackProjectId;
              const metadata = {
                ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
                ...(apiRes.parentConversationId ? { parentConversationId: apiRes.parentConversationId } : {}),
                ...(apiRes.rootConversationId ? { rootConversationId: apiRes.rootConversationId } : {})
              };
              const payload = {
                response: {
                  conversationMetadata: {
                    conversationId,
                    metadata,
                    annotations: {
                      ...(apiRes.title ? { title: apiRes.title } : {}),
                      archived: Boolean(apiRes.archived)
                    },
                    ...(apiRes.runState ? { runState: apiRes.runState } : {})
                  }
                }
              };
              setBoundedConvProjectId(conversationId, resolvedProjectId);
              writeCache(conversationId, payload, ttlMs, nowFn());
              return payload;
            }
            if (apiRes.found === false) {
              const notFoundPayload = {
                response: {
                  conversationMetadata: {
                    conversationId,
                    metadata: {}
                  }
                }
              };
              writeCache(conversationId, notFoundPayload, notFoundTtlMs, nowFn());
              return notFoundPayload;
            }
          }
        } catch {
          // Fail-open to non-blocking async agentapi fallback
        }
      }

      try {
        const metaRes = await execFn(["get-conversation-metadata", conversationId], { timeoutMs: cliTimeoutMs });
        if (metaRes && typeof metaRes === "object" && !metaRes.error) {
          const metaEvent = metaRes?.response?.conversationMetadata || metaRes?.response?.conversation_metadata;
          const metaObj = metaEvent?.metadata && typeof metaEvent.metadata === "object" ? metaEvent.metadata : metaEvent || {};
          const resolvedProjectId = metaObj?.projectId || metaObj?.project_id || "";
          setBoundedConvProjectId(conversationId, resolvedProjectId);
          writeCache(conversationId, metaRes, ttlMs, nowFn());
        }
        return metaRes && typeof metaRes === "object" ? metaRes : {};
      } catch (err) {
        return { error: String(err?.message || err || "get_conversation_metadata_failed") };
      }
    })().finally(() => {
      if (inFlight.get(conversationId) === resolvePromise) {
        inFlight.delete(conversationId);
      }
    });

    inFlight.set(conversationId, resolvePromise);
    return resolvePromise;
  };

  handler.clearCache = () => {
    cache.clear();
    inFlight.clear();
  };
  handler.getCacheSize = () => cache.size;
  return handler;
}

export function installFastSidecarMetadataRoute(app, options = {}) {
  if (!app || typeof app.api !== "function") return null;
  const handler = createFastConversationMetadataHandler(options);
  _activeFastMetadataHandler = handler;
  app.api(FAST_METADATA_ROUTE, handler, "POST");
  return handler;
}

function runAgentApiAsync(args, { projectId = "", timeoutMs = 12000 } = {}) {
  const exe = process.env.ANTIGRAVITY_AGENTAPI_EXE;
  const file = exe || "agentapi";
  const execArgs = exe ? ["agentapi", ...args] : args;
  const env = projectId ? { ...process.env, ANTIGRAVITY_PROJECT_ID: projectId } : process.env;
  return new Promise((resolve, reject) => {
    execFile(
      file,
      execArgs,
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, env },
      (err, stdout) => {
        if (err) return reject(err);
        const trimmed = String(stdout || "").trim();
        if (!trimmed) return resolve({});
        try {
          resolve(JSON.parse(trimmed));
        } catch {
          resolve({ raw: trimmed });
        }
      }
    );
  });
}

function isDefaultRuntimeStoreDb(store) {
  if (typeof process.env.AGY_DART_SUMMARY_DB_PATH === "string" && process.env.AGY_DART_SUMMARY_DB_PATH.trim()) {
    return true;
  }
  if (store && typeof store.dbPath === "string" && store.dbPath.trim()) {
    return isSameWorkspacePath(store.dbPath, path.join(os.homedir(), ".agy-dart", "context.db"));
  }
  return false;
}

function localConversationIdentity(conversationId, { store = null, transcriptPath = "", allowDefaultDb = null, lease = undefined } = {}) {
  const activeStore = store || _runtimeStore;
  const resolvedLease = lease !== undefined ? lease : (activeStore ? readWatchdogLease(activeStore, conversationId) : null);
  if (resolvedLease) {
    if (
      resolvedLease.isSubagent ||
      (resolvedLease.parentConversationId && resolvedLease.parentConversationId !== conversationId) ||
      (resolvedLease.rootSessionId && resolvedLease.rootSessionId !== conversationId) ||
      (resolvedLease.lastUserInput && isHeadlessWorkerPrompt(resolvedLease.lastUserInput))
    ) {
      return "subagent";
    }
  }
  const effectiveAllowDefaultDb = allowDefaultDb !== null ? Boolean(allowDefaultDb) : isDefaultRuntimeStoreDb(activeStore);
  const txPath =
    transcriptPath ||
    resolvedLease?.transcriptPath ||
    resolveCandidateTranscriptPath(conversationId, { allowDefaultDb: effectiveAllowDefaultDb });
  let summary;
  if (effectiveAllowDefaultDb || txPath) {
    summary = lookupConversationSummary(conversationId, {
      transcriptPath: txPath,
      allowDefaultDb: effectiveAllowDefaultDb,
      checkSubagent: true
    });
    if (summary.isSubagent) return "subagent";
  }
  const genesis = classifyTranscriptGenesisFile(txPath);
  if (genesis !== "unknown") return genesis;
  return summary?.found ? "human" : "unknown";
}

function isSidecarConversationSubagent(conversationId, options = {}) {
  if (!isSafeConversationId(conversationId) || conversationId === "__unbound__") return false;
  const store = options.store || _runtimeStore;
  if (_watchdogMonitor && store) {
    return _watchdogMonitor._isConversationSubagent(store, conversationId, options.lease ?? null);
  }
  return localConversationIdentity(conversationId, options) === "subagent";
}

function isSidecarConversationKilled(conversationId, { store = null, transcriptPath = "", allowDefaultDb = null } = {}) {
  if (!conversationId || conversationId === "__unbound__" || !isSafeConversationId(conversationId)) {
    return false;
  }
  const activeStore = store || _runtimeStore;
  const effectiveAllowDefaultDb = allowDefaultDb !== null ? Boolean(allowDefaultDb) : isDefaultRuntimeStoreDb(activeStore);
  const lease = activeStore ? readWatchdogLease(activeStore, conversationId) : null;
  const txPath = transcriptPath || lease?.transcriptPath || "";
  if (!effectiveAllowDefaultDb && !txPath) return false;
  const summary = lookupConversationSummary(conversationId, {
    transcriptPath: txPath,
    allowDefaultDb: effectiveAllowDefaultDb
  });
  return Boolean(summary.killed);
}

function isSidecarConversationArchived(conversationId, { store = null, transcriptPath = "", allowDefaultDb = null } = {}) {
  if (!conversationId || conversationId === "__unbound__" || !isSafeConversationId(conversationId)) {
    return false;
  }
  const activeStore = store || _runtimeStore;
  const effectiveAllowDefaultDb = allowDefaultDb !== null ? Boolean(allowDefaultDb) : isDefaultRuntimeStoreDb(activeStore);
  const lease = activeStore ? readWatchdogLease(activeStore, conversationId) : null;
  const txPath = transcriptPath || lease?.transcriptPath || "";
  if (!effectiveAllowDefaultDb && !txPath) return false;
  const summary = lookupConversationSummary(conversationId, {
    transcriptPath: txPath,
    allowDefaultDb: effectiveAllowDefaultDb,
    checkArchived: true
  });
  return Boolean(summary.archived);
}

function isMetadataTruthyFlag(val) {
  if (val === true) return true;
  if (typeof val === "number") return Number.isFinite(val) && val > 0;
  if (typeof val === "string") {
    const trimmed = val.trim().toLowerCase();
    return trimmed === "true" || /^[1-9]\d*$/.test(trimmed);
  }
  return false;
}

export async function sendSidecarKeepaliveMessage(
  conversationId,
  message,
  {
    execFn = runAgentApiAsync,
    allowDefaultSummaryDb = null,
    getConversationFn = null,
    lsAddress = "",
    csrfToken = ""
  } = {}
) {
  if (!isSafeConversationId(conversationId) || /^-/.test(conversationId) || conversationId === "__unbound__") {
    return { ok: false, error: "invalid_conversation_id" };
  }
  const cleanMsg = String(message || "").trim();
  if (!cleanMsg) {
    return { ok: false, error: "empty_message" };
  }
  const localIdentity = localConversationIdentity(conversationId, { allowDefaultDb: allowDefaultSummaryDb });
  if (localIdentity === "subagent") {
    _convProjectIdCache.delete(conversationId);
    return { ok: false, skippedSubagent: true, error: "subagent_keepalive_suppressed" };
  }
  if (isSidecarConversationKilled(conversationId, { allowDefaultDb: allowDefaultSummaryDb })) {
    _convProjectIdCache.delete(conversationId);
    return { ok: false, skippedKilled: true, error: "killed_conversation_keepalive_suppressed" };
  }
  if (isSidecarConversationArchived(conversationId, { allowDefaultDb: allowDefaultSummaryDb })) {
    _convProjectIdCache.delete(conversationId);
    return { ok: false, skippedArchived: true, error: "archived_conversation_keepalive_suppressed" };
  }

  const cachedProjectId = _convProjectIdCache.get(conversationId) || "";
  let projectId = "";
  let hasMetadata = false;
  let apiHandledMetadata = false;

  const shouldTryConvApi =
    typeof getConversationFn === "function" ||
    Boolean(lsAddress && csrfToken) ||
    (execFn === runAgentApiAsync && isConversationServiceConfigured(process.env));
  const convApiEndpointKey = shouldTryConvApi
    ? resolveConversationApiEndpointKey({ lsAddress, customFn: getConversationFn })
    : null;

  if (shouldTryConvApi && !isConversationApiUnsupportedBackedOff(convApiEndpointKey)) {
    try {
      const apiRes =
        typeof getConversationFn === "function"
          ? await getConversationFn(conversationId)
          : await getConversationViaApi(conversationId, { lsAddress, csrfToken });
      if (apiRes?.unsupported) {
        markConversationApiUnsupported(convApiEndpointKey);
      }
      if (apiRes && apiRes.ok && apiRes.found) {
        hasMetadata = true;
        apiHandledMetadata = true;
        if (apiRes.isSubagent) {
          _convProjectIdCache.delete(conversationId);
          return { ok: false, skippedSubagent: true, error: "subagent_keepalive_suppressed", source: "conversation_api" };
        }
        if (apiRes.archived) {
          _convProjectIdCache.delete(conversationId);
          return { ok: false, skippedArchived: true, error: "archived_conversation_keepalive_suppressed", source: "conversation_api" };
        }
        if (apiRes.isRunning || apiRes.isCancelling) {
          return {
            ok: false,
            skippedActiveRun: true,
            runState: apiRes.runState,
            error: "active_run_keepalive_suppressed",
            source: "conversation_api"
          };
        }
        if (typeof apiRes.projectId === "string" && apiRes.projectId.trim()) {
          projectId = apiRes.projectId.trim();
          if (_convProjectIdCache.size >= 100 && !_convProjectIdCache.has(conversationId)) {
            const oldest = _convProjectIdCache.keys().next().value;
            if (oldest !== undefined) _convProjectIdCache.delete(oldest);
          }
          _convProjectIdCache.set(conversationId, projectId);
        }
      }
    } catch {
      // Fail-open to legacy agentapi metadata check
    }
  }

  if (!apiHandledMetadata) {
    try {
      const metaRes = await execFn(["get-conversation-metadata", conversationId], { timeoutMs: 8000 });
      const metaEvent = metaRes?.response?.conversationMetadata || metaRes?.response?.conversation_metadata;
      const metaObj = metaEvent?.metadata && typeof metaEvent.metadata === "object" ? metaEvent.metadata : metaEvent || {};
      hasMetadata = Boolean(metaEvent && typeof metaObj === "object" && !Array.isArray(metaObj) && Object.keys(metaObj).length);
      if (isTrajectoryMetadataSubagent(conversationId, metaEvent || metaObj)) {
        _convProjectIdCache.delete(conversationId);
        return { ok: false, skippedSubagent: true, error: "subagent_keepalive_suppressed" };
      }
      if (
        metaObj.killed === true ||
        metaEvent?.killed === true ||
        (Number.isFinite(Number(metaObj.killed)) && Number(metaObj.killed) > 0) ||
        (Number.isFinite(Number(metaEvent?.killed)) && Number(metaEvent?.killed) > 0)
      ) {
        _convProjectIdCache.delete(conversationId);
        return { ok: false, skippedKilled: true, error: "killed_conversation_keepalive_suppressed" };
      }
      const metaAnnotations =
        (metaObj.annotations && typeof metaObj.annotations === "object" ? metaObj.annotations : null) ||
        (metaEvent?.annotations && typeof metaEvent.annotations === "object" ? metaEvent.annotations : null);
      if (
        isMetadataTruthyFlag(metaObj.archived) ||
        isMetadataTruthyFlag(metaEvent?.archived) ||
        isMetadataTruthyFlag(metaAnnotations?.archived)
      ) {
        _convProjectIdCache.delete(conversationId);
        return { ok: false, skippedArchived: true, error: "archived_conversation_keepalive_suppressed" };
      }
      const resolvedId = metaObj.projectId || metaObj.project_id || "";
      if (typeof resolvedId === "string" && resolvedId.trim()) {
        projectId = resolvedId.trim();
        if (_convProjectIdCache.size >= 100 && !_convProjectIdCache.has(conversationId)) {
          const oldest = _convProjectIdCache.keys().next().value;
          if (oldest !== undefined) _convProjectIdCache.delete(oldest);
        }
        _convProjectIdCache.set(conversationId, projectId);
      }
    } catch {
      // A locally identified primary chat can still use its cached or ambient project.
    }
  }
  if (!hasMetadata && localIdentity === "unknown") {
    return { ok: false, error: "conversation_identity_unavailable" };
  }
  if (!projectId) {
    projectId = cachedProjectId || process.env.ANTIGRAVITY_PROJECT_ID || "";
  }

  try {
    const res = await execFn(["send-message", conversationId, cleanMsg], { projectId, timeoutMs: 12000 });
    if (res && res.error) {
      return { ok: false, error: String(res.error) };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || "send_message_failed") };
  }
}

export function findPosixHostSession(processTable, parentPid) {
  const processes = new Map();
  let oldestApp = null;
  for (const line of processTable.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const [, rawPid, rawParent, start, command] = match;
    const startedAt = Date.parse(start + " GMT");
    if (!Number.isFinite(startedAt)) continue;
    const name = path.posix.basename(command);
    const proc = { pid: Number(rawPid), parent: Number(rawParent), startedAt, name };
    processes.set(proc.pid, proc);
    const isApp = /^antigravity(?: ide)?$/i.test(name) ||
      /\/Antigravity(?: IDE)?\.app\/Contents\/MacOS\/Electron$/i.test(command);
    if (isApp && (!oldestApp || startedAt < oldestApp.startedAt ||
        (startedAt === oldestApp.startedAt && proc.pid < oldestApp.pid))) {
      oldestApp = proc;
    }
  }
  // All windows sharing the app DB use the same desktop lifetime, including a standalone dashboard.
  if (oldestApp) return { pid: oldestApp.pid, startedAt: oldestApp.startedAt };
  // A headless host may expose only its CLI or language server. Use our own ancestry in that case.
  let host = null;
  const visited = new Set();
  for (let proc = processes.get(parentPid); proc && !visited.has(proc.pid); proc = processes.get(proc.parent)) {
    visited.add(proc.pid);
    if (/^(?:agy|antigravity-cli|language_server(?:_(?:linux|macos|darwin)(?:_[a-z0-9]+)*)?)$/i.test(proc.name)) {
      host = proc;
    }
  }
  return host ? { pid: host.pid, startedAt: host.startedAt } : null;
}

function getHostStartTime() {
  if (_hostStartTime !== null) return _hostStartTime;
  _hostStartTime = 0;
  if (process.platform === "win32") {
    try {
      const powershellExe = resolveWindowsSystemExecutable(
        "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        "powershell.exe",
        { env: process.env, existsSync: fs.existsSync }
      );
      const out = execFileSync(
        powershellExe,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-Process -Name language_server*, Antigravity -ErrorAction SilentlyContinue | Measure-Object -Property StartTime -Minimum).Minimum.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')"
        ],
        {
          cwd: os.tmpdir(),
          encoding: "utf8",
          timeout: 3000,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        }
      );
      const parsed = new Date(out.trim()).getTime();
      if (Number.isFinite(parsed) && parsed > 0) _hostStartTime = parsed;
    } catch {}
  } else if (process.platform === "linux" || process.platform === "darwin") {
    try {
      const listing = execFileSync("/bin/ps", [
        "-ww", "-U", String(process.getuid()), "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "comm="
      ], { encoding: "utf8", timeout: 2000, env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
      const host = findPosixHostSession(listing, process.ppid);
      if (host) {
        _hostStartTime = host.startedAt;
        _hostSessionId = String(host.pid) + ":" + host.startedAt;
      }
    } catch {}
  }
  return _hostStartTime;
}

function getAppStartTime() {
  return _appStartTime ??= getHostStartTime() || (Date.now() - Math.round(process.uptime() * 1000));
}

export function shouldRunIdleAutoVacuum({
  shuttingDown = false,
  updateBusy = false,
  keepaliveInFlightCount = 0,
  activeLeaseCount = 0
} = {}) {
  return !shuttingDown && !updateBusy && keepaliveInFlightCount <= 0 && activeLeaseCount <= 0;
}

export function stopWatchdogMonitor() {
  if (_watchdogMonitor) {
    try {
      _watchdogMonitor.stop();
    } catch {}
    _watchdogMonitor = null;
  }
}

export function getWatchdogMonitor(options = {}) {
  if (!_watchdogMonitor) {
    _watchdogMonitor = new WatchdogMonitor({
      getStore: () => getRuntimeStore(),
      // Only a known host restart can invalidate a lease that predates the dashboard.
      getAppStartTime: getHostStartTime,
      ...options
    });
  }
  return _watchdogMonitor;
}

function isRunningUnderNodeTest(env = process.env) {
  return Boolean(
    (typeof env?.NODE_TEST_CONTEXT === "string" && env.NODE_TEST_CONTEXT.trim() !== "") ||
      (Array.isArray(process.execArgv) && process.execArgv.includes("--test"))
  );
}

function shouldPollAnnotationViewObserver(store) {
  const explicitAnnDir =
    typeof process.env.AGY_DART_ANNOTATIONS_DIR === "string" && process.env.AGY_DART_ANNOTATIONS_DIR.trim() !== "";
  const explicitSummaryDb =
    typeof process.env.AGY_DART_SUMMARY_DB_PATH === "string" && process.env.AGY_DART_SUMMARY_DB_PATH.trim() !== "";
  if (explicitAnnDir || explicitSummaryDb) return true;
  if (isRunningUnderNodeTest()) return false;
  return isDefaultRuntimeStoreDb(store);
}

function recordSidecarHostFocus(convId, nowMs = Date.now(), { title = "", force = false } = {}) {
  const safeId = typeof convId === "string" ? convId.trim() : "";
  if (
    !safeId ||
    safeId === "default" ||
    safeId === "__unbound__" ||
    safeId === "all" ||
    safeId === "app" ||
    !isSafeConversationId(safeId)
  ) {
    return false;
  }
  if (isSidecarConversationSubagent(safeId)) return false;
  const ts = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.floor(Number(nowMs)) : Date.now();
  const cleanTitle = typeof title === "string" ? title.trim().slice(0, 64) : "";
  if (
    !force &&
    _lastSidecarHostFocus.conversationId === safeId &&
    ts >= _lastSidecarHostFocus.ts &&
    ts - _lastSidecarHostFocus.ts < HOST_FOCUS_SAME_CONV_COALESCE_MS
  ) {
    if (cleanTitle && !_lastSidecarHostFocus.title) {
      _lastSidecarHostFocus = { ..._lastSidecarHostFocus, title: cleanTitle };
    }
    return false;
  }
  _lastSidecarHostFocus = {
    conversationId: safeId,
    ts,
    title: cleanTitle || (_lastSidecarHostFocus.conversationId === safeId ? _lastSidecarHostFocus.title || "" : "")
  };
  notifyIslandSubscribers("hostFocus");
  return true;
}

function syncAnnotationViewHostFocus(store = null, nowMs = Date.now()) {
  const activeStore = store || _runtimeStore;
  if (!shouldPollAnnotationViewObserver(activeStore)) return null;
  if (!_annotationViewObserver) {
    const explicitAnnDir =
      typeof process.env.AGY_DART_ANNOTATIONS_DIR === "string" ? process.env.AGY_DART_ANNOTATIONS_DIR.trim() : "";
    _annotationViewObserver = createAnnotationViewObserver({
      annotationsDir: explicitAnnDir,
      allowDefaultDb: explicitAnnDir ? false : isDefaultRuntimeStoreDb(activeStore),
      isSubagentFn: (cid) => isSidecarConversationSubagent(cid, { store: activeStore })
    });
  }
  const observedFloorTs = Math.max(
    Number(_lastObservedAnnotationView.viewMs || 0),
    Number(_lastSidecarHostFocus.ts || 0)
  );
  const prevConvId =
    (_islandAutoFollowState.convId &&
    Number(_islandAutoFollowState.lastAnchorTs || 0) > observedFloorTs
      ? _islandAutoFollowState.convId
      : "") ||
    _lastObservedAnnotationView.conversationId ||
    _lastSidecarHostFocus.conversationId ||
    "";
  const obs = _annotationViewObserver.poll({ prevConvId, nowMs });
  const previousId = _lastObservedAnnotationView.conversationId;
  if (previousId && previousId !== obs?.conversationId && isSidecarConversationSubagent(previousId, { store: activeStore })) {
    _lastObservedAnnotationView = { conversationId: "", viewMs: 0 };
    if (_lastSidecarHostFocus.conversationId === previousId) {
      const nextTs = Math.max(obs?.viewMs || 0, _lastSidecarHostFocus.ts + 1);
      _lastSidecarHostFocus = { conversationId: "", ts: 0, title: "" };
      if (obs?.conversationId) {
        recordSidecarHostFocus(obs.conversationId, nextTs, { title: obs.title || "", force: true });
      }
    }
  }
  if (!obs || !obs.conversationId || !obs.viewMs) return null;

  const isFirstBaseline = _lastObservedAnnotationView.viewMs === 0;
  const sameAsLastObserved =
    obs.conversationId === _lastObservedAnnotationView.conversationId &&
    obs.viewMs === _lastObservedAnnotationView.viewMs;
  if (sameAsLastObserved) {
    return obs;
  }

  const changedView =
    obs.viewMs > _lastObservedAnnotationView.viewMs ||
    (obs.conversationId !== _lastObservedAnnotationView.conversationId &&
      obs.viewMs >= _lastObservedAnnotationView.viewMs);

  if (isFirstBaseline) {
    _lastObservedAnnotationView = { conversationId: obs.conversationId, viewMs: obs.viewMs };
    if (!_lastSidecarHostFocus.conversationId || obs.viewMs > _lastSidecarHostFocus.ts) {
      recordSidecarHostFocus(obs.conversationId, obs.viewMs, { title: obs.title || "" });
    }
  } else if (changedView) {
    _lastObservedAnnotationView = { conversationId: obs.conversationId, viewMs: obs.viewMs };
    const nextTs = Math.max(obs.viewMs, (_lastSidecarHostFocus.ts || 0) + 1);
    recordSidecarHostFocus(obs.conversationId, nextTs, { title: obs.title || "", force: true });
  }
  return obs;
}

function maybeRecordSidecarHostFocus(data, convId, nowMs = Date.now()) {
  // Only explicit user/host focus transitions (NOT passive 3s background polls from multiple open windows)
  // may update `_lastSidecarHostFocus`, preventing multi-window poll ping-pong.
  if (!data || data.fromSidecarHost !== true || data.hostFocusEvent !== true) return false;
  return recordSidecarHostFocus(convId, nowMs);
}

export function getLastSidecarHostFocus() {
  if (!_lastSidecarHostFocus.conversationId) return null;
  const out = { conversationId: _lastSidecarHostFocus.conversationId, ts: _lastSidecarHostFocus.ts };
  if (_lastSidecarHostFocus.title) out.title = _lastSidecarHostFocus.title;
  return out;
}

export function closePopoutCompanionServer() {
  _popoutCompanionEpoch += 1;
  terminateLiveIslandChild();
  const srv = _popoutCompanionServer;
  const pendingSrv = _popoutCompanionPendingServer;
  _popoutCompanionServer = null;
  _popoutCompanionPendingServer = null;
  _popoutCompanionUrl = "";
  _popoutCompanionToken = "";
  _popoutCompanionStartPromise = null;
  _popoutSupportsPin = null;
  _popoutLivePrefs = { theme: "", palette: "", lang: "", showQuota: null, hostOnly: null, autoLaunch: null, prefsSeq: 0, focusSeq: 0 };
  _lastUiAppearanceSync = { ts: 0, themeMode: "", palette: "", effectiveTheme: "" };
  const serversToClose = pendingSrv && pendingSrv !== srv ? [srv, pendingSrv] : [srv];
  for (const target of serversToClose) {
    if (!target) continue;
    try {
      target.close();
    } catch {}
    try {
      target.closeAllConnections?.();
    } catch {}
  }
}

export async function ensurePopoutCompanionServer({
  versionChecker = null,
  pluginUpdater = null,
  quotaCoordinator = null,
  onUpdated = null,
  onAutoInstallEnabled = null,
  safetyAuditOptions = null,
  popoutOptions = null
} = {}) {
  if (_popoutCompanionServer && _popoutCompanionUrl) {
    return { ok: true, url: _popoutCompanionUrl, token: _popoutCompanionToken, reused: true };
  }
  if (_popoutCompanionStartPromise) {
    return _popoutCompanionStartPromise;
  }
  const startEpoch = _popoutCompanionEpoch;
  let startPromise;
  startPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (_popoutCompanionStartPromise === startPromise) {
        _popoutCompanionStartPromise = null;
      }
      resolve(result);
    };
    try {
      const srv = createStandaloneServer({
        reuseRuntime: true,
        safetyRemotePollMs: 0,
        safetyAuditOptions,
        versionChecker,
        pluginUpdater,
        quotaCoordinator,
        onUpdated,
        onAutoInstallEnabled,
        popoutOptions
      });
      _popoutCompanionPendingServer = srv;
      srv.once("error", (err) => {
        if (_popoutCompanionPendingServer === srv) {
          _popoutCompanionPendingServer = null;
        }
        finish({ ok: false, error: String(err?.message || err || "popout_server_bind_failed") });
      });
      srv.once("close", () => {
        if (_popoutCompanionPendingServer === srv) {
          _popoutCompanionPendingServer = null;
        }
        if (_popoutCompanionServer === srv) {
          _popoutCompanionServer = null;
          _popoutCompanionUrl = "";
          _popoutCompanionToken = "";
        }
        if (!settled) {
          finish({ ok: false, error: "popout_server_closed_before_listen" });
        }
      });
      srv.listen(0, "127.0.0.1", () => {
        if (_popoutCompanionPendingServer === srv) {
          _popoutCompanionPendingServer = null;
        }
        if (startEpoch !== _popoutCompanionEpoch) {
          try { srv.close(); } catch {}
          try { srv.closeAllConnections?.(); } catch {}
          finish({ ok: false, error: "popout_server_closed_during_start" });
          return;
        }
        const addr = srv.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        if (!port) {
          try { srv.close(); } catch {}
          finish({ ok: false, error: "popout_server_port_unavailable" });
          return;
        }
        _popoutCompanionServer = srv;
        _popoutCompanionUrl = `http://127.0.0.1:${port}/?popout=1`;
        _popoutCompanionToken = typeof srv._agyDartCsrfToken === "string" ? srv._agyDartCsrfToken : "";
        finish({ ok: true, url: _popoutCompanionUrl, token: _popoutCompanionToken, reused: false });
      });
    } catch (err) {
      finish({ ok: false, error: String(err?.message || err || "popout_server_start_failed") });
    }
  });
  _popoutCompanionStartPromise = startPromise;
  return startPromise;
}

export function parsePopoutCliArgs(cliArgs = [], env = process.env) {
  const args = Array.isArray(cliArgs) ? cliArgs : [];
  const wantsPopout = args.includes("--popout") || env?.AGY_DART_AUTO_OPEN_POPOUT === "1";
  const wantsPin = args.includes("--no-pin") ? false : true;
  let cliBrowser;
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? "");
    if (arg === "--firefox") {
      cliBrowser = "firefox";
      continue;
    }
    if (arg.startsWith("--browser=")) {
      const parsed = parsePopoutBrowser(arg.slice("--browser=".length));
      if (parsed) cliBrowser = parsed;
      continue;
    }
    if (arg === "--browser" && i + 1 < args.length) {
      const nextArg = String(args[i + 1] ?? "");
      if (!nextArg.startsWith("-")) {
        const parsed = parsePopoutBrowser(nextArg);
        if (parsed) cliBrowser = parsed;
        i += 1;
      }
    }
  }
  const preferredBrowser = cliBrowser ?? getEffectiveConfig({ env }).popoutBrowser;
  return { wantsPopout, wantsPin, preferredBrowser };
}

export async function handlePopoutMutation(
  data = {},
  {
    resolveUrl = null,
    openWindowFn = openPopoutCompanionWindow,
    setAlwaysOnTopFn = setPopoutWindowAlwaysOnTop,
    setWindowThemeFn = setPopoutWindowTheme,
    preferredBrowser = undefined,
    preferredBrowserPath = undefined,
    isShuttingDown = () => _sidecarShuttingDown,
    now = Date.now,
    windowOptions = null,
    env = process.env,
    platform = process.platform,
    arch = process.arch
  } = {}
) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object" };
  }
  for (const key of Object.keys(data)) {
    if (!POPOUT_ALLOWED_KEYS.has(key)) {
      return { ok: false, status: 400, error: `Unexpected field '${key}' in request body` };
    }
  }
  const action = typeof data.action === "string" && data.action.trim() ? data.action.trim() : "open";
  if (!POPOUT_ALLOWED_ACTIONS.has(action)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid 'action' value: expected 'open', 'status', 'setAlwaysOnTop', 'setTheme', 'setShowQuota', 'setHostOnly', or 'setAutoLaunch'"
    };
  }
  const normalizedTheme =
    data.theme === undefined
      ? undefined
      : typeof data.theme === "string" && POPOUT_ALLOWED_THEMES.has(data.theme.trim().toLowerCase())
        ? data.theme.trim().toLowerCase()
        : null;
  if (normalizedTheme === null) {
    return { ok: false, status: 400, error: "Field 'theme' must be 'light' or 'mocha'" };
  }
  const normalizedPalette =
    data.palette === undefined
      ? undefined
      : typeof data.palette === "string" && POPOUT_ALLOWED_PALETTES.has(data.palette.trim().toLowerCase())
        ? data.palette.trim().toLowerCase()
        : null;
  if (normalizedPalette === null) {
    return { ok: false, status: 400, error: "Field 'palette' must be 'macaron', 'sakura', 'unit00', 'kairos', 'pandora', 'echo3', 'candy', or 'classic'" };
  }
  const normalizedLang =
    data.lang === undefined
      ? undefined
      : typeof data.lang === "string" && POPOUT_ALLOWED_LANGS.has(data.lang.trim().toLowerCase())
        ? data.lang.trim().toLowerCase()
        : null;
  if (normalizedLang === null) {
    return { ok: false, status: 400, error: "Field 'lang' must be 'zh' or 'en'" };
  }
  const alwaysOnTopSupported = platform === "win32";
  const canPinCurrent = (res = null) => {
    if (typeof res?.alwaysOnTopSupported === "boolean") return res.alwaysOnTopSupported;
    if (res?.ok && res?.mode === "island") return true;
    if (isLiveIslandChild()) return true;
    if (typeof _popoutSupportsPin === "boolean") return _popoutSupportsPin;
    return alwaysOnTopSupported;
  };

  if (action === "status") {
    if (_popoutOpenPromise) {
      await _popoutOpenPromise.catch(() => {});
    }
    syncAnnotationViewHostFocus();
    return {
      ok: true,
      alwaysOnTop: _popoutAlwaysOnTop,
      alwaysOnTopSupported: isLiveIslandChild() ? true : canPinCurrent(),
      popoutUrl: _popoutCompanionUrl || "",
      windowTitle: POPOUT_WINDOW_TITLE,
      lastHostFocused: getLastSidecarHostFocus(),
      theme: resolvePopoutLiveTheme(),
      palette: resolvePopoutLivePalette(),
      lang: resolvePopoutLiveLang({ env }),
      showQuota: resolvePopoutShowQuota(),
      hostOnly: resolvePopoutHostOnly(),
      autoLaunch: resolvePopoutAutoLaunch({ env }),
      prefsSeq: _popoutLivePrefs.prefsSeq,
      focusSeq: _popoutLivePrefs.focusSeq,
      ...(_popoutMode ? { mode: _popoutMode } : {})
    };
  }

  if (action === "setAlwaysOnTop") {
    if (typeof data.enabled !== "boolean") {
      return { ok: false, status: 400, error: "Field 'enabled' must be a boolean" };
    }
    if (isLiveIslandChild()) {
      _popoutAlwaysOnTop = Boolean(data.enabled);
      _popoutLivePrefs.prefsSeq += 1;
      saveIslandRestoreState({ alwaysOnTop: _popoutAlwaysOnTop });
      notifyIslandSubscribers("setAlwaysOnTop");
      return {
        ok: true,
        supported: true,
        pinned: _popoutAlwaysOnTop,
        found: true,
        mode: "island",
        alwaysOnTop: _popoutAlwaysOnTop,
        alwaysOnTopSupported: true
      };
    }
    if (_popoutSupportsPin === false) {
      return { ok: false, supported: false, pinned: false, alwaysOnTop: false, alwaysOnTopSupported: false, error: "always_on_top_unsupported" };
    }
    const pinRes = await setAlwaysOnTopFn(data.enabled, { title: POPOUT_WINDOW_TITLE, platform });
    if (pinRes && pinRes.ok) {
      _popoutAlwaysOnTop = Boolean(pinRes.pinned);
      notifyIslandSubscribers("setAlwaysOnTop");
    }
    return {
      ...pinRes,
      alwaysOnTop: _popoutAlwaysOnTop,
      alwaysOnTopSupported: canPinCurrent()
    };
  }

  if (action === "setShowQuota") {
    if (typeof data.enabled !== "boolean") {
      return { ok: false, status: 400, error: "Field 'enabled' must be a boolean" };
    }
    const nextShowQuota = Boolean(data.enabled);
    try {
      const store = getRuntimeStore();
      if (store && typeof store.setMeta === "function") {
        store.setMeta(ISLAND_SHOW_QUOTA_META_KEY, nextShowQuota ? "1" : "0");
      }
    } catch {}
    _popoutLivePrefs = {
      ..._popoutLivePrefs,
      showQuota: nextShowQuota,
      prefsSeq: _popoutLivePrefs.prefsSeq + 1
    };
    notifyIslandSubscribers("setShowQuota");
    return {
      ok: true,
      showQuota: nextShowQuota,
      prefsSeq: _popoutLivePrefs.prefsSeq
    };
  }

  if (action === "setHostOnly") {
    if (typeof data.enabled !== "boolean") {
      return { ok: false, status: 400, error: "Field 'enabled' must be a boolean" };
    }
    const nextHostOnly = Boolean(data.enabled);
    try {
      const store = getRuntimeStore();
      if (store && typeof store.setMeta === "function") {
        store.setMeta(ISLAND_HOST_ONLY_META_KEY, nextHostOnly ? "1" : "0");
      }
    } catch {}
    _popoutLivePrefs = {
      ..._popoutLivePrefs,
      hostOnly: nextHostOnly,
      prefsSeq: _popoutLivePrefs.prefsSeq + 1
    };
    notifyIslandSubscribers("setHostOnly");
    return {
      ok: true,
      hostOnly: nextHostOnly,
      prefsSeq: _popoutLivePrefs.prefsSeq
    };
  }

  if (action === "setAutoLaunch") {
    if (typeof data.enabled !== "boolean") {
      return { ok: false, status: 400, error: "Field 'enabled' must be a boolean" };
    }
    const nextAutoLaunch = Boolean(data.enabled);
    try {
      const store = getRuntimeStore();
      if (store && typeof store.setMeta === "function") {
        store.setMeta(ISLAND_AUTO_LAUNCH_META_KEY, nextAutoLaunch ? "1" : "0");
      }
      if (nextAutoLaunch) {
        clearIslandSessionDismissed({ store });
        if (isLiveIslandChild()) {
          saveIslandLaunchPrefs(
            {
              theme: resolvePopoutLiveTheme({ store }),
              palette: resolvePopoutLivePalette({ store }),
              lang: resolvePopoutLiveLang({ env }),
              alwaysOnTop: _popoutAlwaysOnTop
            },
            { store, env }
          );
        }
      }
    } catch {}
    _popoutLivePrefs = {
      ..._popoutLivePrefs,
      autoLaunch: nextAutoLaunch,
      prefsSeq: _popoutLivePrefs.prefsSeq + 1
    };
    notifyIslandSubscribers("setAutoLaunch");
    return {
      ok: true,
      autoLaunch: resolvePopoutAutoLaunch({ env }),
      persistedAutoLaunch: nextAutoLaunch,
      prefsSeq: _popoutLivePrefs.prefsSeq
    };
  }

  if (action === "setTheme") {
    if (normalizedTheme === undefined) {
      return { ok: false, status: 400, error: "Field 'theme' must be 'light' or 'mocha'" };
    }
    const prevLiveTheme = resolvePopoutLiveTheme();
    const targetPalette = normalizedPalette ?? resolvePopoutLivePalette();
    _popoutLivePrefs = {
      ..._popoutLivePrefs,
      theme: normalizedTheme,
      palette: targetPalette,
      prefsSeq: _popoutLivePrefs.prefsSeq + 1
    };
    notifyIslandSubscribers("setTheme");
    if (isLiveIslandChild()) {
      try {
        const nowMs = typeof now === "function" ? now() : Date.now();
        const isDashboardEcho =
          _lastUiAppearanceSync.ts > 0 &&
          nowMs >= _lastUiAppearanceSync.ts &&
          nowMs - _lastUiAppearanceSync.ts <= 2000 &&
          _lastUiAppearanceSync.palette === targetPalette &&
          _lastUiAppearanceSync.effectiveTheme === normalizedTheme;
        if (!isDashboardEcho) {
          const store = getRuntimeStore();
          if (store && typeof store.setUiAppearancePref === "function") {
            const prevPref = store.getUiAppearancePref();
            const shouldUpdateThemeMode =
              prevPref.themeMode !== "auto" || normalizedTheme !== prevLiveTheme;
            store.setUiAppearancePref({
              palette: targetPalette,
              ...(shouldUpdateThemeMode ? { themeMode: normalizedTheme } : {})
            });
          }
        }
      } catch {}
      saveIslandRestoreState({ theme: normalizedTheme, palette: targetPalette });
      return {
        ok: true,
        supported: true,
        applied: true,
        found: true,
        mode: "island",
        chrome: resolvePopoutChromeColors({ theme: normalizedTheme, palette: targetPalette })
      };
    }
    if (_popoutSupportsPin === false) {
      return { ok: false, supported: false, applied: false, error: "window_theme_unsupported" };
    }
    const themeRes = await setWindowThemeFn(
      { theme: normalizedTheme, palette: normalizedPalette ?? targetPalette },
      { title: POPOUT_WINDOW_TITLE, platform, env }
    );
    return themeRes;
  }

  if (data.width !== undefined && (!Number.isFinite(Number(data.width)) || Number(data.width) <= 0)) {
    return { ok: false, status: 400, error: "Field 'width' must be a positive number" };
  }
  if (data.height !== undefined && (!Number.isFinite(Number(data.height)) || Number(data.height) <= 0)) {
    return { ok: false, status: 400, error: "Field 'height' must be a positive number" };
  }
  if (data.focusExisting !== undefined && typeof data.focusExisting !== "boolean") {
    return { ok: false, status: 400, error: "Field 'focusExisting' must be a boolean" };
  }
  if (data.alwaysOnTop !== undefined && typeof data.alwaysOnTop !== "boolean") {
    return { ok: false, status: 400, error: "Field 'alwaysOnTop' must be a boolean" };
  }
  if (data.conversationId !== undefined && (typeof data.conversationId !== "string" || data.conversationId.length > 128)) {
    return { ok: false, status: 400, error: "Field 'conversationId' must be a string (max 128 chars)" };
  }
  if (typeof data.conversationId === "string" && data.conversationId.trim()) {
    recordSidecarHostFocus(data.conversationId);
  }
  if (typeof resolveUrl !== "function") {
    return { ok: false, status: 500, error: "popout_url_resolver_unavailable" };
  }
  if (_popoutOpenPromise) {
    const inflightRes = await _popoutOpenPromise.catch((err) => ({
      ok: false,
      error: String(err?.message || err || "popout_open_failed")
    }));
    return {
      ...inflightRes,
      alwaysOnTop: _popoutAlwaysOnTop,
      alwaysOnTopSupported: canPinCurrent(inflightRes),
      windowTitle: POPOUT_WINDOW_TITLE,
      lastHostFocused: getLastSidecarHostFocus()
    };
  }
  const runOpen = (async () => {
    const resolved = await resolveUrl();
    if (!resolved || !resolved.ok || !resolved.url) {
      return {
        ok: false,
        status: 500,
        error: resolved?.error || "popout_server_unavailable"
      };
    }
    const effectiveFocusExisting =
      data.focusExisting !== undefined ? data.focusExisting : resolved.reused !== false;
    const wantAlwaysOnTop = data.alwaysOnTop !== undefined ? data.alwaysOnTop : (alwaysOnTopSupported || platform === "darwin");
    const effectiveLang = resolvePopoutLiveLang({ explicitLang: normalizedLang, env });
    const resolvedTheme = normalizedTheme ?? resolvePopoutLiveTheme();
    const resolvedPalette = normalizedPalette ?? resolvePopoutLivePalette();
    if (normalizedTheme !== undefined || normalizedPalette !== undefined || normalizedLang !== undefined) {
      _popoutLivePrefs = {
        ..._popoutLivePrefs,
        theme: resolvedTheme,
        palette: resolvedPalette,
        lang: normalizedLang ?? _popoutLivePrefs.lang,
        prefsSeq: _popoutLivePrefs.prefsSeq + 1
      };
      notifyIslandSubscribers("openPrefs");
    }
    if (effectiveFocusExisting && isLiveIslandChild() && openWindowFn === openPopoutCompanionWindow) {
      _popoutLivePrefs.focusSeq += 1;
      if (normalizedTheme !== undefined || normalizedPalette !== undefined || normalizedLang !== undefined) {
        saveIslandRestoreState({
          theme: resolvedTheme,
          palette: resolvedPalette,
          lang: effectiveLang,
          alwaysOnTop: _popoutAlwaysOnTop
        });
      }
      notifyIslandSubscribers("focus");
      return {
        ok: true,
        launched: false,
        focusedExisting: true,
        url: resolved.url,
        mode: "island",
        browser: _popoutBrowser || (platform === "darwin" ? "macos-wkwebview" : "wpf-island"),
        alwaysOnTopSupported: true,
        alwaysOnTop: _popoutAlwaysOnTop
      };
    }
    const effectiveCfg = getEffectiveConfig({ env });
    const effectiveBrowser =
      preferredBrowser !== undefined
        ? parsePopoutBrowser(preferredBrowser) ?? "auto"
        : effectiveCfg.popoutBrowser;
    const effectiveBrowserPath =
      preferredBrowserPath !== undefined ? preferredBrowserPath : effectiveCfg.popoutBrowserPath;
    let persistedOpenAppearance = null;
    if (normalizedTheme === undefined || normalizedPalette === undefined) {
      try {
        const st = getRuntimeStore();
        const pref = st && typeof st.getUiAppearancePref === "function" ? st.getUiAppearancePref() : null;
        if (pref && pref.source === "sqlite") persistedOpenAppearance = pref;
      } catch {}
    }
    const openTheme =
      normalizedTheme !== undefined
        ? normalizedTheme
        : persistedOpenAppearance
          ? POPOUT_ALLOWED_THEMES.has(persistedOpenAppearance.themeMode)
            ? persistedOpenAppearance.themeMode
            : resolvePopoutLiveTheme()
          : undefined;
    const openPalette =
      normalizedPalette !== undefined
        ? normalizedPalette
        : persistedOpenAppearance && POPOUT_ALLOWED_PALETTES.has(persistedOpenAppearance.palette)
          ? persistedOpenAppearance.palette
          : undefined;
    const baseOpenOpts = {
      width: data.width ?? DEFAULT_POPOUT_WIDTH,
      height: data.height ?? DEFAULT_POPOUT_HEIGHT,
      title: POPOUT_WINDOW_TITLE,
      focusExisting: effectiveFocusExisting,
      focusPin: data.alwaysOnTop !== undefined ? data.alwaysOnTop : _popoutAlwaysOnTop,
      alwaysOnTop: wantAlwaysOnTop,
      ...(openTheme !== undefined ? { theme: openTheme } : {}),
      ...(openPalette !== undefined ? { palette: openPalette } : {}),
      ...(typeof resolved.token === "string" && resolved.token ? { apiToken: resolved.token } : {}),
      ...(effectiveLang ? { lang: effectiveLang } : {}),
      showQuota: resolvePopoutShowQuota(),
      hostOnly: resolvePopoutHostOnly(),
      autoLaunch: resolvePopoutAutoLaunch({ env }),
      parentPid: process.pid,
      ...(typeof data.conversationId === "string" && data.conversationId.trim() ? { conversationId: data.conversationId.trim() } : {}),
      preferredBrowser: effectiveBrowser,
      preferredBrowserPath: effectiveBrowserPath,
      expectedVersion: readLocalVersion() || getPackageVersion(),
      env,
      platform,
      arch,
      ...(windowOptions && typeof windowOptions === "object" ? windowOptions : {})
    };
    const onEarlyCrashFallback = createIslandEarlyCrashFallback({
      url: resolved.url,
      openOpts: baseOpenOpts,
      openWindowFn,
      isShuttingDown
    });
    const openRes = await openWindowFn(resolved.url, {
      ...baseOpenOpts,
      ...(openWindowFn === openPopoutCompanionWindow
        ? {
            onIslandSpawned: (child, spec) =>
              attachIslandChild(child, spec, {
                onEarlyCrashFallback:
                  spec?.browser === "native-island-win" || spec?.browser === "macos-wkwebview"
                    ? onEarlyCrashFallback
                    : null,
                now
              })
          }
        : {})
    });
    if (openRes && openRes.ok && typeof openRes.alwaysOnTop === "boolean") {
      _popoutAlwaysOnTop = openRes.alwaysOnTop;
    }
    if (openRes?.ok) {
      _popoutSupportsPin =
        typeof openRes.alwaysOnTopSupported === "boolean"
          ? openRes.alwaysOnTopSupported
          : openRes.mode === "island"
            ? true
            : alwaysOnTopSupported;
      if (typeof openRes.mode === "string") _popoutMode = openRes.mode;
      if (typeof openRes.browser === "string") _popoutBrowser = openRes.browser;
      if (
        openRes.mode === "island" &&
        !openRes.suppressedInTest &&
        (openRes.launched || openRes.focusedExisting)
      ) {
        clearIslandSessionDismissed();
        saveIslandRestoreState({
          theme: resolvePopoutLiveTheme(),
          palette: resolvePopoutLivePalette(),
          lang: effectiveLang,
          alwaysOnTop: typeof openRes.alwaysOnTop === "boolean" ? openRes.alwaysOnTop : _popoutAlwaysOnTop
        });
        if (openRes.browser !== "native-island-win" && platform === "win32" && arch === "x64") {
          scheduleNativeIslandBinaryWarmup({
            env,
            platform,
            arch,
            lang: effectiveLang,
            isShuttingDown
          });
        }
      } else if (openRes.mode && openRes.mode !== "island") {
        clearIslandRestoreState();
      }
    }
    return openRes;
  })();
  _popoutOpenPromise = runOpen;
  let launchRes;
  try {
    launchRes = await runOpen;
  } finally {
    if (_popoutOpenPromise === runOpen) {
      _popoutOpenPromise = null;
    }
  }
  return {
    ...launchRes,
    alwaysOnTop: _popoutAlwaysOnTop,
    alwaysOnTopSupported: canPinCurrent(launchRes),
    windowTitle: POPOUT_WINDOW_TITLE,
    lastHostFocused: getLastSidecarHostFocus()
  };
}

const SIDECAR_SLOW_PHASE_THRESHOLD_MS = 100;
let _sidecarElMonitor = null;
let _sidecarElEnabled = false;
let _sidecarElExitHooked = false;
let _sidecarLastSlowPhase = null;
let _sidecarLastSlowMs = 0;
let _sidecarLastSlowAt = null;

function ensureSidecarEventLoopMonitor() {
  if (_sidecarElMonitor && _sidecarElEnabled) return _sidecarElMonitor;
  try {
    if (!_sidecarElMonitor && typeof monitorEventLoopDelay === "function") {
      _sidecarElMonitor = monitorEventLoopDelay({ resolution: 20 });
    }
    if (_sidecarElMonitor && !_sidecarElEnabled) {
      _sidecarElMonitor.enable();
      _sidecarElEnabled = true;
    }
    if (!_sidecarElExitHooked) {
      _sidecarElExitHooked = true;
      process.once("exit", disableSidecarEventLoopMonitor);
    }
  } catch {
    _sidecarElMonitor = null;
    _sidecarElEnabled = false;
  }
  return _sidecarElMonitor;
}

export function disableSidecarEventLoopMonitor() {
  if (_sidecarElMonitor && _sidecarElEnabled) {
    try {
      _sidecarElMonitor.disable();
    } catch {}
    _sidecarElEnabled = false;
  }
}

function nsToRoundedMs(ns) {
  const n = Number(ns);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number((n / 1e6).toFixed(2));
}

/**
 * Lightweight Sidecar phase latency recorder.
 * Call `const done = markSidecarPhase("api:stats"); try { ... } finally { done(); }`,
 * or `markSidecarPhase("api:stats", () => ...)`, or `markSidecarPhase("api:stats", elapsedMs)`.
 * Records `lastSlowPhase` / `lastSlowMs` / `lastSlowAt` whenever a phase exceeds 100 ms.
 */
export function markSidecarPhase(phase, fnOrElapsedMs) {
  const label = typeof phase === "string" && phase.trim() ? phase.trim().slice(0, 64) : "unknown";
  const recordElapsed = (elapsedMs) => {
    const safeMs = Number(elapsedMs);
    if (Number.isFinite(safeMs) && safeMs > SIDECAR_SLOW_PHASE_THRESHOLD_MS) {
      _sidecarLastSlowPhase = label;
      _sidecarLastSlowMs = Number(safeMs.toFixed(1));
      _sidecarLastSlowAt = new Date().toISOString();
    }
    return Number.isFinite(safeMs) ? safeMs : 0;
  };
  if (typeof fnOrElapsedMs === "number") {
    return recordElapsed(fnOrElapsedMs);
  }
  const start = performance.now();
  if (typeof fnOrElapsedMs === "function") {
    try {
      return fnOrElapsedMs();
    } finally {
      recordElapsed(performance.now() - start);
    }
  }
  let finished = false;
  return () => {
    if (finished) return 0;
    finished = true;
    return recordElapsed(performance.now() - start);
  };
}

export function getSidecarEventLoopDiagnostics() {
  const mon = ensureSidecarEventLoopMonitor();
  let p50Ms = 0;
  let p95Ms = 0;
  let maxMs = 0;
  try {
    if (mon && Number(mon.count) > 0) {
      p50Ms = nsToRoundedMs(mon.percentile(50));
      p95Ms = nsToRoundedMs(mon.percentile(95));
      maxMs = nsToRoundedMs(mon.max);
    }
  } catch {}
  return {
    p50Ms,
    p95Ms,
    maxMs,
    lastSlowPhase: _sidecarLastSlowPhase,
    lastSlowMs: _sidecarLastSlowMs,
    ...(_sidecarLastSlowAt ? { lastSlowAt: _sidecarLastSlowAt } : {})
  };
}

export function closeRuntimeStore() {
  disableSidecarEventLoopMonitor();
  stopWatchdogMonitor();
  closePopoutCompanionServer();
  _lastSidecarHostFocus = { conversationId: "", ts: 0, title: "" };
  _islandAutoFollowState = { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };
  _annotationViewObserver?.reset?.();
  _annotationViewObserver = null;
  _lastObservedAnnotationView = { conversationId: "", viewMs: 0 };
  _popoutAlwaysOnTop = false;
  _popoutSupportsPin = null;
  _popoutOpenPromise = null;
  _convProjectIdCache.clear();
  _activeFastMetadataHandler?.clearCache?.();
  _activeFastMetadataHandler = null;
  claimedTranscriptStatCache.clear();
  resetParsedDiagCache();
  clearConversationSummaryCache();
  clearTranscriptScanCache();
  clearConversationApiBackoff();
  cachedSafetyAudit = { ts: 0, report: null };
  resetSafetyAuditCache();
  updateCoordinator.resetUpdateState();
  defaultQuotaCoordinator.reset();
  if (_runtimeStore) {
    try {
      _runtimeStore.close();
    } catch {}
    _runtimeStore = null;
  }
  if (_testFallbackDbDir) {
    try {
      fs.rmSync(_testFallbackDbDir, { recursive: true, force: true });
    } catch {}
    _testFallbackDbDir = "";
  }
  _runtimeInitialized = false;
  _hostStartTime = null;
  _hostSessionId = "";
  _appStartTime = null;
}

export function reconcileAppSessionOverrides(store, hostStartTs, hostSessionId = "") {
  if (!store || typeof store.getMeta !== "function") return { cleared: false, updated: false };
  const hostStart = Number(hostStartTs);
  if (!Number.isFinite(hostStart) || hostStart <= 0) {
    return { cleared: false, updated: false };
  }
  const recordedRaw = store.getMeta("app_session_start_time", null);
  const storedStart =
    recordedRaw !== null && recordedRaw !== undefined && String(recordedRaw).trim() !== ""
      ? Number(recordedRaw)
      : NaN;
  const recordedId = hostSessionId && store.getMeta("app_session_host_id", "");
  const hasStart = Number.isFinite(storedStart) && storedStart > 0;
  // Before POSIX host detection, older installs could persist a dashboard's own start time.
  const restarted = hostSessionId
    ? Boolean(recordedId && hostSessionId !== recordedId)
    : hasStart && Math.abs(hostStart - storedStart) > 5000;
  if (restarted) store.clearSessionOverrides?.();
  const saveId = Boolean(hostSessionId && hostSessionId !== recordedId);
  if (!hasStart || restarted || saveId) {
    store.setMeta?.("app_session_start_time", String(Math.floor(hostStart)));
    if (saveId) store.setMeta?.("app_session_host_id", hostSessionId);
    return { cleared: restarted, updated: true };
  }
  return { cleared: false, updated: false };
}

function getRuntimeStore() {
  if (!_runtimeStore) {
    const hasExplicitDb =
      typeof process.env.AGY_DART_DB_PATH === "string" && process.env.AGY_DART_DB_PATH.trim() !== "";
    if (!hasExplicitDb && process.env.NODE_TEST_CONTEXT) {
      // Never fall back to mutating the user's real ~/.agy-dart/context.db under node --test
      if (!_testFallbackDbDir) {
        _testFallbackDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-test-runtime-"));
      }
      if (!_testFallbackExitHookInstalled) {
        _testFallbackExitHookInstalled = true;
        process.once("exit", () => {
          if (_testFallbackDbDir) {
            try {
              fs.rmSync(_testFallbackDbDir, { recursive: true, force: true });
            } catch {}
            _testFallbackDbDir = "";
          }
        });
      }
      _runtimeStore = new ContextModeStore(path.join(_testFallbackDbDir, "context.db"));
    } else {
      _runtimeStore = new ContextModeStore();
    }
  }
  if (!_runtimeInitialized) {
    // Clear session-level overrides only on a confirmed host restart & scrub legacy global keepalive keys
    try {
      const hostStart = getHostStartTime();
      if (hostStart > 0) {
        _runtimeStore.open();
        _runtimeStore._withWriteTx(() => reconcileAppSessionOverrides(_runtimeStore, hostStart, _hostSessionId));
      }
      _runtimeStore.sanitizeModelTtlState?.();
      _runtimeInitialized = true;
    } catch {}
  }
  return _runtimeStore;
}

let cachedPkgVersion = null;
let cachedHtmlTemplate = { mtimeMs: -1, size: -1, withVer: "" };

export function invalidateVersionCache() {
  cachedPkgVersion = null;
  cachedHtmlTemplate = { mtimeMs: -1, size: -1, withVer: "" };
  uiAssetCache.clear();
}

export function getStaticUiAsset(pathname) {
  if (typeof pathname !== "string" || !Object.prototype.hasOwnProperty.call(UI_STATIC_ASSETS, pathname)) {
    return null;
  }
  const spec = UI_STATIC_ASSETS[pathname];
  try {
    const st = fs.statSync(spec.file);
    const cached = uiAssetCache.get(pathname);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return { contentType: spec.contentType, body: cached.body };
    }
    const body = fs.readFileSync(spec.file, "utf8");
    uiAssetCache.set(pathname, { mtimeMs: st.mtimeMs, size: st.size, body });
    return { contentType: spec.contentType, body };
  } catch {
    return null;
  }
}

export function registerSidecarUiAssets(app, ResponseCtor = null) {
  if (!app || typeof app.page !== "function") return;
  for (const [routePath, spec] of Object.entries(UI_STATIC_ASSETS)) {
    app.page(routePath, () => {
      const asset = getStaticUiAsset(routePath);
      if (!asset) {
        return ResponseCtor
          ? new ResponseCtor("Not Found", {
              contentType: "text/plain; charset=utf-8",
              status: 404,
              headers: { "X-Content-Type-Options": "nosniff" }
            })
          : "";
      }
      if (ResponseCtor) {
        return new ResponseCtor(asset.body, {
          contentType: spec.contentType,
          status: 200,
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      }
      return asset.body;
    });
  }
}

function getPackageVersion() {
  if (cachedPkgVersion) return cachedPkgVersion;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../../package.json"), "utf8"));
    if (pkg.version) {
      cachedPkgVersion = pkg.version;
      return cachedPkgVersion;
    }
  } catch {}
  return "1.6.0";
}

function getRenderedHtml(csrfToken = SIDECAR_CSRF_TOKEN, { popout = false } = {}) {
  let withVer = cachedHtmlTemplate.withVer;
  try {
    const st = fs.statSync(HTML_FILE);
    if (!withVer || st.mtimeMs !== cachedHtmlTemplate.mtimeMs || st.size !== cachedHtmlTemplate.size) {
      const raw = fs.readFileSync(HTML_FILE, "utf8");
      const ver = getPackageVersion();
      withVer = raw.replace('id="dashboard-version">--</span>', `id="dashboard-version">v${ver}</span>`);
      cachedHtmlTemplate = { mtimeMs: st.mtimeMs, size: st.size, withVer };
    }
  } catch {
    const raw = fs.readFileSync(HTML_FILE, "utf8");
    const ver = getPackageVersion();
    withVer = raw.replace('id="dashboard-version">--</span>', `id="dashboard-version">v${ver}</span>`);
  }
  let html = withVer;
  const htmlAttrs = [];
  if (popout) {
    htmlAttrs.push('data-popout="1"');
  }
  try {
    const store = getRuntimeStore();
    const appearance =
      store && typeof store.getUiAppearancePref === "function" ? store.getUiAppearancePref() : null;
    if (appearance && appearance.source === "sqlite") {
      htmlAttrs.push(`data-saved-theme-mode="${appearance.themeMode}"`);
      htmlAttrs.push(`data-saved-palette="${appearance.palette}"`);
    }
    if (store && typeof store.getGlobalTtlKeepaliveMaxCount === "function") {
      const ssrGlobalMax = Math.min(20, Math.max(0, Math.floor(Number(store.getGlobalTtlKeepaliveMaxCount()) || 0)));
      const ssrFallbackRaw =
        typeof store.getFallbackNonZeroKeepaliveMaxCount === "function"
          ? Number(store.getFallbackNonZeroKeepaliveMaxCount())
          : NaN;
      const ssrFallbackMax =
        Number.isFinite(ssrFallbackRaw) && ssrFallbackRaw >= 1
          ? Math.min(20, Math.max(1, Math.floor(ssrFallbackRaw)))
          : ssrGlobalMax >= 1
            ? ssrGlobalMax
            : 1;
      const ssrIntervalRaw =
        typeof store.getGlobalTtlKeepaliveIntervalSec === "function"
          ? Number(store.getGlobalTtlKeepaliveIntervalSec())
          : 0;
      const ssrGlobalInterval =
        Number.isFinite(ssrIntervalRaw) && ssrIntervalRaw > 0
          ? Math.min(3600, Math.max(60, Math.floor(ssrIntervalRaw)))
          : 0;
      const ssrMinPctRaw =
        typeof store.getGlobalTtlKeepaliveMinContextPct === "function"
          ? Number(store.getGlobalTtlKeepaliveMinContextPct())
          : 15;
      const ssrMinCtxPct = Number.isFinite(ssrMinPctRaw)
        ? Math.min(100, Math.max(0, Math.floor(ssrMinPctRaw)))
        : 15;
      const isGlobalOn = ssrGlobalMax >= 1;
      if (isGlobalOn) {
        html = html.replace(
          'id="kv-global-keepalive-group" class="keepalive-group keepalive-global-group"',
          'id="kv-global-keepalive-group" class="keepalive-group keepalive-global-group is-on"'
        );
      }
      html = html.replace(
        'id="kv-global-keepalive-btn" onclick="toggleGlobalTtlKeepalive()" class="toggle-chip" data-hydrated="0" data-max="0" data-fallback="1" data-interval="0" data-min-pct="15"',
        `id="kv-global-keepalive-btn" onclick="toggleGlobalTtlKeepalive()" class="${isGlobalOn ? "toggle-chip is-on" : "toggle-chip"}" data-hydrated="1" data-max="${ssrGlobalMax}" data-fallback="${ssrFallbackMax}" data-interval="${ssrGlobalInterval}" data-min-pct="${ssrMinCtxPct}"`
      );
      html = html.replace(
        '>Global Warm: --</button>',
        `>${isGlobalOn ? "Global Warm: ×" : "Global Warm: OFF"}</button>`
      );
      html = html.replace(
        'id="kv-global-keepalive-max" type="number" min="0" max="20" step="1" value=""',
        `id="kv-global-keepalive-max" type="number" min="0" max="20" step="1" value="${ssrGlobalMax}"`
      );
      html = html.replace(
        'id="ka-min-ctx-pct-input" type="number" min="0" max="100" step="1" value="15"',
        `id="ka-min-ctx-pct-input" type="number" min="0" max="100" step="1" value="${ssrMinCtxPct}"`
      );
    }
  } catch {}
  if (htmlAttrs.length > 0) {
    html = html.replace('<html lang="en">', `<html lang="en" ${htmlAttrs.join(" ")}>`);
  }
  if (popout) {
    html = html.replace("<title>agy-dart Context Inspector</title>", `<title>${POPOUT_WINDOW_TITLE}</title>`);
  }
  const tokenMeta = `  <meta name="agy-dart-token" content="${csrfToken}">\n</head>`;
  return html.includes("</head>") ? html.replace("</head>", tokenMeta) : html;
}

// HTTP header/body/session validators imported from ./http-security.mjs

const claimedTranscriptStatCache = new Map(); // `${dbPath}|${txPath}` -> `${mtimeMs}:${size}`
const MAX_CLAIMED_TX_CACHE_ENTRIES = 128;

function setClaimedTranscriptCache(cacheKey, statSig) {
  if (claimedTranscriptStatCache.has(cacheKey)) {
    claimedTranscriptStatCache.delete(cacheKey);
  } else if (claimedTranscriptStatCache.size >= MAX_CLAIMED_TX_CACHE_ENTRIES) {
    const oldest = claimedTranscriptStatCache.keys().next().value;
    if (oldest !== undefined) claimedTranscriptStatCache.delete(oldest);
  }
  claimedTranscriptStatCache.set(cacheKey, statSig);
}

function syncTranscriptClaimsForSteps(store, transcriptOwner, steps, { isFullTranscript = true } = {}) {
  if (!store || !transcriptOwner || !Array.isArray(steps) || steps.length === 0) return true;
  let rootOwner = transcriptOwner;
  try {
    if (typeof store.resolveRootSessionId === "function") {
      rootOwner = store.resolveRootSessionId(transcriptOwner);
    }
  } catch {
    return false;
  }
  let ok = true;
  try {
    store.claimExecutionReceipts(rootOwner, executionReceiptsFromSteps(steps));
  } catch {
    ok = false;
  }
  try {
    const fastClaims = fastToolClaimsFromSteps(steps);
    if (fastClaims.length > 0 && typeof store.claimFastToolClaims === "function") {
      let windowStartIso = "";
      if (!isFullTranscript) {
        let earliestMs = Infinity;
        for (const c of fastClaims) {
          const t = Number.isFinite(c.createdAtMs) ? c.createdAtMs : c.completedAtMs;
          if (Number.isFinite(t) && t < earliestMs) {
            earliestMs = t;
          }
        }
        if (Number.isFinite(earliestMs)) {
          windowStartIso = new Date(earliestMs - 120000).toISOString();
        }
      }
      store.claimFastToolClaims(rootOwner, fastClaims, {
        directConvId: transcriptOwner,
        windowStartIso,
        isFullTranscript
      });
    }
  } catch {
    ok = false;
  }
  return ok;
}

function syncConversationFamilyTranscripts(store, convId, { leasesSnapshot = null } = {}) {
  if (
    !store ||
    !convId ||
    convId === "default" ||
    convId === "all" ||
    convId === "app" ||
    convId === "lifetime" ||
    convId === "__unbound__" ||
    !isSafeConversationId(convId)
  ) {
    return;
  }
  try {
    const rootId = typeof store.resolveRootSessionId === "function" ? store.resolveRootSessionId(convId) : convId;
    const familySet = new Set(
      typeof store.getSessionFamilyIds === "function" ? store.getSessionFamilyIds(rootId) : [rootId]
    );
    familySet.add(convId);
    const leases = Array.isArray(leasesSnapshot) ? leasesSnapshot : listWatchdogLeases(store);
    const candidates = new Map(); // cid -> { txPath, updatedTs }
    for (const lease of leases) {
      if (!lease || !lease.conversationId) continue;
      const cid = lease.conversationId;
      const leaseRoot = lease.rootSessionId || lease.parentConversationId || cid;
      if (!familySet.has(cid) && leaseRoot !== rootId && lease.parentConversationId !== rootId) continue;
      if (lease.transcriptPath && typeof lease.transcriptPath === "string") {
        candidates.set(cid, { txPath: lease.transcriptPath, updatedTs: Number(lease.updatedTs || 0) });
      }
    }
    if (!candidates.has(rootId)) {
      const rootTx =
        resolveCandidateTranscriptPath(rootId, { allowDefaultDb: isDefaultRuntimeStoreDb(store) }) ||
        findTranscriptForConversation(rootId, { exactOnly: true });
      if (rootTx) candidates.set(rootId, { txPath: rootTx, updatedTs: Date.now() });
    }
    const sorted = Array.from(candidates.entries())
      .sort((a, b) => b[1].updatedTs - a[1].updatedTs)
      .slice(0, 12);
    for (const [cid, info] of sorted) {
      const txPath = info.txPath;
      if (!txPath || !fs.existsSync(txPath)) continue;
      let st;
      try {
        st = fs.statSync(txPath);
        if (!st.isFile() || st.size <= 0) continue;
      } catch {
        continue;
      }
      const cacheKey = `${store.dbPath || ""}|${rootId}|${txPath}`;
      const statSig = `${st.mtimeMs}:${st.size}`;
      if (claimedTranscriptStatCache.get(cacheKey) === statSig) continue;
      const isFull = st.size <= 2 * 1024 * 1024;
      let steps;
      if (isFull) {
        const inc = readTranscriptStepsIncremental(txPath, {
          stat: st,
          maxFileBytes: 2 * 1024 * 1024,
          compactOversized: false
        });
        steps = inc.ok ? inc.steps : parseTranscriptLines(fs.readFileSync(txPath, "utf8"));
      } else {
        steps = readTranscriptTail(txPath, 524288);
      }
      if (syncTranscriptClaimsForSteps(store, cid, steps, { isFullTranscript: isFull })) {
        setClaimedTranscriptCache(cacheKey, statSig);
      }
    }
  } catch {}
}

function getStatsPayload(data, defaultConvId = "default", { quotaCoordinator = defaultQuotaCoordinator } = {}) {
  const endPhase = markSidecarPhase("api:stats");
  try {
  const store = getRuntimeStore();
  const appStartTime = getAppStartTime();
  const unboundHostTab = isUnboundSidecarHostRequest(data);
  const { scope, convId, targetSid } = resolveTargetSession(
    data,
    unboundHostTab ? "__unbound__" : defaultConvId
  );
  const isLifetimeScope = scope === "lifetime" || scope === "all";
  const isAppScope = scope === "app" || scope === "session";
  const effectiveConvId =
    !isLifetimeScope && !isAppScope && !unboundHostTab && typeof store.resolveRootSessionId === "function"
      ? store.resolveRootSessionId(convId)
      : unboundHostTab && !isLifetimeScope && !isAppScope
        ? "__unbound__"
        : convId;
  const statsTargetSid = isLifetimeScope ? "all" : isAppScope ? "app" : effectiveConvId;
  maybeRecordSidecarHostFocus(data, convId);
  let stats;
  if (isLifetimeScope) {
    stats = store.getStats("all");
  } else if (isAppScope) {
    stats = store.getStats("app", { sinceTs: appStartTime });
  } else if (effectiveConvId === "__unbound__") {
    stats = store.getStats("__unbound__");
  } else {
    syncConversationFamilyTranscripts(store, effectiveConvId);
    stats = store.getStats(effectiveConvId);
  }

  stats.scope = scope;
  stats.conversationId = convId;
  stats.appStartTime = appStartTime;
  const readCutoffInfo = (sid) =>
    typeof store.getCutoffInfo === "function"
      ? store.getCutoffInfo(sid)
      : { cutoffBytes: store.getCutoff(sid), source: "default", savedCutoffBytes: null, overriddenBy: null };
  const convCutoffInfo = readCutoffInfo(convId);
  const appCutoffInfo = readCutoffInfo("app");
  const globalCutoffInfo = readCutoffInfo(null);
  stats.conversationCutoffBytes = convCutoffInfo.cutoffBytes;
  stats.appCutoffBytes = appCutoffInfo.cutoffBytes;
  stats.globalCutoffBytes = globalCutoffInfo.cutoffBytes;
  stats.conversationCutoffSource = convCutoffInfo.source;
  stats.appCutoffSource = appCutoffInfo.source;
  stats.globalCutoffSource = globalCutoffInfo.source;
  stats.savedGlobalCutoffBytes = globalCutoffInfo.savedCutoffBytes ?? null;
  stats.hasConversationCutoffOverride = store.hasCutoffOverride(convId);
  stats.hasAppCutoffOverride = store.hasCutoffOverride("app");
  const activeCutoffInfo = isLifetimeScope ? globalCutoffInfo : (isAppScope ? appCutoffInfo : convCutoffInfo);
  stats.cutoffBytes = activeCutoffInfo.cutoffBytes;
  stats.cutoffSource = activeCutoffInfo.source;
  stats.cutoffOverriddenBy = activeCutoffInfo.overriddenBy ?? null;

  stats.conversationExemptExtensions = store.getExemptExtensions(convId);
  stats.appExemptExtensions = store.getExemptExtensions("app");
  stats.globalExemptExtensions = store.getExemptExtensions(null);
  stats.exemptExtensions = isLifetimeScope
    ? stats.globalExemptExtensions
    : (isAppScope ? stats.appExemptExtensions : stats.conversationExemptExtensions);

  stats.fileCategories = Object.values(FILE_CATEGORIES);
  stats.conversationExemptCategories = store.getExemptCategories(convId);
  stats.appExemptCategories = store.getExemptCategories("app");
  stats.globalExemptCategories = store.getExemptCategories(null);
  stats.exemptCategories = isLifetimeScope
    ? stats.globalExemptCategories
    : (isAppScope ? stats.appExemptCategories : stats.conversationExemptCategories);

  stats.conversationCustomExtensions = store.getCustomExemptExtensions(convId);
  stats.appCustomExtensions = store.getCustomExemptExtensions("app");
  stats.globalCustomExtensions = store.getCustomExemptExtensions(null);
  stats.customExtensions = isLifetimeScope
    ? stats.globalCustomExtensions
    : (isAppScope ? stats.appCustomExtensions : stats.conversationCustomExtensions);

  // Sandbox preview cap is double cutoff, hard-capped at 8100 B to prevent Antigravity MCP output.txt spills
  const effCfg = getEffectiveConfig();
  const cfgMaxOutputBytes = effCfg.maxOutputBytes || 8100;
  stats.sandboxCapBytes = Math.min(
    8100,
    stats.cutoffBytes > 0
      ? stats.cutoffBytes * 2
      : cfgMaxOutputBytes
  );
  stats.readGuardMode = effCfg.readGuardMode || "soft";
  stats.noiseMaxReadBytes = effCfg.noiseMaxReadBytes ?? 16384;
  stats.reviewMaxReadBytes = effCfg.reviewMaxReadBytes ?? 131072;
  stats.shellDumpMaxBytes = effCfg.shellDumpMaxBytes ?? 16384;
  stats.isPaused = store.isPaused(targetSid);
  stats.cliFilterEnabled = store.isCliFilterEnabled(targetSid);
  stats.readDedupEnabled = store.isReadDedupEnabled(targetSid);
  try {
    stats.settingsInfo = typeof store.getCoreSettingsInfo === "function" ? store.getCoreSettingsInfo(targetSid) : null;
  } catch {
    stats.settingsInfo = null;
  }
  try {
    stats.storageHealth = typeof store.getStorageHealth === "function" ? store.getStorageHealth() : null;
  } catch {
    stats.storageHealth = null;
  }
  const sinceOpts = scope === "app" || scope === "session" ? { sinceTs: appStartTime } : {};
  stats.ghost = store.getGhostStats(statsTargetSid, sinceOpts);
  stats.featureRoi = store.getFeatureRoi(statsTargetSid, { ...sinceOpts, ghost: stats.ghost });
  try {
    stats.starPrompt = store.evaluateStarPrompt({ markTriggered: true });
  } catch {}

  stats.version = getPackageVersion();
  stats.autoUpdateCheckEnabled = isAutoUpdateCheckEnabled();
  try {
    stats.autoUpdateInstall = store.getAutoUpdateInstallInfo();
    const autoState = store.getAutoUpdateRuntimeState();
    const localVer = readLocalVersion() || stats.version;
    stats.autoUpdateNotice =
      autoState.lastAutoUpdatedVersion && (!localVer || autoState.lastAutoUpdatedVersion === localVer)
        ? {
            version: autoState.lastAutoUpdatedVersion,
            previousVersion: autoState.lastAutoUpdatedFrom || "",
            updatedAt: autoState.lastAutoUpdatedAt || "",
            releaseUrl: autoState.lastAutoUpdatedUrl || ""
          }
        : null;
  } catch {
    stats.autoUpdateInstall = { enabled: false, source: "default" };
    stats.autoUpdateNotice = null;
  }

  try {
    const activeQuota = quotaCoordinator || defaultQuotaCoordinator;
    let quotaActivitySig = "";
    if (effectiveConvId && effectiveConvId !== "default" && effectiveConvId !== "__unbound__") {
      const turnSeq = typeof store.getMeta === "function" ? store.getMeta(`conv_turn_seq:${effectiveConvId}`, "") : "";
      const ctxTok = typeof store.getMeta === "function" ? store.getMeta(`conv_ctx_tokens:${effectiveConvId}`, "") : "";
      quotaActivitySig = `${effectiveConvId}:${turnSeq}:${ctxTok}:${stats.totalEvents || 0}`;
    }
    activeQuota.maybeTriggerOnActivity(quotaActivitySig, "stats");
    stats.quota = activeQuota.getSnapshot();
  } catch {
    stats.quota = null;
  }

  stats.diagnostics = {
    ...(stats.diagnostics && typeof stats.diagnostics === "object" ? stats.diagnostics : {}),
    eventLoop: getSidecarEventLoopDiagnostics()
  };

  return stats;
  } finally {
    endPhase();
  }
}

function getDoctorPayload() {
  const endPhase = markSidecarPhase("api:doctor");
  try {
    const base = getRuntimeStore().doctor();
    return {
      ...base,
      eventLoop: getSidecarEventLoopDiagnostics()
    };
  } finally {
    endPhase();
  }
}

const LATEST_SCAN_TTL_MS = 10000;
let cachedLatestScan = { ts: 0, path: null };
export const PARSED_DIAG_CACHE_MAX_ENTRIES = 32;
export const LAST_VALID_DIAG_CACHE_MAX_ENTRIES = 16;
export const LAST_VALID_DIAG_GRACE_MS = 15_000;
const parsedDiagCache = new Map(); // key -> { mtimeMs, size, ttlSec, diag }
const lastValidDiagCache = new Map(); // key -> { ts, transcriptPath, resolvedConvId, diag }

function getLastValidDiagEntry(key, nowMs = Date.now()) {
  if (!key) return null;
  const entry = lastValidDiagCache.get(key);
  if (!entry) return null;
  if (nowMs - entry.ts > LAST_VALID_DIAG_GRACE_MS) {
    lastValidDiagCache.delete(key);
    return null;
  }
  lastValidDiagCache.delete(key);
  lastValidDiagCache.set(key, entry);
  return entry;
}

function setLastValidDiagEntry(key, value, maxEntries = LAST_VALID_DIAG_CACHE_MAX_ENTRIES) {
  if (!key || !value) return;
  if (lastValidDiagCache.has(key)) {
    lastValidDiagCache.delete(key);
  } else {
    while (lastValidDiagCache.size >= maxEntries) {
      const oldest = lastValidDiagCache.keys().next().value;
      if (oldest === undefined) break;
      lastValidDiagCache.delete(oldest);
    }
  }
  lastValidDiagCache.set(key, value);
}

export function getParsedDiagCacheEntry(key) {
  const entry = parsedDiagCache.get(key);
  if (!entry) return undefined;
  // O(1) LRU promotion
  parsedDiagCache.delete(key);
  parsedDiagCache.set(key, entry);
  return entry;
}

export function setParsedDiagCacheEntry(key, value, maxEntries = PARSED_DIAG_CACHE_MAX_ENTRIES) {
  if (parsedDiagCache.has(key)) {
    parsedDiagCache.delete(key);
  } else {
    while (parsedDiagCache.size >= maxEntries) {
      const oldest = parsedDiagCache.keys().next().value;
      if (oldest === undefined) break;
      parsedDiagCache.delete(oldest);
    }
  }
  parsedDiagCache.set(key, value);
}

export function resetParsedDiagCache() {
  parsedDiagCache.clear();
  lastValidDiagCache.clear();
  resetIncrementalTranscriptCache();
}

export function getParsedDiagCacheSize() {
  return parsedDiagCache.size;
}

function parseSafeMaxAgeDays(raw, fallback = 14) {
  if (raw === undefined || raw === null) return fallback;
  const trimmed = String(raw).trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseOptionalPositiveNumber(raw) {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function refreshWallClockTtl(diag, explicitTtlSec, highReasoningSoftCompactRatio = undefined) {
  const nowMs = Date.now();
  if (!diag || !diag.lastPlannerAt) return diag ? { ...diag, serverNowMs: nowMs } : diag;
  const safeTtl =
    parseOptionalPositiveNumber(explicitTtlSec) ??
    parseOptionalPositiveNumber(diag.cacheTtlSec) ??
    DEFAULT_CACHE_TTL_SEC;
  const lastMs = Date.parse(diag.lastPlannerAt);
  if (!Number.isFinite(lastMs)) return { ...diag, serverNowMs: nowMs };
  const idleSeconds = Math.max(0, Math.round((nowMs - lastMs) / 1000));
  const ttlRemainingSec = Math.max(0, safeTtl - idleSeconds);
  const currentContextTokens = diag.currentContextTokens || 0;
  let ttlStatus = "cold";
  if (currentContextTokens >= MIN_CACHEABLE_CONTEXT_TOKENS) {
    if (idleSeconds >= safeTtl) ttlStatus = "expired";
    else if (ttlRemainingSec <= 60) ttlStatus = "expiring";
    else ttlStatus = "warm";
  }
  const { cacheTemperature, compactAdvice } = computeCacheWarmth({
    currentContextTokens,
    idleSeconds,
    ttlSec: safeTtl,
    weightedHitRate: diag.weightedHitRate || 0,
    warnTokens: diag.warnTokens || CONTEXT_WARN_TOKENS,
    criticalTokens: diag.criticalTokens || CONTEXT_CRITICAL_TOKENS,
    coldCompactTokens: diag.coldCompactTokens || 60000,
    delayHotMinTokens: diag.delayHotMinTokens || 30000,
    compactionCount: diag.compactionCount || 0,
    postCompactRetentionRatio: diag.postCompactRetentionRatio ?? null,
    loopCritical: diag?.loopWatch?.status === "critical",
    highReasoning: isHighReasoningModel(diag.currentModel || diag.modelProfile?.id || ""),
    thinkingCostSharePct: diag.thinkingCostSharePct || 0,
    effectiveInputWindowTokens:
      diag.modelProfile?.effectiveInputWindowTokens || diag.modelProfile?.windowTokens || 0,
    ...(highReasoningSoftCompactRatio !== undefined ? { highReasoningSoftCompactRatio } : {})
  });
  const hasActiveCheckIssue = Boolean(
    diag?.checkStatus?.latestCheck?.outcome === "timeout" ||
      diag?.checkStatus?.latestCheck?.outcome === "fail" ||
      (Array.isArray(diag?.checkStatus?.unresolvedFailures) && diag.checkStatus.unresolvedFailures.length > 0) ||
      (diag?.loopWatch?.editFailOscillations || 0) >= 2
  );
  const effectiveCompactAdvice =
    compactAdvice === "delay_hot_cache" && hasActiveCheckIssue ? "none" : compactAdvice;
  return {
    ...diag,
    cacheTtlSec: safeTtl,
    idleSeconds,
    ttlRemainingSec,
    ttlStatus,
    cacheTemperature,
    compactAdvice: effectiveCompactAdvice,
    serverNowMs: nowMs
  };
}

function createEmptyCheckStatus() {
  return {
    latestCheck: null,
    latestRealFailure: null,
    unresolvedFailures: [],
    checksByKind: {},
    history: [],
    hasConfirmedResult: false
  };
}

const CACHE_DIAG_FULL_READ_MAX_BYTES = 2 * 1024 * 1024;
const CACHE_DIAG_COMPACT_SIBLING_MAX_BYTES = 4 * 1024 * 1024;
const CACHE_DIAG_STREAM_FULL_MAX_BYTES = 32 * 1024 * 1024;
const CACHE_DIAG_TAIL_BYTES = 524288;

function getStepIndexBounds(steps) {
  let minIdx = null;
  let maxIdx = null;
  let minTsMs = 0;
  let maxTsMs = 0;
  for (const s of steps || []) {
    if (!s || typeof s !== "object") continue;
    if (!isSubagentStep(s)) {
      const idx = parseExplicitStepIndex(s);
      if (idx !== null) {
        if (minIdx === null || idx < minIdx) minIdx = idx;
        if (maxIdx === null || idx > maxIdx) maxIdx = idx;
      }
    }
    if (typeof s.created_at === "string") {
      const ms = Date.parse(s.created_at);
      if (Number.isFinite(ms) && ms > 0) {
        if (minTsMs === 0 || ms < minTsMs) minTsMs = ms;
        if (ms > maxTsMs) maxTsMs = ms;
      }
    }
  }
  return { minIdx, maxIdx, minTsMs, maxTsMs };
}

function stitchNewerTailSteps(baseSteps, tailSteps) {
  if (!Array.isArray(tailSteps) || tailSteps.length === 0) return baseSteps;
  const baseBounds = getStepIndexBounds(baseSteps);
  const tailBounds = getStepIndexBounds(tailSteps);
  const { maxIdx, maxTsMs } = baseBounds;
  const out = baseSteps.slice();

  // Pre-index primary boundary steps at `maxIdx` so in-place upgrades never duplicate steps
  // or inflate `duplicateStepCount` on clean transcripts.
  const boundaryNamedPos = new Map(); // `${typeUpper}` or `${typeUpper}|${callId}` -> out index
  const boundaryUnidPositions = new Map(); // `${typeUpper}` -> number[] of out indices
  if (maxIdx !== null) {
    for (let i = 0; i < out.length; i++) {
      const b = out[i];
      if (!b || typeof b !== "object" || isSubagentStep(b)) continue;
      if (parseExplicitStepIndex(b) !== maxIdx) continue;
      const typeUpper = typeof b.type === "string" ? b.type.trim().toUpperCase() : "";
      if (!typeUpper) continue;
      if (typeUpper === "GENERIC" || typeUpper === "TOOL_RESULT") {
        const rawId = b.tool_call_id ?? b.call_id ?? b.toolCallId ?? "";
        const normId = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
        if (normId) {
          boundaryNamedPos.set(`${typeUpper}|${normId}`, i);
        } else {
          let arr = boundaryUnidPositions.get(typeUpper);
          if (!arr) {
            arr = [];
            boundaryUnidPositions.set(typeUpper, arr);
          }
          arr.push(i);
        }
      } else {
        boundaryNamedPos.set(typeUpper, i);
      }
    }
  }

  const entireTailIsStrictlyNewer =
    (maxIdx !== null && tailBounds.minIdx !== null && tailBounds.minIdx > maxIdx) ||
    (maxIdx === null && maxTsMs > 0 && tailBounds.minTsMs > 0 && tailBounds.minTsMs > maxTsMs);
  let seenStrictlyNewerPrimary = entireTailIsStrictlyNewer;
  const tailBoundaryUnidCursor = new Map();

  for (const s of tailSteps) {
    if (!s || typeof s !== "object") continue;
    const isSub = isSubagentStep(s);
    const idx = parseExplicitStepIndex(s);
    const tsMs = typeof s.created_at === "string" ? Date.parse(s.created_at) : NaN;
    const hasTs = Number.isFinite(tsMs) && tsMs > 0;

    if (!isSub && maxIdx !== null && idx !== null) {
      if (idx > maxIdx) {
        seenStrictlyNewerPrimary = true;
        out.push(s);
      } else if (idx === maxIdx) {
        const typeUpper = typeof s.type === "string" ? s.type.trim().toUpperCase() : "";
        if (!typeUpper) continue;
        if (typeUpper === "GENERIC" || typeUpper === "TOOL_RESULT") {
          const rawId = s.tool_call_id ?? s.call_id ?? s.toolCallId ?? "";
          const normId = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
          if (normId) {
            const key = `${typeUpper}|${normId}`;
            if (boundaryNamedPos.has(key)) {
              out[boundaryNamedPos.get(key)] = s;
            } else {
              boundaryNamedPos.set(key, out.length);
              out.push(s);
            }
          } else {
            const existingPositions = boundaryUnidPositions.get(typeUpper) || [];
            const cursor = tailBoundaryUnidCursor.get(typeUpper) || 0;
            tailBoundaryUnidCursor.set(typeUpper, cursor + 1);
            if (cursor < existingPositions.length) {
              // Upgrade compact boundary GENERIC/TOOL_RESULT in place without duplicating it.
              out[existingPositions[cursor]] = s;
            } else {
              out.push(s);
            }
          }
        } else if (boundaryNamedPos.has(typeUpper)) {
          const pos = boundaryNamedPos.get(typeUpper);
          const merged = deduplicateTranscriptSteps([out[pos], s]).steps[0];
          if (merged) out[pos] = merged;
        } else {
          boundaryNamedPos.set(typeUpper, out.length);
          out.push(s);
        }
      }
      continue;
    }

    if (hasTs && maxTsMs > 0) {
      if (tsMs > maxTsMs) {
        if (!isSub) seenStrictlyNewerPrimary = true;
        out.push(s);
      }
      continue;
    }

    if (seenStrictlyNewerPrimary) {
      out.push(s);
    }
  }
  return out;
}

function parseCheckRecTsMs(rec) {
  if (!rec || typeof rec.at !== "string") return NaN;
  const ms = Date.parse(rec.at);
  return Number.isFinite(ms) ? ms : NaN;
}

function mergeCheckStatusWithTail(fullStatus, tailStatus, tailMinTsMs = 0) {
  if (!tailStatus || !tailStatus.hasConfirmedResult) return fullStatus;
  if (!fullStatus || !fullStatus.hasConfirmedResult) return tailStatus;

  const mergedByKind = { ...(fullStatus.checksByKind || {}) };
  for (const [k, tailRec] of Object.entries(tailStatus.checksByKind || {})) {
    if (!tailRec) continue;
    const fullRec = mergedByKind[k];
    if (!fullRec) {
      mergedByKind[k] = tailRec;
      continue;
    }
    const tailTs = parseCheckRecTsMs(tailRec);
    const fullTs = parseCheckRecTsMs(fullRec);
    if (!Number.isFinite(fullTs) || !Number.isFinite(tailTs) || tailTs >= fullTs) {
      mergedByKind[k] = tailRec;
    }
  }

  const tailPassKeys = new Set();
  const tailPassKinds = new Set();
  const tailPassEntries = [];
  for (const rec of [...Object.values(tailStatus.checksByKind || {}), ...(tailStatus.history || [])]) {
    if (!rec || rec.outcome !== "pass" || rec.stale) continue;
    if (rec.checkKey) tailPassKeys.add(rec.checkKey);
    if (rec.kind) tailPassKinds.add(rec.kind);
    tailPassEntries.push({
      id: extractCheckIdentity(rec.kind, rec.name, rec.command),
      tsMs: parseCheckRecTsMs(rec)
    });
  }
  const tailFailKeys = new Set(
    (tailStatus.unresolvedFailures || []).map((r) => r && r.checkKey).filter(Boolean)
  );
  const tailUnresolved = Array.isArray(tailStatus.unresolvedFailures) ? tailStatus.unresolvedFailures : [];
  const carriedPreTailFailures = [];
  for (const fullFail of fullStatus.unresolvedFailures || []) {
    if (!fullFail) continue;
    if (fullFail.checkKey && (tailFailKeys.has(fullFail.checkKey) || tailPassKeys.has(fullFail.checkKey))) {
      continue;
    }
    const failTs = parseCheckRecTsMs(fullFail);
    const isInsideTailWindow =
      tailMinTsMs > 0 && Number.isFinite(failTs) && failTs >= tailMinTsMs;
    if (isInsideTailWindow) {
      // Tail ran on untruncated transcript_full.jsonl and is authoritative inside the tail window.
      continue;
    }
    if (fullFail.missingDetails && fullFail.kind && tailPassKinds.has(fullFail.kind)) {
      continue;
    }
    if (tailPassEntries.length > 0) {
      const failId = extractCheckIdentity(fullFail.kind, fullFail.name, fullFail.command, {
        missingDetails: fullFail.missingDetails
      });
      const resolvedByBroadTailPass = tailPassEntries.some(
        (p) =>
          doesPassResolveFailure(p.id, failId) &&
          (!Number.isFinite(failTs) || !Number.isFinite(p.tsMs) || p.tsMs >= failTs)
      );
      if (resolvedByBroadTailPass) {
        continue;
      }
    }
    carriedPreTailFailures.push(fullFail);
  }

  const unresolvedFailures = [...tailUnresolved, ...carriedPreTailFailures];
  // Enforce fail-precedence in checksByKind consistent with analyzeTranscriptCache:
  // an active unresolved failure of kind `k` must not be masked by a narrower passing check of kind `k`.
  for (const failRec of unresolvedFailures) {
    if (!failRec) continue;
    const k = failRec.kind || "check";
    const cur = mergedByKind[k];
    if (!cur || cur.outcome !== "fail") {
      mergedByKind[k] = failRec;
    } else {
      const curTs = parseCheckRecTsMs(cur);
      const failTs = parseCheckRecTsMs(failRec);
      if (Number.isFinite(failTs) && (!Number.isFinite(curTs) || failTs > curTs)) {
        mergedByKind[k] = failRec;
      }
    }
  }

  const fullLatestTs = parseCheckRecTsMs(fullStatus.latestCheck);
  const tailLatestTs = parseCheckRecTsMs(tailStatus.latestCheck);
  const latestCheck =
    tailStatus.latestCheck &&
    (!fullStatus.latestCheck || !Number.isFinite(fullLatestTs) || !Number.isFinite(tailLatestTs) || tailLatestTs >= fullLatestTs)
      ? tailStatus.latestCheck
      : fullStatus.latestCheck;
  const preTailHistory = (fullStatus.history || []).filter((h) => {
    const ts = parseCheckRecTsMs(h);
    return tailMinTsMs > 0 && Number.isFinite(ts) && ts < tailMinTsMs;
  });
  const history = [...preTailHistory, ...(tailStatus.history || [])].slice(-20);

  return {
    latestCheck,
    latestRealFailure: unresolvedFailures[0] ? { ...unresolvedFailures[0] } : null,
    unresolvedFailures,
    checksByKind: mergedByKind,
    history,
    hasConfirmedResult: Boolean(latestCheck)
  };
}

function loadTranscriptStepsForCacheDiag(transcriptPath, st, siblingCompact) {
  const fileSize = Number(st?.size || 0);
  if (fileSize <= CACHE_DIAG_FULL_READ_MAX_BYTES) {
    const inc = readTranscriptStepsIncremental(transcriptPath, {
      stat: st,
      maxFileBytes: CACHE_DIAG_FULL_READ_MAX_BYTES,
      compactOversized: false
    });
    const steps = inc.ok ? inc.steps : parseTranscriptLines(fs.readFileSync(transcriptPath, "utf8"));
    return {
      steps,
      claimsSteps: steps,
      claimsIsFull: true,
      tailStepsForOverlay: null,
      tailMinTsMs: 0,
      keepaliveTailSteps: steps,
      sampling: {
        mode: "full",
        isTailSampled: false,
        sourceFileBytes: fileSize
      }
    };
  }

  const tailSteps = readTranscriptTail(transcriptPath, CACHE_DIAG_TAIL_BYTES);
  const tailBounds = getStepIndexBounds(tailSteps);

  // Tier 1: sibling compact transcript.jsonl (same canonical directory, <= 4 MiB, verifiable continuity before tail)
  if (siblingCompact && siblingCompact.stat.size <= CACHE_DIAG_COMPACT_SIBLING_MAX_BYTES) {
    try {
      const compactInc = readTranscriptStepsIncremental(siblingCompact.path, {
        stat: siblingCompact.stat,
        maxFileBytes: CACHE_DIAG_COMPACT_SIBLING_MAX_BYTES,
        compactOversized: false
      });
      const compactSteps = compactInc.ok
        ? compactInc.steps
        : parseTranscriptLines(fs.readFileSync(siblingCompact.path, "utf8"));
      if (compactSteps.length > 0) {
        const compactBounds = getStepIndexBounds(compactSteps);
        const hasIdxAnchor = compactBounds.maxIdx !== null && tailBounds.minIdx !== null;
        const hasTsAnchor = compactBounds.maxTsMs > 0 && tailBounds.minTsMs > 0;
        const hasStepGapBeforeTail = hasIdxAnchor
          ? compactBounds.maxIdx + 1 < tailBounds.minIdx
          : hasTsAnchor
            ? compactBounds.maxTsMs < tailBounds.minTsMs
            : true;
        if (!hasStepGapBeforeTail) {
          const mergedSteps = stitchNewerTailSteps(compactSteps, tailSteps);
          return {
            steps: mergedSteps,
            claimsSteps: tailSteps,
            claimsIsFull: false,
            tailStepsForOverlay: tailSteps,
            tailMinTsMs: tailBounds.minTsMs,
            keepaliveTailSteps: tailSteps,
            sampling: {
              mode: "compact_full",
              isTailSampled: false,
              sourceFileBytes: fileSize
            }
          };
        }
      }
    } catch {
      // Fall through to Tier 2 streaming reader
    }
  }

  // Tier 2: bounded-memory incremental/chunked streaming scan over transcript_full.jsonl (up to 32 MiB)
  const incStreamRes = readTranscriptStepsIncremental(transcriptPath, {
    stat: st,
    maxFileBytes: CACHE_DIAG_STREAM_FULL_MAX_BYTES,
    compactOversized: true
  });
  const streamRes = incStreamRes.ok
    ? incStreamRes
    : readTranscriptFullLight(transcriptPath, {
        maxFileBytes: CACHE_DIAG_STREAM_FULL_MAX_BYTES
      });
  if (streamRes.ok && (streamRes.steps.length > 0 || tailSteps.length === 0)) {
    return {
      steps: streamRes.steps,
      claimsSteps: tailSteps,
      claimsIsFull: false,
      tailStepsForOverlay: tailSteps,
      tailMinTsMs: tailBounds.minTsMs,
      keepaliveTailSteps: tailSteps,
      sampling: {
        mode: "stream_full",
        isTailSampled: false,
        sourceFileBytes: fileSize
      }
    };
  }

  // Tier 3: bounded tail fallback (> 32 MiB and no usable compact sibling)
  return {
    steps: tailSteps,
    claimsSteps: tailSteps,
    claimsIsFull: false,
    tailStepsForOverlay: null,
    tailMinTsMs: 0,
    keepaliveTailSteps: tailSteps,
    sampling: {
      mode: "tail",
      isTailSampled: true,
      sourceFileBytes: fileSize
    }
  };
}

function sanitizeCheckRecord(rec, allowRawExcerpts = false) {
  if (!rec || typeof rec !== "object") return null;
  const copy = {
    outcome: rec.outcome || "",
    kind: rec.kind || "check",
    checkKey: typeof rec.checkKey === "string" ? rec.checkKey : "",
    name: rec.name || "",
    command: rec.command || "",
    exitCode: rec.exitCode ?? null,
    missingDetails: Boolean(rec.missingDetails),
    missingFailureCount: Math.max(0, Number(rec.missingFailureCount || 0)),
    summaryHeader: typeof rec.summaryHeader === "string" ? rec.summaryHeader : "",
    ...(Array.isArray(rec.batchNames) && rec.batchNames.length > 0 ? { batchNames: rec.batchNames.slice(0, 4) } : {}),
    ...(Array.isArray(rec.batchKeys) && rec.batchKeys.length > 0 ? { batchKeys: rec.batchKeys.slice(0, 12) } : {}),
    files: Array.isArray(rec.files) ? rec.files.slice(0, 3) : [],
    editEpoch: rec.editEpoch ?? 0,
    launchStep: rec.launchStep ?? rec.stepIndex ?? -1,
    stepIndex: rec.stepIndex ?? -1,
    seq: rec.seq ?? 0,
    at: rec.at || null
  };
  if (rec.stale === true) {
    copy.stale = true;
    copy.staleReason = rec.staleReason || null;
  }
  if (allowRawExcerpts) {
    copy.firstErrorLine = typeof rec.firstErrorLine === "string" ? rec.firstErrorLine : "";
    copy.errorExcerpt = typeof rec.errorExcerpt === "string" ? rec.errorExcerpt : "";
  } else {
    copy.firstErrorLine = "";
    copy.errorExcerpt = "";
  }
  return copy;
}

function sanitizeCheckStatusForScope(rawCheckStatus, allowRawExcerpts = false) {
  if (!rawCheckStatus || typeof rawCheckStatus !== "object") {
    return createEmptyCheckStatus();
  }
  const latestCheck = sanitizeCheckRecord(rawCheckStatus.latestCheck, allowRawExcerpts);
  const latestRealFailure = sanitizeCheckRecord(rawCheckStatus.latestRealFailure, allowRawExcerpts);
  const unresolvedFailures = Array.isArray(rawCheckStatus.unresolvedFailures)
    ? rawCheckStatus.unresolvedFailures.map((r) => sanitizeCheckRecord(r, allowRawExcerpts)).filter(Boolean)
    : [];
  const checksByKind = {};
  if (rawCheckStatus.checksByKind && typeof rawCheckStatus.checksByKind === "object") {
    for (const [k, v] of Object.entries(rawCheckStatus.checksByKind)) {
      const cleaned = sanitizeCheckRecord(v, allowRawExcerpts);
      if (cleaned) checksByKind[k] = cleaned;
    }
  }
  const history = Array.isArray(rawCheckStatus.history)
    ? rawCheckStatus.history.slice(-20).map((r) => sanitizeCheckRecord(r, allowRawExcerpts)).filter(Boolean)
    : [];
  return {
    latestCheck,
    latestRealFailure,
    unresolvedFailures,
    checksByKind,
    history,
    hasConfirmedResult: Boolean(rawCheckStatus.hasConfirmedResult && latestCheck)
  };
}

function formatCalibrationCacheStamp(historicalMap) {
  if (!historicalMap || typeof historicalMap !== "object") return "";
  const keys = Object.keys(historicalMap).sort();
  if (keys.length === 0) return "";
  return keys.map((k) => `${k}:${historicalMap[k]?.updatedTs || 0}`).join(",");
}

function inferConvIdFromTranscriptPath(transcriptPath, fallbackConvId = "") {
  if (fallbackConvId && fallbackConvId !== "default" && fallbackConvId !== "all" && fallbackConvId !== "app") {
    return fallbackConvId;
  }
  if (!transcriptPath || typeof transcriptPath !== "string") return "";
  // .../brain/<convId>/.system_generated/logs/transcript.jsonl
  const logDir = path.dirname(transcriptPath);
  const sysDir = path.dirname(logDir);
  if (path.basename(sysDir) === ".system_generated") {
    const candidate = path.basename(path.dirname(sysDir));
    if (candidate && isSafeConversationId(candidate)) return candidate;
  }
  return "";
}

function isUnboundSidecarHostRequest(data = {}) {
  const rawExplicitConv = typeof data?.conversationId === "string" ? data.conversationId.trim() : "";
  if (rawExplicitConv === "__unbound__") return true;
  if (data?.fromSidecarHost !== true) return false;
  return !rawExplicitConv;
}

function isSidecarConversationActive(conversationId, store, nowMs = Date.now(), { leasesSnapshot = null } = {}) {
  if (!conversationId || conversationId === "__unbound__" || conversationId === "default" || !store) {
    return false;
  }
  try {
    if (typeof store.isWatchdogEnabled === "function" && !store.isWatchdogEnabled()) {
      return false;
    }
    const leases = Array.isArray(leasesSnapshot) ? leasesSnapshot : listWatchdogLeases(store);
    if (!Array.isArray(leases) || leases.length === 0) return false;
    const { childHeartbeatByParent, activeChildParents } = collectChildSubagentActivity(leases, {
      nowMs,
      maxAgeMs: DEFAULT_STALE_LEASE_MS
    });
    if (activeChildParents.has(conversationId)) return true;
    const lease = leases.find((l) => l && l.conversationId === conversationId) || null;
    if (!lease || (lease.phase === "IDLE" && lease.subphase !== "stopped_bg_pending")) {
      return false;
    }
    const latestHb = Math.max(
      Number(lease.lastHeartbeatTs || 0),
      Number(lease.updatedTs || 0),
      Number(childHeartbeatByParent.get(conversationId) || 0)
    );
    if (latestHb <= 0 || nowMs - latestHb > DEFAULT_STALE_LEASE_MS) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getCacheDiagPayload(data, defaultConvId = "default", { leasesSnapshot = null, leaseById = null } = {}) {
  const unboundHostTab = isUnboundSidecarHostRequest(data);
  const { scope, convId } = resolveTargetSession(data, unboundHostTab ? "default" : defaultConvId);
  const cfg = getEffectiveConfig();
  const store = getRuntimeStore();
  const readLeaseCached = (cid) => {
    if (!cid) return null;
    if (leaseById instanceof Map) return leaseById.get(cid) || null;
    return readWatchdogLease(store, cid);
  };
  const idleWakeupProtection = store.getIdleWakeupStats(scope === "conversation" ? (unboundHostTab ? "__unbound__" : convId) : null);
  const ttlDesktopNotifyEnabled = store.isTtlDesktopNotifyEnabled();
  const globalTtlKeepaliveMaxCount = store.getGlobalTtlKeepaliveMaxCount();
  const fallbackTtlKeepaliveMaxCount = store.getFallbackNonZeroKeepaliveMaxCount();
  const globalTtlKeepaliveMinContextPct = store.getGlobalTtlKeepaliveMinContextPct();
  const globalTtlKeepaliveIntervalSec = store.getGlobalTtlKeepaliveIntervalSec();
  const deliveryLatencyMs = store.getTtlKeepaliveDeliveryMs();
  const isSpecificConvForKa = Boolean(
    convId && convId !== "default" && convId !== "all" && convId !== "app"
  );
  const kaConvId = unboundHostTab ? "__unbound__" : isSpecificConvForKa ? convId : "";
  const isExplicitSubagentForKa = Boolean(
    kaConvId &&
      kaConvId !== "__unbound__" &&
      isSidecarConversationSubagent(kaConvId, { store, ...(leaseById instanceof Map ? { lease: leaseById.get(kaConvId) || null } : {}) })
  );
  const kaState =
    !isExplicitSubagentForKa && kaConvId
      ? store.getTtlKeepaliveState(kaConvId)
      : { usedCount: 0, coldMissTripped: false, lastSentTs: 0, lastError: "" };
  const initialCustomOverride = Boolean(
    !isExplicitSubagentForKa && kaConvId && store.hasCustomTtlKeepaliveOverride(kaConvId)
  );
  const defaultWindowTokens = resolveModelProfile(null).windowTokens;
  const convIntervalSec = isExplicitSubagentForKa
    ? globalTtlKeepaliveIntervalSec
    : store.getTtlKeepaliveIntervalSec(kaConvId || null);
  const minRemainRaw = cfg.ttlKeepaliveMinRemainSec;
  const minRemainSec =
    minRemainRaw !== undefined && minRemainRaw !== null && Number.isFinite(Number(minRemainRaw))
      ? Math.min(120, Math.max(0, Math.floor(Number(minRemainRaw))))
      : 15;
  const leadSec = Math.min(180, Math.max(10, Math.floor(Number(cfg.ttlKeepaliveLeadSec) || 60)));
  const deliveryCompSec = deliveryLatencyMs > 0 ? Math.min(20, Math.ceil(deliveryLatencyMs / 1000)) : 0;
  const defaultProfileTtl = resolveModelProfile(null).ttlSec;
  const initEffLead = Math.min(leadSec, Math.max(5, Math.floor(defaultProfileTtl * 0.5)));
  const initTriggerLead = Math.min(Math.max(5, Math.floor(defaultProfileTtl * 0.75)), initEffLead + deliveryCompSec);
  const ttlKeepalive = {
    conversationId: kaConvId,
    enabled: isExplicitSubagentForKa ? false : store.isTtlKeepaliveEnabled(kaConvId || null),
    supported: !isExplicitSubagentForKa,
    isSubagent: isExplicitSubagentForKa,
    maxCount: store.getTtlKeepaliveMaxCount(kaConvId || null),
    globalMaxCount: globalTtlKeepaliveMaxCount,
    fallbackMaxCount: fallbackTtlKeepaliveMaxCount,
    intervalSec: convIntervalSec,
    globalIntervalSec: globalTtlKeepaliveIntervalSec,
    intervalMode: convIntervalSec > 0 ? "fixed" : "auto",
    minContextPct: globalTtlKeepaliveMinContextPct,
    minContextTokens: initialCustomOverride
      ? 0
      : Math.round((defaultWindowTokens * globalTtlKeepaliveMinContextPct) / 100),
    windowTokens: defaultWindowTokens,
    isCustomOverride: initialCustomOverride,
    usedCount: kaState.usedCount,
    coldMissTripped: Boolean(kaState.coldMissTripped),
    deliveryLatencyMs,
    leadSec,
    minRemainSec,
    effectiveMinRemainSec: computeEffectiveKeepaliveMinRemainSec(minRemainSec, deliveryCompSec, initTriggerLead),
    cacheOriginTs: 0,
    effectiveTtlSec: defaultProfileTtl,
    estimatedExpireTs: 0,
    remainingSec: null,
    narrowMarginSkipped: false,
    narrowMarginRemSec: null,
    shortCliffSkip: null,
    inFlight: false,
    pendingAck: Boolean(!isExplicitSubagentForKa && isKeepalivePendingAckActive(kaState)),
    hasLease: false,
    leasePhase: "",
    leaseSubphase: "",
    leaseStopReason: "",
    narrowSkippedCount: 0,
    manualKeepaliveCount: 0,
    lastSentTs: kaState.lastSentTs || 0,
    lastError: kaState.lastError || ""
  };
  const mergeWatchdogKeepaliveTelemetry = (baseKa) => {
    try {
      const wdMon = getWatchdogMonitor();
      const targetId = baseKa?.conversationId || "";
      const wdStatus = wdMon.getStatus({
        conversationId: targetId,
        scope,
        refresh: false,
        includeRichRescue: false,
        leasesSnapshot
      });
      const wdKa = wdStatus?.ttlKeepalive || null;
      const wdStats = wdStatus?.stats || null;
      const narrowSkippedCount = Number(wdStats?.ttlKeepaliveNarrowSkippedCount || 0);
      const manualKeepaliveCount = Number(wdStats?.manualKeepaliveCount || 0);
      if (baseKa?.isSubagent) {
        return {
          ...baseKa,
          supported: false,
          inFlight: false,
          pendingAck: false,
          narrowMarginSkipped: false,
          narrowMarginRemSec: null,
          shortCliffSkip: null,
          hasLease: false,
          cacheOriginTs: 0,
          estimatedExpireTs: 0,
          remainingSec: null,
          narrowSkippedCount,
          manualKeepaliveCount
        };
      }
      if (wdKa && wdKa.conversationId === targetId) {
        return {
          ...baseKa,
          supported: Boolean(wdKa.supported),
          minRemainSec: wdKa.minRemainSec,
          effectiveMinRemainSec: wdKa.effectiveMinRemainSec,
          cacheOriginTs: wdKa.cacheOriginTs,
          effectiveTtlSec: wdKa.effectiveTtlSec,
          estimatedExpireTs: wdKa.estimatedExpireTs,
          remainingSec: wdKa.remainingSec,
          narrowMarginSkipped: Boolean(wdKa.narrowMarginSkipped),
          narrowMarginRemSec: wdKa.narrowMarginRemSec ?? null,
          shortCliffSkip: wdKa.shortCliffSkip ?? null,
          inFlight: Boolean(wdKa.inFlight),
          pendingAck: Boolean(wdKa.pendingAck),
          hasLease: Boolean(wdKa.hasLease),
          leasePhase: wdKa.leasePhase || "",
          leaseSubphase: wdKa.leaseSubphase || "",
          leaseStopReason: wdKa.leaseStopReason || "",
          narrowSkippedCount,
          manualKeepaliveCount
        };
      }
      return {
        ...baseKa,
        supported: typeof wdMon.keepaliveSendFn === "function" && !baseKa?.isSubagent,
        narrowSkippedCount,
        manualKeepaliveCount
      };
    } catch {
      return baseKa;
    }
  };
  const rawTtl = data.ttl !== undefined && data.ttl !== "" ? data.ttl : cfg.cacheTtlSec;
  const explicitTtlSec = parseOptionalPositiveNumber(rawTtl);
  const envWindowTokens = parseOptionalPositiveNumber(cfg.windowTokens);
  const envWarnTokens = parseOptionalPositiveNumber(cfg.warnTokens);
  const envCritTokens = parseOptionalPositiveNumber(cfg.criticalTokens);
  const softCompactRatio = cfg.highReasoningSoftCompactRatio;
  const isSpecificConv = scope === "conversation" && convId && convId !== "default" && convId !== "all" && convId !== "app";
  const convDiagGraceKey =
    !unboundHostTab && isSpecificConv
      ? `conv:${convId}:${explicitTtlSec ?? "auto"}:${envWindowTokens ?? ""}:${envWarnTokens ?? ""}:${envCritTokens ?? ""}:${softCompactRatio ?? ""}:${data.cwd || ""}`
      : "";
  const buildGraceDiagResponse = (prevEntry, kaBase = ttlKeepalive) => {
    const graceDiag = refreshWallClockTtl(prevEntry.diag, explicitTtlSec, softCompactRatio);
    const graceResolvedId = prevEntry.resolvedConvId || (isSpecificConv ? convId : "");
    const resolvedWinTokens =
      Number(graceDiag?.modelProfile?.windowTokens) > 0
        ? Math.floor(Number(graceDiag.modelProfile.windowTokens))
        : defaultWindowTokens;
    const graceKeepalive = mergeWatchdogKeepaliveTelemetry({
      ...kaBase,
      windowTokens: resolvedWinTokens,
      minContextTokens: kaBase.isCustomOverride
        ? 0
        : Math.round((resolvedWinTokens * globalTtlKeepaliveMinContextPct) / 100)
    });
    const conversationActive = isSidecarConversationActive(
      graceResolvedId || (isSpecificConv ? convId : ""),
      store,
      Date.now(),
      { leasesSnapshot }
    );
    const effectiveDiag =
      conversationActive &&
      graceDiag.watermark !== "critical" &&
      (graceDiag.compactAdvice === "opportunistic_cold_compact" ||
        graceDiag.compactAdvice === "high_reasoning_purify")
        ? { ...graceDiag, compactAdvice: "none" }
        : graceDiag;
    const allowCheckExcerpts = Boolean(
      scope === "conversation" &&
        !unboundHostTab &&
        data?.conversationConfirmed !== false &&
        isSpecificConv
    );
    const scopedCheckStatus =
      scope === "conversation"
        ? sanitizeCheckStatusForScope(effectiveDiag.checkStatus, allowCheckExcerpts)
        : createEmptyCheckStatus();
    return {
      ok: true,
      transcriptFound: true,
      scope,
      conversationId: convId,
      resolvedConversationId: graceResolvedId || convId,
      conversationActive,
      ttlDesktopNotifyEnabled,
      globalTtlKeepaliveMaxCount,
      fallbackTtlKeepaliveMaxCount,
      globalTtlKeepaliveMinContextPct,
      globalTtlKeepaliveIntervalSec,
      idleWakeupProtection,
      ttlKeepalive: graceKeepalive,
      ...effectiveDiag,
      checkStatus: scopedCheckStatus,
      driftBreakdown: effectiveDiag.driftBreakdown ?? createEmptyDriftBreakdown(),
      shortGapColdSummary: effectiveDiag.shortGapColdSummary ?? createEmptyShortGapColdSummary(),
      contextComposition: effectiveDiag.contextComposition ?? createEmptyContextComposition(),
      subagentBreakdown: effectiveDiag.subagentBreakdown ?? createEmptySubagentBreakdown(),
      serverNowMs: effectiveDiag.serverNowMs ?? Date.now()
    };
  };
  let transcriptPath = null;
  if (unboundHostTab && scope === "conversation") {
    transcriptPath = null;
  } else if (isSpecificConv) {
    transcriptPath = isSafeConversationId(convId)
      ? findTranscriptForConversation(convId, { exactOnly: true })
      : null;
    if (!transcriptPath) {
      const leaseTx = readLeaseCached(convId)?.transcriptPath;
      if (leaseTx && typeof leaseTx === "string" && !isUncPath(leaseTx) && fs.existsSync(leaseTx)) {
        transcriptPath = leaseTx;
      }
    }
  } else {
    const now = Date.now();
    if (now - cachedLatestScan.ts < LATEST_SCAN_TTL_MS && cachedLatestScan.path && fs.existsSync(cachedLatestScan.path)) {
      transcriptPath = cachedLatestScan.path;
    } else {
      // Fast path: check recent non-subagent leases in store before scanning brain/
      let leaseBestPath = null;
      let leaseBestMtime = 0;
      try {
        const allRecentLeases = (Array.isArray(leasesSnapshot) ? leasesSnapshot : listWatchdogLeases(store))
          .filter((l) => l && !l.isSubagent && typeof l.transcriptPath === "string" && l.transcriptPath.trim())
          .sort((a, b) => Number(b.updatedTs || 0) - Number(a.updatedTs || 0));
        const guiRecentLeases = allRecentLeases.filter((l) => !isCliTranscriptPath(l.transcriptPath));
        const recentLeases = (guiRecentLeases.length > 0 ? guiRecentLeases : allRecentLeases).slice(0, 12);
        for (const l of recentLeases) {
          if (isUncPath(l.transcriptPath)) continue;
          try {
            const st = fs.statSync(l.transcriptPath);
            if (st.isFile() && st.mtimeMs > leaseBestMtime) {
              leaseBestMtime = st.mtimeMs;
              leaseBestPath = l.transcriptPath;
            }
          } catch {}
        }
      } catch {}
      transcriptPath = leaseBestPath || findTranscriptForConversation(null);
      cachedLatestScan = { ts: now, path: transcriptPath };
    }
  }
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    const prevMissingValid = convDiagGraceKey ? getLastValidDiagEntry(convDiagGraceKey, Date.now()) : null;
    if (prevMissingValid && prevMissingValid.diag?.turnsWithUsage > 0 && prevMissingValid.diag?.currentContextTokens > 0) {
      return buildGraceDiagResponse(prevMissingValid);
    }
    const defProfile = resolveModelProfile(null);
    const effectiveWindow = envWindowTokens ?? defProfile.windowTokens;
    const windowSource = envWindowTokens !== undefined ? "explicit" : "profile";
    const ttlSource = explicitTtlSec !== undefined ? "explicit" : "profile";
    const effTtl = explicitTtlSec ?? defProfile.ttlSec;
    const conversationActive = isSpecificConv
      ? isSidecarConversationActive(convId, store, Date.now(), { leasesSnapshot })
      : false;
    const noTxKeepalive = mergeWatchdogKeepaliveTelemetry({
      ...ttlKeepalive,
      windowTokens: effectiveWindow,
      minContextTokens: ttlKeepalive.isCustomOverride
        ? 0
        : Math.round((effectiveWindow * globalTtlKeepaliveMinContextPct) / 100)
    });
    return {
      ok: true,
      transcriptFound: false,
      scope,
      conversationId: convId,
      conversationActive,
      serverNowMs: Date.now(),
      ttlDesktopNotifyEnabled,
      globalTtlKeepaliveMaxCount,
      fallbackTtlKeepaliveMaxCount,
      globalTtlKeepaliveMinContextPct,
      globalTtlKeepaliveIntervalSec,
      idleWakeupProtection,
      hostIdleWakeups: emptyHostIdleWakeups(),
      ttlKeepalive: noTxKeepalive,
      cacheTtlSec: effTtl,
      ttlSource,
      ttlCalibration: {
        origin: ttlSource,
        profileId: defProfile.id,
        warmSamples: 0,
        coldSamples: 0,
        maxWarmGapSec: null,
        minColdMissGapSec: null,
        estimatedTtlSec: effTtl,
        confidence: ttlSource === "explicit" ? "high" : "low"
      },
      maxWarmHitGapSec: null,
      ttlStatus: "cold",
      cacheTemperature: "cold",
      compactAdvice: "none",
      estimatedCostSavingsPct: 0,
      estimatedInputCostUsd: 0,
      estimatedSavedUsd: 0,
      estimatedWastedUsd: 0,
      cacheCreationTokensTotal: 0,
      thinkingTokensTotal: 0,
      cacheWriteMultiplier: defProfile.cacheWriteMultiplier,
      windowSource,
      watermark: "ok",
      warnTokens: envWarnTokens ?? Math.round(effectiveWindow * 0.65),
      criticalTokens: envCritTokens ?? Math.round(effectiveWindow * 0.80),
      contextUtilization: 0,
      modelProfile: {
        id: defProfile.id,
        windowTokens: effectiveWindow,
        windowSource,
        defaultTtlSec: defProfile.ttlSec,
        cacheDiscountRate: defProfile.cacheDiscountRate,
        inputPer1M: defProfile.inputPer1M,
        cacheWriteMultiplier: defProfile.cacheWriteMultiplier,
        cacheWrite1hMultiplier: defProfile.cacheWrite1hMultiplier
      },
      weightedHitRate: 0,
      avgTurnHitRate: 0,
      reportedCacheTurns: 0,
      unreportedCacheTurns: 0,
      unreportedCacheInputTokensTotal: 0,
      reportedInputTokensTotal: 0,
      duplicateStepCount: 0,
      transcriptSampling: {
        mode: "none",
        isTailSampled: false,
        sourceFileBytes: 0
      },
      currentContextTokens: 0,
      peakContextTokens: 0,
      bustCount: 0,
      bustsByCause: {
        ttl_idle_expiry: 0,
        model_switch: 0,
        compaction_or_truncation: 0,
        system_injection: 0,
        multimodal_media: 0,
        prefix_drift: 0
      },
      driftBreakdown: createEmptyDriftBreakdown(),
      shortGapColdSummary: createEmptyShortGapColdSummary(),
      wastedTokensTotal: 0,
      duplicateReadCount: 0,
      loopWatch: {
        status: "ok",
        windowSize: 0,
        repeatRate: 0,
        maxRepeatCount: 0,
        topRepeatedCall: null,
        editFailOscillations: 0,
        oscillatingFiles: [],
        reason: null
      },
      checkStatus: createEmptyCheckStatus(),
      contextComposition: createEmptyContextComposition(),
      subagentBreakdown: createEmptySubagentBreakdown(),
      recentTurns: [],
      topContextDeltas: [],
      recentBusts: []
    };
  }
  let lastBaseKeyPrefix = "";
  let lastEffectiveKeepalive = ttlKeepalive;
  try {
    const st = fs.statSync(transcriptPath);
    const resolvedObsConvId = inferConvIdFromTranscriptPath(transcriptPath, isSpecificConv ? convId : "");
    let effectiveTtlKeepalive = ttlKeepalive;
    if (isSpecificConvForKa && isSafeConversationId(kaConvId) && !isExplicitSubagentForKa) {
      if (isSidecarConversationSubagent(kaConvId, { store, transcriptPath, ...(leaseById instanceof Map ? { lease: leaseById.get(kaConvId) || null } : {}) })) {
        effectiveTtlKeepalive = {
          ...ttlKeepalive,
          enabled: false,
          supported: false,
          isSubagent: true,
          isCustomOverride: false,
          minContextTokens: 0,
          usedCount: 0,
          coldMissTripped: false,
          lastSentTs: 0,
          lastError: ""
        };
      }
    } else if (!unboundHostTab && !isSpecificConvForKa && resolvedObsConvId) {
      const obsIsSubagent = isSidecarConversationSubagent(resolvedObsConvId, { store, transcriptPath, ...(leaseById instanceof Map ? { lease: leaseById.get(resolvedObsConvId) || null } : {}) });
      const fallbackPrimaryConvId = obsIsSubagent
        ? getWatchdogMonitor().getStatus({ scope, refresh: false })?.ttlKeepalive?.conversationId || ""
        : resolvedObsConvId;
      if (fallbackPrimaryConvId) {
        const resolvedKa = store.getTtlKeepaliveState(fallbackPrimaryConvId);
        const resolvedCustom = store.hasCustomTtlKeepaliveOverride(fallbackPrimaryConvId);
        const resolvedInterval = store.getTtlKeepaliveIntervalSec(fallbackPrimaryConvId);
        effectiveTtlKeepalive = {
          ...ttlKeepalive,
          conversationId: fallbackPrimaryConvId,
          enabled: store.isTtlKeepaliveEnabled(fallbackPrimaryConvId),
          supported: true,
          isSubagent: false,
          maxCount: store.getTtlKeepaliveMaxCount(fallbackPrimaryConvId),
          intervalSec: resolvedInterval,
          intervalMode: resolvedInterval > 0 ? "fixed" : "auto",
          isCustomOverride: resolvedCustom,
          usedCount: resolvedKa.usedCount,
          coldMissTripped: Boolean(resolvedKa.coldMissTripped),
          lastSentTs: resolvedKa.lastSentTs || 0,
          lastError: resolvedKa.lastError || ""
        };
      }
    }
    const resolveObsWorkspaceCwd = () => {
      if (resolvedObsConvId && isSafeConversationId(resolvedObsConvId)) {
        try {
          const leaseCwd = readLeaseCached(resolvedObsConvId)?.cwd;
          if (leaseCwd && typeof leaseCwd === "string" && leaseCwd.trim()) {
            return leaseCwd.trim();
          }
        } catch {}
        try {
          const rootOwner =
            typeof store.resolveRootSessionId === "function"
              ? store.resolveRootSessionId(resolvedObsConvId)
              : resolvedObsConvId;
          const candidateSids =
            rootOwner && rootOwner !== resolvedObsConvId ? [resolvedObsConvId, rootOwner] : [resolvedObsConvId];
          for (const sid of candidateSids) {
            const cp = typeof store.getSessionCheckpoint === "function" ? store.getSessionCheckpoint(sid) : null;
            if (cp && typeof cp.worktree === "string" && cp.worktree.trim()) {
              return cp.worktree.trim();
            }
          }
          const knownRoots = collectKnownWorktrees(store, rootOwner || resolvedObsConvId);
          if (knownRoots.length > 0) return knownRoots[0];
        } catch {}
        try {
          const summary = lookupConversationSummary(resolvedObsConvId, {
            transcriptPath,
            allowDefaultDb: isDefaultRuntimeStoreDb(store)
          });
          if (summary?.cwd && typeof summary.cwd === "string" && summary.cwd.trim()) {
            return summary.cwd.trim();
          }
        } catch {}
      }
      if (typeof data.cwd === "string" && data.cwd.trim()) {
        const rawCwd = data.cwd.trim();
        if (!rawCwd.includes("\0") && !isUncPath(rawCwd) && path.isAbsolute(rawCwd) && !isUnsafeBroadRoot(rawCwd)) {
          return path.resolve(rawCwd);
        }
      }
      return "";
    };
    const obsWorkspaceCwd = resolveObsWorkspaceCwd();
    const historicalTtlByProfile = store.getAllModelTtlCalibrations();
    const calStamp = formatCalibrationCacheStamp(historicalTtlByProfile);
    const baseKeyPrefix = `${transcriptPath}:${explicitTtlSec ?? "auto"}:${envWindowTokens ?? ""}:${envWarnTokens ?? ""}:${envCritTokens ?? ""}:${softCompactRatio ?? ""}:${obsWorkspaceCwd}`;
    lastBaseKeyPrefix = baseKeyPrefix;
    lastEffectiveKeepalive = effectiveTtlKeepalive;
    const siblingCompact =
      st.size > CACHE_DIAG_FULL_READ_MAX_BYTES ? resolveSiblingCompactTranscript(transcriptPath) : null;
    const compactSig = siblingCompact
      ? `${siblingCompact.path}:${siblingCompact.stat.mtimeMs}:${siblingCompact.stat.size}`
      : "";
    const cacheKey = `${baseKeyPrefix}:${calStamp}`;
    const cached = getParsedDiagCacheEntry(cacheKey);
    let diag;
    let parsedSteps = null;
    if (
      cached &&
      cached.mtimeMs === st.mtimeMs &&
      cached.size === st.size &&
      (cached.compactSig || "") === compactSig
    ) {
      diag = refreshWallClockTtl(cached.diag, explicitTtlSec, softCompactRatio);
      if (diag?.turnsWithUsage > 0 && (diag?.currentContextTokens > 0 || diag?.compactionCount > 0)) {
        const validRecord = {
          ts: Date.now(),
          transcriptPath,
          resolvedConvId: resolvedObsConvId || (isSpecificConv ? convId : ""),
          diag: cached.diag
        };
        setLastValidDiagEntry(baseKeyPrefix, validRecord);
        if (convDiagGraceKey) setLastValidDiagEntry(convDiagGraceKey, validRecord);
      }
    } else {
      const loaded = loadTranscriptStepsForCacheDiag(transcriptPath, st, siblingCompact);
      const steps = loaded.steps;
      parsedSteps = loaded.keepaliveTailSteps;
      const transcriptOwner = inferConvIdFromTranscriptPath(transcriptPath);
      if (transcriptOwner && transcriptOwner === resolvedObsConvId) {
        const rootOwner =
          typeof store.resolveRootSessionId === "function"
            ? store.resolveRootSessionId(transcriptOwner)
            : transcriptOwner;
        if (
          syncTranscriptClaimsForSteps(store, transcriptOwner, loaded.claimsSteps, {
            isFullTranscript: loaded.claimsIsFull
          })
        ) {
          setClaimedTranscriptCache(`${store.dbPath || ""}|${rootOwner}|${transcriptPath}`, `${st.mtimeMs}:${st.size}`);
        }
        syncConversationFamilyTranscripts(store, transcriptOwner, { leasesSnapshot });
      }
      const nowMs = Date.now();
      const obsConvId = resolvedObsConvId;
      const diagOpts = {
        nowMs,
        historicalTtlByProfile,
        conversationId: obsConvId
      };
      if (obsWorkspaceCwd) diagOpts.workspaceCwd = obsWorkspaceCwd;
      if (explicitTtlSec !== undefined) diagOpts.ttlSec = explicitTtlSec;
      if (envWindowTokens !== undefined) diagOpts.windowTokens = envWindowTokens;
      if (envWarnTokens !== undefined) diagOpts.warnTokens = envWarnTokens;
      if (envCritTokens !== undefined) diagOpts.criticalTokens = envCritTokens;
      if (softCompactRatio !== undefined) diagOpts.highReasoningSoftCompactRatio = softCompactRatio;
      const prevValid =
        steps.length === 0
          ? getLastValidDiagEntry(baseKeyPrefix, nowMs) ||
            (convDiagGraceKey ? getLastValidDiagEntry(convDiagGraceKey, nowMs) : null)
          : null;
      if (
        steps.length === 0 &&
        prevValid &&
        prevValid.diag?.turnsWithUsage > 0 &&
        prevValid.diag?.currentContextTokens > 0
      ) {
        diag = refreshWallClockTtl(prevValid.diag, explicitTtlSec, softCompactRatio);
      } else {
        diag = analyzeTranscriptCache(steps, {
          ...diagOpts,
          ...(loaded.sampling.isTailSampled ? { isTailSlice: true } : {})
        });
        // Preserve full-fidelity checkStatus excerpts from transcript_full.jsonl tail without
        // wiping earlier unresolved failures or checksByKind entries recorded before the tail.
        if (Array.isArray(loaded.tailStepsForOverlay) && loaded.tailStepsForOverlay.length > 0) {
          try {
            const tailDiag = analyzeTranscriptCache(loaded.tailStepsForOverlay, {
              ...diagOpts,
              isTailSlice: true
            });
            if (tailDiag?.checkStatus?.hasConfirmedResult) {
              const mergedCheckStatus = mergeCheckStatusWithTail(
                diag.checkStatus,
                tailDiag.checkStatus,
                loaded.tailMinTsMs || 0
              );
              const mergedHasActiveIssue = Boolean(
                mergedCheckStatus?.latestCheck?.outcome === "timeout" ||
                  mergedCheckStatus?.latestCheck?.outcome === "fail" ||
                  (Array.isArray(mergedCheckStatus?.unresolvedFailures) &&
                    mergedCheckStatus.unresolvedFailures.length > 0) ||
                  (diag?.loopWatch?.editFailOscillations || 0) >= 2
              );
              diag = {
                ...diag,
                checkStatus: mergedCheckStatus,
                compactAdvice:
                  diag.compactAdvice === "delay_hot_cache" && mergedHasActiveIssue ? "none" : diag.compactAdvice
              };
            }
          } catch {}
        }
        diag = {
          ...diag,
          transcriptSampling: loaded.sampling
        };
        let finalCalStamp = calStamp;
        if (diag.ttlObservations && Object.keys(diag.ttlObservations).length > 0) {
          const recRes = store.recordModelTtlObservations(diag.ttlObservations, obsConvId, nowMs);
          if (recRes && recRes.updatedProfiles > 0) {
            finalCalStamp = formatCalibrationCacheStamp(store.getAllModelTtlCalibrations(nowMs));
          }
        }
        setParsedDiagCacheEntry(`${baseKeyPrefix}:${finalCalStamp}`, {
          mtimeMs: st.mtimeMs,
          size: st.size,
          compactSig,
          ttlSec: explicitTtlSec,
          diag
        });
        if (diag?.turnsWithUsage > 0 && (diag?.currentContextTokens > 0 || diag?.compactionCount > 0)) {
          const validRecord = {
            ts: nowMs,
            transcriptPath,
            resolvedConvId: resolvedObsConvId || (isSpecificConv ? convId : ""),
            diag
          };
          setLastValidDiagEntry(baseKeyPrefix, validRecord);
          if (convDiagGraceKey) setLastValidDiagEntry(convDiagGraceKey, validRecord);
        }
        diag = { ...diag, serverNowMs: nowMs };
      }
    }

    // Layer-2 post-flush cold-miss circuit breaker & live window-token threshold sync
    const kaTargetForDiag = effectiveTtlKeepalive.conversationId;
    if (
      kaTargetForDiag &&
      kaTargetForDiag !== "__unbound__" &&
      !effectiveTtlKeepalive.isSubagent &&
      kaTargetForDiag === resolvedObsConvId
    ) {
      const liveKa = store.getTtlKeepaliveState(kaTargetForDiag);
      if (hasPendingKeepaliveColdCheck(liveKa)) {
        const tailToCheck = parsedSteps || readWatchdogTranscriptTail(transcriptPath, 32768).steps;
        const info = inspectLatestTurnInSteps(tailToCheck);
        if (isKeepaliveTurnFlushedForRound(info, liveKa) && info.cacheReadReported === true) {
          const expectedDispatchId = liveKa.lastDispatchId || "";
          const expectedDispatchMode = liveKa.lastDispatchMode || "";
          const expectedPendingId = liveKa.pendingColdCheckId || "";
          const expectedLastSentTs = liveKa.lastSentTs || 0;
          const expectedUsed = liveKa.usedCount || 0;
          const applyLayer2 = () => {
            const curKa = store.getTtlKeepaliveState(kaTargetForDiag);
            if (
              curKa.lastDispatchId !== expectedDispatchId ||
              curKa.lastDispatchMode !== expectedDispatchMode ||
              curKa.pendingColdCheckId !== expectedPendingId ||
              curKa.lastSentTs !== expectedLastSentTs ||
              curKa.usedCount !== expectedUsed ||
              curKa.pendingAck ||
              curKa.inKeepaliveTurn
            ) {
              return Boolean(curKa.coldMissTripped);
            }
            const nextColdTripped = Boolean(curKa.coldMissTripped || info.cacheReadTokens === 0);
            const checkedId = expectedPendingId || expectedDispatchId;
            store.setTtlKeepaliveState(kaTargetForDiag, {
              coldMissTripped: nextColdTripped,
              pendingColdCheckId: "",
              ...(checkedId ? { lastColdCheckedId: checkedId } : {}),
              lastColdCheckUsed: Math.max(curKa.usedCount || 0, curKa.lastColdCheckUsed || 0),
              updatedTs: Date.now()
            });
            return nextColdTripped;
          };
          const nextColdTripped =
            typeof store._withWriteTx === "function"
              ? (store.open?.(), store._withWriteTx(applyLayer2))
              : applyLayer2();
          effectiveTtlKeepalive = { ...effectiveTtlKeepalive, coldMissTripped: nextColdTripped };
        }
      }
      if (diag?.currentContextTokens > 0 || diag?.compactionCount > 0) {
        try {
          const nextCtxFloor = Math.max(0, Math.floor(Number(diag.currentContextTokens || 0)));
          const isStalePreCompactLease = (l) =>
            Boolean(
              diag?.compactionCount > 0 &&
                Number(l?.contextTokens || 0) > Math.max(nextCtxFloor * 1.25, nextCtxFloor + 8000)
            );
          const cachedIdle = leaseById instanceof Map ? leaseById.get(kaTargetForDiag) || null : undefined;
          const needsIdleSync =
            cachedIdle === undefined ||
            Boolean(
              cachedIdle &&
                cachedIdle.phase === WATCHDOG_PHASES.IDLE &&
                !cachedIdle.isSubagent &&
                (Number(cachedIdle.contextTokens || 0) === 0 || isStalePreCompactLease(cachedIdle))
            );
          const idleLease = needsIdleSync ? readWatchdogLease(store, kaTargetForDiag) : null;
          if (
            idleLease &&
            idleLease.phase === WATCHDOG_PHASES.IDLE &&
            !idleLease.isSubagent &&
            (Number(idleLease.contextTokens || 0) === 0 || isStalePreCompactLease(idleLease))
          ) {
            const parsedLastPlannerMs = diag.lastPlannerAt ? Date.parse(diag.lastPlannerAt) : NaN;
            const anchorTs = idleLease.idleAnchorTs || idleLease.updatedTs || 0;
            const syncedOriginTs =
              Number.isFinite(parsedLastPlannerMs) &&
              parsedLastPlannerMs > 0 &&
              anchorTs > 0 &&
              parsedLastPlannerMs <= anchorTs &&
              anchorTs - parsedLastPlannerMs <= 30 * 60 * 1000
                ? Math.floor(parsedLastPlannerMs)
                : idleLease.cacheOriginTs;
            const staleCompacted = isStalePreCompactLease(idleLease);
            writeWatchdogLeaseIfUnchanged(store, idleLease.updatedTs, idleLease.phase, {
              ...idleLease,
              contextTokens: nextCtxFloor,
              ...(staleCompacted
                ? {
                    watermark: diag.watermark || "ok",
                    compactAdvice: diag.compactAdvice || "none"
                  }
                : {}),
              ...(Number(diag.modelProfile?.windowTokens) > 0
                ? { windowTokens: Math.floor(Number(diag.modelProfile.windowTokens)) }
                : {}),
              ...(diag.currentModel ? { model: diag.currentModel } : {}),
              ...(syncedOriginTs > 0 ? { cacheOriginTs: syncedOriginTs } : {})
            });
          }
        } catch {}
      }
    }
    const resolvedWinTokens =
      Number(diag?.modelProfile?.windowTokens) > 0
        ? Math.floor(Number(diag.modelProfile.windowTokens))
        : defaultWindowTokens;
    effectiveTtlKeepalive = mergeWatchdogKeepaliveTelemetry({
      ...effectiveTtlKeepalive,
      windowTokens: resolvedWinTokens,
      minContextTokens: effectiveTtlKeepalive.isCustomOverride
        ? 0
        : Math.round((resolvedWinTokens * globalTtlKeepaliveMinContextPct) / 100)
    });

    const activeTargetConvId = resolvedObsConvId || (isSpecificConv ? convId : "");
    const conversationActive = isSidecarConversationActive(activeTargetConvId, store, Date.now(), { leasesSnapshot });
    if (
      conversationActive &&
      diag.watermark !== "critical" &&
      (diag.compactAdvice === "opportunistic_cold_compact" ||
        diag.compactAdvice === "high_reasoning_purify")
    ) {
      diag = { ...diag, compactAdvice: "none" };
    }
    const allowCheckExcerpts = Boolean(
      scope === "conversation" &&
        !unboundHostTab &&
        data?.conversationConfirmed !== false &&
        isSpecificConv
    );
    const scopedCheckStatus =
      scope === "conversation"
        ? sanitizeCheckStatusForScope(diag.checkStatus, allowCheckExcerpts)
        : createEmptyCheckStatus();
    return {
      ok: true,
      transcriptFound: true,
      scope,
      conversationId: convId,
      resolvedConversationId: resolvedObsConvId || convId,
      conversationActive,
      ttlDesktopNotifyEnabled,
      globalTtlKeepaliveMaxCount,
      fallbackTtlKeepaliveMaxCount,
      globalTtlKeepaliveMinContextPct,
      globalTtlKeepaliveIntervalSec,
      idleWakeupProtection,
      ttlKeepalive: effectiveTtlKeepalive,
      ...diag,
      checkStatus: scopedCheckStatus,
      driftBreakdown: diag.driftBreakdown ?? createEmptyDriftBreakdown(),
      shortGapColdSummary: diag.shortGapColdSummary ?? createEmptyShortGapColdSummary(),
      contextComposition: diag.contextComposition ?? createEmptyContextComposition(),
      subagentBreakdown: diag.subagentBreakdown ?? createEmptySubagentBreakdown(),
      serverNowMs: diag.serverNowMs ?? Date.now()
    };
  } catch (err) {
    const nowErrMs = Date.now();
    const prevErrValid =
      (lastBaseKeyPrefix ? getLastValidDiagEntry(lastBaseKeyPrefix, nowErrMs) : null) ||
      (convDiagGraceKey ? getLastValidDiagEntry(convDiagGraceKey, nowErrMs) : null);
    if (prevErrValid && prevErrValid.diag?.turnsWithUsage > 0 && prevErrValid.diag?.currentContextTokens > 0) {
      return buildGraceDiagResponse(prevErrValid, lastEffectiveKeepalive);
    }
    return {
      ok: false,
      transcriptFound: false,
      serverNowMs: Date.now(),
      checkStatus: createEmptyCheckStatus(),
      driftBreakdown: createEmptyDriftBreakdown(),
      shortGapColdSummary: createEmptyShortGapColdSummary(),
      recentBusts: [],
      contextComposition: createEmptyContextComposition(),
      subagentBreakdown: createEmptySubagentBreakdown(),
      error: err?.message || String(err)
    };
  }
}

function collectKnownWorktrees(store, sessionId = "default", sinceTs = null) {
  if (!store) return [];
  const roots = new Set();
  try {
    if (typeof store.open === "function") store.open();
    if (!store.db) return [];
    const sid = sessionId || "default";
    const isAll = sid === "all" || sid === "lifetime";
    const isApp = sid === "app" && sinceTs !== null && sinceTs !== undefined && Number.isFinite(Number(sinceTs));
    const sinceNum = isApp ? Number(sinceTs) : null;
    const sinceIso = isApp ? new Date(sinceNum).toISOString() : null;

    const queries = [
      () =>
        isAll
          ? store.db
              .prepare("SELECT DISTINCT worktree FROM session_checkpoints WHERE worktree != '' ORDER BY updated_ts DESC LIMIT 20")
              .all()
          : isApp
            ? store.db
                .prepare("SELECT DISTINCT worktree FROM session_checkpoints WHERE worktree != '' AND updated_ts >= ? ORDER BY updated_ts DESC LIMIT 20")
                .all(sinceNum)
            : store.db
                .prepare("SELECT DISTINCT worktree FROM session_checkpoints WHERE session_id = ? AND worktree != '' LIMIT 10")
                .all(sid),
      () =>
        isAll
          ? store.db
              .prepare("SELECT DISTINCT worktree FROM sources WHERE worktree != '' ORDER BY created_ts DESC LIMIT 20")
              .all()
          : isApp
            ? store.db
                .prepare("SELECT DISTINCT worktree FROM sources WHERE worktree != '' AND (created_ts >= ? OR created_at >= ?) ORDER BY created_ts DESC LIMIT 20")
                .all(sinceNum, sinceIso)
            : store.db
                .prepare("SELECT DISTINCT worktree FROM sources WHERE session_id = ? AND worktree != '' ORDER BY created_ts DESC LIMIT 20")
                .all(sid),
      () =>
        isAll
          ? store.db
              .prepare("SELECT DISTINCT worktree FROM events WHERE worktree != '' ORDER BY seq DESC LIMIT 20")
              .all()
          : isApp
            ? store.db
                .prepare("SELECT DISTINCT worktree FROM events WHERE worktree != '' AND created_at >= ? ORDER BY seq DESC LIMIT 20")
                .all(sinceIso)
            : store.db
                .prepare("SELECT DISTINCT worktree FROM events WHERE session_id = ? AND worktree != '' ORDER BY seq DESC LIMIT 20")
                .all(sid)
    ];

    for (const run of queries) {
      try {
        for (const row of run() || []) {
          if (row?.worktree && typeof row.worktree === "string") {
            const raw = row.worktree.trim();
            if (!raw || raw.includes("\0") || isUncPath(raw) || !path.isAbsolute(raw)) {
              continue;
            }
            const resolved = path.resolve(raw);
            if (!isUncPath(resolved) && !isUnsafeBroadRoot(resolved)) {
              roots.add(resolved);
            }
          }
        }
      } catch {}
    }

    try {
      const metaRows =
        isAll || isApp
          ? store.db
              .prepare("SELECT key, value FROM meta WHERE key LIKE 'session_workspace:%' OR key LIKE 'watchdog_lease:%'")
              .all()
          : store.db
              .prepare("SELECT key, value FROM meta WHERE key IN (?, ?)")
              .all(`session_workspace:${sid}`, `watchdog_lease:${sid}`);
      for (const row of metaRows || []) {
        if (!row || typeof row.value !== "string" || !row.value.startsWith("{")) continue;
        let parsed = null;
        try {
          parsed = JSON.parse(row.value);
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== "object") continue;
        const ts = Number.isFinite(Number(parsed.updatedTs))
          ? Number(parsed.updatedTs)
          : Number.isFinite(Number(parsed.ts))
            ? Number(parsed.ts)
            : 0;
        if (isApp && ts < sinceNum) continue;
        const raw = typeof parsed.cwd === "string" ? parsed.cwd.trim() : "";
        if (!raw || raw.includes("\0") || isUncPath(raw) || !path.isAbsolute(raw)) {
          continue;
        }
        const resolved = path.resolve(raw);
        if (!isUncPath(resolved) && !isUnsafeBroadRoot(resolved)) {
          roots.add(resolved);
        }
      }
    } catch {}
  } catch {}
  return Array.from(roots);
}

function isFilesystemRoot(dirPath) {
  const resolved = path.resolve(dirPath);
  const root = path.parse(resolved).root;
  if (!root) return false;
  return process.platform === "win32"
    ? resolved.toLowerCase() === root.toLowerCase()
    : resolved === root;
}

function isPathInsideRoot(candidatePath, rootPath) {
  const normCand = process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  const normRoot = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
  const rel = path.relative(normRoot, normCand);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !rel.startsWith("../") && !path.isAbsolute(rel))
  );
}

function resolveCanonicalPath(p) {
  const real = typeof fs.realpathSync.native === "function"
    ? fs.realpathSync.native(p)
    : fs.realpathSync(p);
  if (process.platform === "win32") {
    const driveMatch = real.match(/^\\\\\?\\([a-zA-Z]:\\.*)$/);
    if (driveMatch) return driveMatch[1];
  }
  return real;
}

function isUnsafeBroadRoot(dirPath) {
  if (isUncPath(dirPath)) return true;
  if (isFilesystemRoot(dirPath)) return true;
  const resolved = path.resolve(dirPath);
  if (isUncPath(resolved)) return true;
  let realResolved = resolved;
  try {
    realResolved = resolveCanonicalPath(resolved);
    if (isUncPath(realResolved) || isFilesystemRoot(realResolved)) return true;
  } catch {}
  const home = path.resolve(os.homedir());
  let realHome = home;
  try {
    realHome = resolveCanonicalPath(home);
  } catch {}
  // Reject os.homedir() itself and any ancestor directory of os.homedir() (e.g. C:\Users, /Users, /home),
  // including Windows 8.3 short-name aliases (e.g. C:\Users\ADMINI~1)
  return (
    isPathInsideRoot(home, resolved) ||
    isPathInsideRoot(realHome, resolved) ||
    isPathInsideRoot(home, realResolved) ||
    isPathInsideRoot(realHome, realResolved)
  );
}

/**
 * Strictly whitelist explicit `cwd` parameters for `/api/handoff` against known workspace roots
 * recorded in SQLite. Blocks UNC paths (including Windows mixed-slash UNC `/\host\share`), relative paths,
 * filesystem roots, home/ancestor directories, arbitrary external directories, and symlink/junction escapes
 * before touching the filesystem or spawning `git`.
 */
export function resolveAllowedHandoffCwd(rawCwd, knownRoots = []) {
  if (typeof rawCwd !== "string") return "";
  const trimmed = rawCwd.trim();
  if (!trimmed || trimmed.includes("\0")) return "";
  if (isUncPath(trimmed)) return "";
  if (!path.isAbsolute(trimmed)) return "";
  const resolvedCandidate = path.resolve(trimmed);
  if (isUncPath(resolvedCandidate) || isUnsafeBroadRoot(resolvedCandidate)) return "";

  for (const rawRoot of knownRoots) {
    if (!rawRoot || typeof rawRoot !== "string") continue;
    const trimmedRoot = rawRoot.trim();
    if (!trimmedRoot || trimmedRoot.includes("\0") || isUncPath(trimmedRoot)) {
      continue;
    }
    if (!path.isAbsolute(trimmedRoot)) continue;
    const resolvedRoot = path.resolve(trimmedRoot);
    if (isUncPath(resolvedRoot) || isUnsafeBroadRoot(resolvedRoot)) continue;
    const mayBeWinShortAlias =
      process.platform === "win32" && (resolvedCandidate.includes("~") || resolvedRoot.includes("~"));
    if (!isPathInsideRoot(resolvedCandidate, resolvedRoot) && !mayBeWinShortAlias) continue;
    try {
      const canonicalRoot = resolveCanonicalPath(resolvedRoot);
      if (isUncPath(canonicalRoot) || isUnsafeBroadRoot(canonicalRoot)) continue;
      const canonicalCand = resolveCanonicalPath(resolvedCandidate);
      if (isUncPath(canonicalCand) || isUnsafeBroadRoot(canonicalCand)) continue;
      if (isPathInsideRoot(canonicalCand, canonicalRoot) && fs.statSync(canonicalCand).isDirectory()) {
        return fs.realpathSync(resolvedCandidate);
      }
    } catch {
      // Unresolvable or non-directory -> reject
    }
  }
  return "";
}

const RESERVED_CONFIRMED_CONV_IDS = new Set([
  "default",
  "all",
  "lifetime",
  "app",
  "__unbound__",
  "unknown",
  "none",
  "null",
  "undefined"
]);

function validateHandoffMode(rawMode, { allowAgent = true } = {}) {
  if (rawMode === undefined) {
    return { ok: true, mode: "full" };
  }
  if (typeof rawMode !== "string") {
    return { ok: false, error: "Field 'mode' must be a string ('full' or 'agent')" };
  }
  if (rawMode === "full") {
    return { ok: true, mode: "full" };
  }
  if (rawMode === "agent") {
    if (!allowAgent) {
      return { ok: false, error: "Handoff mode 'agent' requires POST with application/json" };
    }
    return { ok: true, mode: "agent" };
  }
  return { ok: false, error: "Invalid 'mode' value: expected 'full' or 'agent'" };
}

function validateOptionalBooleanField(data, fieldName) {
  if (data && data[fieldName] !== undefined && typeof data[fieldName] !== "boolean") {
    return { ok: false, error: `Field '${fieldName}' must be a boolean` };
  }
  return { ok: true };
}

function resolveConfirmedConversation(data = {}, defaultConvId = "default") {
  const unboundHostTab = isUnboundSidecarHostRequest(data);
  const safeSessionId = typeof data?.sessionId === "string" ? data.sessionId.trim() : "";
  const explicitConvId = typeof data?.conversationId === "string" ? data.conversationId.trim() : "";
  const safeDefaultConv = typeof defaultConvId === "string" ? defaultConvId.trim() : "";
  const rawScope = typeof data?.scope === "string" && data.scope.trim() ? data.scope.trim() : "";
  const scope =
    rawScope === "all"
      ? "lifetime"
      : rawScope === "session"
        ? "app"
        : rawScope || (safeSessionId === "all" ? "lifetime" : safeSessionId === "app" ? "app" : "conversation");

  // Rich conversation attribution ONLY accepts explicit conversationId > native defaultConvId;
  // NEVER falls back to checkpoint sessionId.
  const attributedConv = unboundHostTab ? "" : explicitConvId || safeDefaultConv || "default";
  const isSpecificConv = Boolean(
    attributedConv &&
      !RESERVED_CONFIRMED_CONV_IDS.has(attributedConv.toLowerCase()) &&
      isSafeConversationId(attributedConv)
  );
  const confirmed = Boolean(
    scope === "conversation" &&
      !unboundHostTab &&
      data?.conversationConfirmed !== false &&
      isSpecificConv
  );
  const convId = unboundHostTab ? "__unbound__" : attributedConv || "default";
  const targetSid =
    scope === "lifetime" || scope === "all"
      ? "all"
      : scope === "app" || scope === "session"
        ? "app"
        : unboundHostTab
          ? "__unbound__"
          : convId;
  const hasExplicitSessionOnly = Boolean(
    scope === "conversation" &&
      !unboundHostTab &&
      !isSpecificConv &&
      safeSessionId &&
      safeSessionId !== "all" &&
      safeSessionId !== "app"
  );
  const hasExplicitReservedOrUnsafeConv = Boolean(
    !unboundHostTab &&
      !isSpecificConv &&
      explicitConvId &&
      explicitConvId.toLowerCase() !== "default"
  );

  return {
    scope,
    convId,
    targetSid,
    unboundHostTab,
    confirmed,
    confirmedConversationId: confirmed ? attributedConv : "",
    hasExplicitSessionOnly,
    hasExplicitReservedOrUnsafeConv
  };
}

function buildStructuredVerificationSummary(slot) {
  if (!slot || typeof slot !== "object") return "";
  const exitNum =
    slot.exitCode !== null &&
    slot.exitCode !== undefined &&
    typeof slot.exitCode !== "boolean" &&
    String(slot.exitCode).trim() !== "" &&
    Number.isFinite(Number(slot.exitCode))
      ? Number(slot.exitCode)
      : null;
  if (slot.outcome === "timeout" || slot.timedOut === true) {
    return "timed out";
  }
  if (slot.ok) {
    return exitNum !== null ? `passed (exit ${exitNum})` : "passed";
  }
  return exitNum !== null ? `failed (exit ${exitNum})` : "failed";
}

function stripResumeFailureExcerpts(resumeRes) {
  if (!resumeRes || typeof resumeRes !== "object") return resumeRes;
  const cp = resumeRes.sessionCheckpoint;
  if (!cp || typeof cp !== "object") return resumeRes;
  const stripFailureEntry = (entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const copy = { ...entry };
    delete copy.failureExcerpt;
    delete copy.firstErrorLine;
    delete copy.excerpt;
    delete copy.stderr;
    delete copy.error;
    copy.summary = buildStructuredVerificationSummary({ ...copy, ok: false });
    return copy;
  };
  const stripSlot = (slot) => {
    if (!slot || typeof slot !== "object") return slot;
    const copy = { ...slot };
    delete copy.failureExcerpt;
    delete copy.firstErrorLine;
    delete copy.excerpt;
    delete copy.stderr;
    delete copy.error;
    if (copy.previousFailure && typeof copy.previousFailure === "object") {
      copy.previousFailure = stripFailureEntry(copy.previousFailure);
    }
    if (Array.isArray(copy.unresolvedFailures)) {
      copy.unresolvedFailures = copy.unresolvedFailures.map(stripFailureEntry);
    }
    copy.summary = buildStructuredVerificationSummary(copy);
    return copy;
  };
  return {
    ...resumeRes,
    sessionCheckpoint: {
      ...cp,
      lastTest: stripSlot(cp.lastTest),
      lastBuild: stripSlot(cp.lastBuild)
    }
  };
}

function getResumePayload(data = {}, defaultConvId = "default") {
  const store = getRuntimeStore();
  const appStartTime = getAppStartTime();
  const {
    scope,
    convId,
    unboundHostTab,
    confirmed,
    confirmedConversationId,
    hasExplicitSessionOnly,
    hasExplicitReservedOrUnsafeConv
  } = resolveConfirmedConversation(data, defaultConvId);
  const explicitRawSid = typeof data?.sessionId === "string" ? data.sessionId.trim() : "";
  let res;
  if (scope === "lifetime" || scope === "all") {
    res = store.getResumeState("all", 10);
  } else if (scope === "app" || scope === "session") {
    res = store.getResumeState("app", 10, { sinceTs: appStartTime });
  } else if (unboundHostTab || hasExplicitSessionOnly || hasExplicitReservedOrUnsafeConv) {
    res = store.getResumeState("__unbound__", 10);
  } else if (confirmed && confirmedConversationId) {
    const trustedSid =
      resolveTrustedCheckpointSessionId(store, confirmedConversationId, explicitRawSid) || convId;
    res = store.getResumeState(trustedSid, 10);
  } else {
    res = store.getResumeState(convId, 10);
  }
  return confirmed ? res : stripResumeFailureExcerpts(res);
}

function getSourceChunksPayload(data = {}) {
  const store = getRuntimeStore();
  if (typeof data.sourceId !== "string" || !data.sourceId.trim()) {
    return { ok: false, sourceId: null, chunks: [] };
  }
  const sourceId = data.sourceId;
  return { ok: true, sourceId, chunks: store.getSourceChunks(sourceId) };
}

const SAFETY_AUDIT_CACHE_TTL_MS = 15_000;
const SAFETY_DESKTOP_NOTIFY_COOLDOWN_MS = 15 * 60 * 1000;
const SAFETY_DESKTOP_NOTIFY_META_KEY = "safety_desktop_notify";
const SAFETY_DESKTOP_NOTIFY_LAST_TS_KEY = "safety_desktop_notify_last_ts";
let cachedSafetyAudit = { ts: 0, report: null };
let lastSafetyDesktopNotifyMs = 0;

export function resetSidecarSafetyAuditCache() {
  cachedSafetyAudit = { ts: 0, report: null };
  lastSafetyDesktopNotifyMs = 0;
  resetSafetyAuditCache();
}

function getSafetyDesktopNotifyInfo(store, options = {}) {
  const snap = getConfigSnapshot(options.env ? { env: options.env } : {});
  if (snap.sources.safetyDesktopNotify === "env") {
    return { enabled: Boolean(snap.values.safetyDesktopNotify), source: "env" };
  }
  try {
    const raw = store && typeof store.getMeta === "function" ? store.getMeta(SAFETY_DESKTOP_NOTIFY_META_KEY, "") : "";
    if (raw === "1" || raw === "true") return { enabled: true, source: "sqlite" };
    if (raw === "0" || raw === "false") return { enabled: false, source: "sqlite" };
  } catch {}
  if (snap.sources.safetyDesktopNotify === "config") {
    return { enabled: Boolean(snap.values.safetyDesktopNotify), source: "config" };
  }
  return { enabled: Boolean(snap.values.safetyDesktopNotify), source: "default" };
}

function setSafetyDesktopNotifyEnabled(store, enabled) {
  try {
    if (store && typeof store.setMeta === "function") {
      store.setMeta(SAFETY_DESKTOP_NOTIFY_META_KEY, enabled ? "1" : "0");
    }
  } catch {}
  return getSafetyDesktopNotifyInfo(store);
}

function maybeEmitSafetyDesktopAlert(report, store, options = {}) {
  if (!report || typeof report !== "object" || options.disableDesktopNotify === true) return false;
  const info = getSafetyDesktopNotifyInfo(store, options);
  if (!info.enabled) return false;

  const status = String(report.status || "");
  const w = report.window || {};
  const recent5m = Number(w.recentHeavyBurst5m || 0);
  const cfg = getEffectiveConfig(options.env ? { env: options.env } : {});
  const burstThreshold = Math.max(2, Number(cfg.safetyHeavyBurstCount || 3));
  const isActiveUrgent =
    status === "429_avalanche" ||
    (status === "heavy_burst_or_sticky" && recent5m >= burstThreshold);
  if (!isActiveUrgent) return false;

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const cooldownMs = Number.isFinite(options.cooldownMs) ? options.cooldownMs : SAFETY_DESKTOP_NOTIFY_COOLDOWN_MS;
  let lastTs = lastSafetyDesktopNotifyMs;
  try {
    const rawTs = store && typeof store.getMeta === "function" ? store.getMeta(SAFETY_DESKTOP_NOTIFY_LAST_TS_KEY, "") : "";
    const parsedTs = Number(rawTs);
    if (Number.isFinite(parsedTs) && parsedTs > lastTs) lastTs = parsedTs;
  } catch {}
  if (lastTs > 0 && nowMs - lastTs < cooldownMs) return false;

  let uiLang = cfg.uiLang === "zh" ? "zh" : "en";
  try {
    const storedLang = store && typeof store.getMeta === "function" ? store.getMeta("ui_lang", "") : "";
    if (storedLang === "zh" || storedLang === "en") uiLang = storedLang;
  } catch {}

  const title = uiLang === "zh" ? "agy-dart 省额提醒：后台安检正在偷烧额度" : "agy-dart Quota Alert: Background Safety Burning";
  const body =
    status === "429_avalanche"
      ? uiLang === "zh"
        ? `后台安检触发 429 限流，正用大模型硬审（近 ${report.windowHours || 5}h 共 ${Number(w.heavyReviewCount || 0)} 次）。请暂停并发并点面板「整理进度，换新对话」止血。`
        : `Safety monitor hit HTTP 429 and escalated ${Number(w.heavyReviewCount || 0)} call(s) to heavy reviews. Pause parallel runs and switch to a fresh chat.`
      : uiLang === "zh"
        ? `近 5 分钟已触发 ${recent5m} 次大模型重审（近 ${report.windowHours || 5}h 共 ${Number(w.heavyReviewCount || 0)} 次）。建议立刻点面板「整理进度，换新对话」截断长记录省额。`
        : `${recent5m} heavy safety review(s) fired in the last 5m (${Number(w.heavyReviewCount || 0)} in ${report.windowHours || 5}h). Open a fresh chat via Handoff to cut burn.`;

  const notifyFn = typeof options.notifyFn === "function" ? options.notifyFn : sendDesktopNotification;
  try {
    notifyFn({ title, body });
    lastSafetyDesktopNotifyMs = nowMs;
    if (store && typeof store.setMeta === "function") {
      store.setMeta(SAFETY_DESKTOP_NOTIFY_LAST_TS_KEY, String(nowMs));
    }
    return true;
  } catch {
    return false;
  }
}

function maybeEmitSafetyRemoteAlert(report, store, options = {}) {
  if (!report || typeof report !== "object" || options.disableRemoteNotify === true) return false;
  const status = String(report.status || "");
  const w = report.window || {};
  const recent5m = Number(w.recentHeavyBurst5m || 0);
  const cfg = getEffectiveConfig(options.env ? { env: options.env } : {});
  const burstThreshold = Math.max(2, Number(cfg.safetyHeavyBurstCount || 3));
  const isActiveUrgent =
    status === "429_avalanche" ||
    (status === "heavy_burst_or_sticky" && recent5m >= burstThreshold);
  if (!isActiveUrgent) return false;

  const remoteCfg = resolveRemoteNotifyConfig(store, options.env ? { env: options.env } : {});
  if (!remoteCfg.enabled || !remoteCfg.configured || !remoteCfg.events.includes("safety_monitor")) {
    return false;
  }
  let uiLang = cfg.uiLang === "zh" ? "zh" : "en";
  try {
    const storedLang = store && typeof store.getMeta === "function" ? store.getMeta("ui_lang", "") : "";
    if (storedLang === "zh" || storedLang === "en") uiLang = storedLang;
  } catch {}

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const monitor = getWatchdogMonitor();
  const alertObj = {
    eventType: "safety_monitor",
    severity: "critical",
    workspaceLabel: "Antigravity",
    convTitle: "Safety Monitor",
    conversationId: "safety_monitor",
    metrics: {
      status,
      heavyReviewCount: Number(w.heavyReviewCount || 0),
      recentHeavyBurst5m: recent5m,
      windowHours: Number(report.windowHours || 5)
    },
    uiLang
  };
  const emitOpts = {
    store,
    cfg,
    ...(options.env ? { env: options.env } : {}),
    nowWallMs: nowMs
  };
  if (typeof monitor.canEmitRemoteAlert === "function" && !monitor.canEmitRemoteAlert(alertObj, emitOpts)) {
    return false;
  }
  void monitor.emitRemoteAlert(alertObj, emitOpts);
  return true;
}

function runHeadlessSafetyRemoteTick(safetyAuditOptions = null) {
  try {
    const cfg = getEffectiveConfig();
    if (cfg.safetyAudit === false) return false;
    const store = getRuntimeStore();
    const remoteCfg = resolveRemoteNotifyConfig(store);
    if (!remoteCfg.enabled || !remoteCfg.configured || !Array.isArray(remoteCfg.events) || !remoteCfg.events.includes("safety_monitor")) {
      return false;
    }
    const payload = getSafetyAuditPayload({ forceRefresh: false }, safetyAuditOptions);
    return Boolean(payload?.remoteNotifiedNow);
  } catch {
    return false;
  }
}

function getSafetyAuditPayload(data = {}, safetyAuditOptions = null) {
  const store = getRuntimeStore();
  if (typeof data?.setDesktopNotify === "boolean") {
    setSafetyDesktopNotifyEnabled(store, data.setDesktopNotify);
  }
  const forceRefresh = data?.forceRefresh === true;
  const includeMarkdown = data?.includeMarkdown === true;
  const now = Number.isFinite(safetyAuditOptions?.nowMs) ? safetyAuditOptions.nowMs : Date.now();
  let report = cachedSafetyAudit.report;
  const isCustomOpts = Boolean(safetyAuditOptions && Object.keys(safetyAuditOptions).length > 0);
  let ranFreshScan = false;
  if (forceRefresh || isCustomOpts || !report || now - cachedSafetyAudit.ts >= SAFETY_AUDIT_CACHE_TTL_MS) {
    report = auditSafetyMonitor({
      ...(safetyAuditOptions || {})
    });
    ranFreshScan = true;
    if (!isCustomOpts) {
      cachedSafetyAudit = { ts: now, report };
    }
  }
  const desktopNotify = getSafetyDesktopNotifyInfo(store, safetyAuditOptions || {});
  let desktopNotifiedNow = false;
  let remoteNotifiedNow = false;
  if (ranFreshScan) {
    desktopNotifiedNow = maybeEmitSafetyDesktopAlert(report, store, {
      ...(safetyAuditOptions || {}),
      nowMs: now
    });
    remoteNotifiedNow = maybeEmitSafetyRemoteAlert(report, store, {
      ...(safetyAuditOptions || {}),
      nowMs: now
    });
  }
  return {
    ok: true,
    ...report,
    desktopNotify: {
      ...desktopNotify,
      notifiedNow: desktopNotifiedNow
    },
    remoteNotifiedNow,
    ...(includeMarkdown ? { markdown: formatSafetyAuditMarkdown(report) } : {})
  };
}

function getHandoffPayload(data = {}, defaultConvId = "default", safetyAuditOptions = null, options = {}) {
  const store = getRuntimeStore();
  const appStartTime = getAppStartTime();
  const mode = data?.mode === "agent" ? "agent" : "full";
  const {
    scope,
    convId,
    targetSid,
    unboundHostTab,
    confirmed,
    confirmedConversationId,
    hasExplicitSessionOnly,
    hasExplicitReservedOrUnsafeConv
  } = resolveConfirmedConversation(data, defaultConvId);
  const sinceTs = scope === "app" || scope === "session" ? appStartTime : null;

  const explicitRawSid = typeof data?.sessionId === "string" ? data.sessionId.trim() : "";
  const isIsolatedUnconfirmed =
    scope === "conversation" &&
    !confirmed &&
    (unboundHostTab ||
      data?.conversationConfirmed === false ||
      hasExplicitSessionOnly ||
      hasExplicitReservedOrUnsafeConv);

  let effectiveCheckpointSid = targetSid;
  if (confirmed && confirmedConversationId) {
    effectiveCheckpointSid =
      resolveTrustedCheckpointSessionId(store, confirmedConversationId, explicitRawSid) ||
      confirmedConversationId;
  } else if (isIsolatedUnconfirmed) {
    effectiveCheckpointSid = "__unbound__";
  }

  const rawCwd = typeof data.cwd === "string" ? data.cwd.trim() : "";
  const skipWorkspaceInference = isIsolatedUnconfirmed || (scope === "conversation" && !confirmed && mode === "agent");
  const knownWorktrees =
    skipWorkspaceInference || !rawCwd
      ? []
      : confirmed && confirmedConversationId && confirmedConversationId !== effectiveCheckpointSid
        ? Array.from(
            new Set([
              ...collectKnownWorktrees(store, effectiveCheckpointSid, sinceTs),
              ...collectKnownWorktrees(store, confirmedConversationId, sinceTs)
            ])
          )
        : collectKnownWorktrees(store, effectiveCheckpointSid, sinceTs);
  const cwd = skipWorkspaceInference
    ? ""
    : rawCwd
      ? resolveAllowedHandoffCwd(rawCwd, knownWorktrees)
      : inferWorkspaceFromStore(store, effectiveCheckpointSid, sinceTs) ||
        (confirmed && confirmedConversationId && confirmedConversationId !== effectiveCheckpointSid
          ? inferWorkspaceFromStore(store, confirmedConversationId, sinceTs)
          : "");
  const rawMaxBytes = parseOptionalPositiveNumber(data.maxBytes);
  const maxBytes = rawMaxBytes !== undefined
    ? Math.min(16384, Math.max(256, Math.floor(rawMaxBytes)))
    : 5800;

  // Skip KV-cache diag recompute in `agent` mode (drawer does not render KV-cache section);
  // in `full` mode align cache-diag attribution strictly with the resolved conversation/checkpoint.
  let cacheDiag = null;
  if (mode !== "agent") {
    try {
      const cacheDiagInput = {
        ...data,
        scope,
        conversationId: confirmed
          ? confirmedConversationId
          : isIsolatedUnconfirmed
            ? "__unbound__"
            : scope === "conversation" && convId !== "default"
              ? convId
              : "",
        sessionId: effectiveCheckpointSid
      };
      const diag = getCacheDiagPayload(cacheDiagInput, confirmed ? confirmedConversationId : "default");
      if (diag && diag.ok && diag.transcriptFound) {
        cacheDiag = diag;
      }
    } catch {}
  }

  const rawStallConvId = typeof data?.stallConversationId === "string" ? data.stallConversationId.trim() : "";
  const hasExplicitStallConvId = Boolean(rawStallConvId);
  const validStallConvId =
    hasExplicitStallConvId &&
    !RESERVED_CONFIRMED_CONV_IDS.has(rawStallConvId.toLowerCase()) &&
    isSafeConversationId(rawStallConvId)
      ? rawStallConvId
      : "";

  const monitor = getWatchdogMonitor();
  let stallContext = null;
  if (data.includeStall !== false) {
    try {
      if (confirmed && confirmedConversationId) {
        monitor.tick();
        stallContext = monitor.getStallContextForConversation(confirmedConversationId, { includeUserInput: true });
      } else if (scope !== "conversation") {
        monitor.tick();
        if (hasExplicitStallConvId) {
          const targetedStall = validStallConvId
            ? monitor.getStallContextForConversation(validStallConvId, { includeUserInput: false })
            : null;
          stallContext = targetedStall ? { ...targetedStall, lastUserInput: "" } : null;
        } else {
          const topStall = monitor.getTopAlertingStallContext();
          stallContext = topStall ? { ...topStall, lastUserInput: "" } : null;
        }
      }
    } catch {}
  }

  let safetyContext = null;
  if (data.includeSafety !== false) {
    try {
      let latestSafety = cachedSafetyAudit.report;
      if (!latestSafety && data.includeSafety === true) {
        latestSafety = getSafetyAuditPayload({}, safetyAuditOptions);
      }
      if (
        latestSafety &&
        (latestSafety.severity === "warn" ||
          latestSafety.severity === "critical" ||
          latestSafety.status === "429_avalanche" ||
          latestSafety.status === "heavy_burst_or_sticky" ||
          latestSafety.status === "approaching_quota")
      ) {
        safetyContext = latestSafety;
      }
    } catch {}
  }

  const brief = buildHandoffBrief({
    store,
    mode,
    conversationId: confirmedConversationId,
    conversationConfirmed: confirmed,
    scope,
    sessionId: effectiveCheckpointSid,
    cwd,
    cacheDiag,
    maxBytes,
    sinceTs,
    stallContext,
    safetyContext,
    brainRoots: Array.isArray(monitor?.brainRoots) ? monitor.brainRoots : []
  });

  const allowDistill = options?.allowDistill !== false;
  if (
    allowDistill &&
    confirmed &&
    confirmedConversationId &&
    cwd &&
    !monitor._isConversationSubagent(store, confirmedConversationId)
  ) {
    try {
      const memCfg = getEffectiveConfig();
      if (memCfg.memoryBank === true && memCfg.memoryAutoDistill !== false) {
        distillSessionToMemory({
          store,
          workspaceDir: cwd,
          sessionId: effectiveCheckpointSid,
          conversationId: confirmedConversationId,
          trigger: "handoff",
          stallContext,
          brainRoots: Array.isArray(monitor?.brainRoots) ? monitor.brainRoots : [],
          cfg: memCfg,
          hookMode: true
        });
      }
    } catch {}
  }

  const responseConvId = unboundHostTab
    ? typeof data?.conversationId === "string" && data.conversationId.trim() === "__unbound__"
      ? "__unbound__"
      : ""
    : hasExplicitSessionOnly || hasExplicitReservedOrUnsafeConv
      ? ""
      : convId;

  const payload = {
    ok: true,
    scope,
    conversationId: responseConvId,
    sessionId: effectiveCheckpointSid,
    hasStallContext: Boolean(stallContext),
    hasSafetyContext: Boolean(safetyContext),
    markdown: brief.markdown,
    summary: brief.summary,
    bytes: brief.bytes,
    truncated: brief.truncated,
    compactCommand: brief.compactCommand
  };

  if (mode === "agent") {
    payload.mode = "agent";
    payload.confirmedConversation = brief.confirmedConversation;
    payload.secretRedactionEnabled = brief.secretRedactionEnabled !== false;
    payload.anchors = brief.anchors;
    payload.sampledAt = brief.sampledAt || "";
    payload.resumeCommand = brief.resumeCommand;
    payload.incidentKey = stallContext?.incidentKey || "";
    if (hasExplicitStallConvId && scope !== "conversation" && stallContext?.conversationId) {
      payload.stallConversationId = stallContext.conversationId;
    }
    if (data?.includeHandoffPrompt === true && options?.allowHandoffPrompt !== false) {
      if (payload.confirmedConversation === true && payload.anchors?.confirmed === true) {
        const greetingPref =
          store && typeof store.getHandoffGreetingPref === "function"
            ? store.getHandoffGreetingPref()
            : { mode: "baby", custom: "" };
        payload.handoffPrompt = {
          zh: formatSemanticHandoffPrompt(payload, "zh", greetingPref),
          en: formatSemanticHandoffPrompt(payload, "en", greetingPref)
        };
      } else {
        payload.handoffPrompt = { zh: "", en: "" };
      }
    }
  }

  return payload;
}

// A checkpoint sessionId does not identify a window. These callers can see a
// natively bound window, if any, and the global counts, without receiving the
// other windows' routing details. Normal dashboard polls request an overview
// using conversationId (or an explicit app/lifetime scope).
function scopeCheckpointWatchdogStatus(status, data, windowId) {
  if (status.scope !== "conversation" || typeof data?.sessionId !== "string" || !data.sessionId.trim() ||
      (typeof data.conversationId === "string" && data.conversationId.trim())) return status;
  const isBoundWindow = (entry) => Boolean(entry && windowId && entry.conversationId === windowId);
  return {
    ...status,
    current: isBoundWindow(status.current) ? status.current : null,
    sessions: status.sessions.filter(isBoundWindow),
    alertingSessions: status.alertingSessions.filter(isBoundWindow),
    pendingJump: isBoundWindow(status.pendingJump) ? status.pendingJump : null,
    ...(Object.hasOwn(status, "lastHostFocused") && !isBoundWindow(status.lastHostFocused)
      ? { lastHostFocused: null }
      : {})
  };
}

function getWatchdogPayload(data = {}, defaultConvId = "default", { force = false, leasesSnapshot = null } = {}) {
  const { scope, convId, unboundHostTab, confirmed, hasExplicitSessionOnly, hasExplicitReservedOrUnsafeConv } =
    resolveConfirmedConversation(data, defaultConvId);
  const store = getRuntimeStore();
  const monitor = getWatchdogMonitor();
  const targetConv =
    unboundHostTab || hasExplicitSessionOnly
      ? "__unbound__"
      : hasExplicitReservedOrUnsafeConv
        ? (scope === "conversation" ? "__unbound__" : "")
        : convId && convId !== "default"
          ? convId
          : "";
  maybeRecordSidecarHostFocus(data, targetConv);
  syncAnnotationViewHostFocus();
  const status = monitor.getStatus({
    conversationId: targetConv,
    scope,
    refresh: true,
    force: Boolean(force || data?.force === true),
    includeRichRescue: confirmed,
    ...(Array.isArray(leasesSnapshot) ? { leasesSnapshot } : {})
  });
  const handoffGreeting =
    store && typeof store.getHandoffGreetingPref === "function"
      ? store.getHandoffGreetingPref()
      : { mode: "baby", custom: "", source: "default" };
  const uiAppearance =
    store && typeof store.getUiAppearancePref === "function"
      ? store.getUiAppearancePref()
      : { themeMode: "auto", palette: "macaron", source: "default" };
  return scopeCheckpointWatchdogStatus({
    ...status,
    handoffGreeting,
    uiAppearance,
    lastHostFocused: getLastSidecarHostFocus(),
    scope,
    conversationId: unboundHostTab
      ? (typeof data?.conversationId === "string" && data.conversationId.trim() === "__unbound__" ? "__unbound__" : "")
      : hasExplicitSessionOnly || hasExplicitReservedOrUnsafeConv
        ? ""
        : convId
  }, data, targetConv);
}

function handleWatchdogActionMutation(data = {}, defaultConvId = "default") {
  if (data.fromSidecarHost !== undefined && typeof data.fromSidecarHost !== "boolean") {
    return { ok: false, status: 400, error: "Field 'fromSidecarHost' must be a boolean" };
  }
  if (data.conversationConfirmed !== undefined && typeof data.conversationConfirmed !== "boolean") {
    return { ok: false, status: 400, error: "Field 'conversationConfirmed' must be a boolean" };
  }
  const store = getRuntimeStore();
  const monitor = getWatchdogMonitor();
  const { scope, convId, unboundHostTab, confirmed, hasExplicitSessionOnly, hasExplicitReservedOrUnsafeConv } =
    resolveConfirmedConversation(data, defaultConvId);
  const targetConv =
    !unboundHostTab && !hasExplicitSessionOnly && !hasExplicitReservedOrUnsafeConv && convId && convId !== "default"
      ? convId
      : "";
  const statusTargetConv =
    unboundHostTab || hasExplicitSessionOnly
      ? "__unbound__"
      : hasExplicitReservedOrUnsafeConv
        ? (scope === "conversation" ? "__unbound__" : "")
        : targetConv;
  const readHandoffGreeting = () =>
    store && typeof store.getHandoffGreetingPref === "function"
      ? store.getHandoffGreetingPref()
      : { mode: "baby", custom: "", source: "default" };
  const readUiAppearance = () =>
    store && typeof store.getUiAppearancePref === "function"
      ? store.getUiAppearancePref()
      : { themeMode: "auto", palette: "macaron", source: "default" };
  const getScopedStatus = (opts) =>
    scopeCheckpointWatchdogStatus(
      { ...monitor.getStatus(opts), handoffGreeting: readHandoffGreeting(), uiAppearance: readUiAppearance(), scope },
      data,
      opts.conversationId
    );
  const action = typeof data.action === "string" && data.action.trim() ? data.action.trim() : "";

  if (action === "ack" || action === "snooze") {
    const res = monitor.acknowledge(targetConv, data.snoozeSec);
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    return { ...res, status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed }) };
  }
  if (action === "clear" || action === "markIdle") {
    const res = monitor.markIdle(targetConv, "user_marked_idle");
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    return { ...res, status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed }) };
  }
  if (action === "setEnabled") {
    const cur = store.isWatchdogEnabled();
    const next =
      data.enabled !== undefined ? (data.enabled === true || data.enabled === "true" || data.enabled === "1") : !cur;
    store.setWatchdogEnabled(next);
    const effective = store.isWatchdogEnabled();
    if (!effective) {
      monitor.clearActiveLeasesOnDisable();
    }
    return {
      ok: true,
      enabled: effective,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  if (action === "setDesktopNotify") {
    const cur = store.isWatchdogDesktopNotifyEnabled();
    const next =
      data.enabled !== undefined ? (data.enabled === true || data.enabled === "true" || data.enabled === "1") : !cur;
    store.setWatchdogDesktopNotifyEnabled(next);
    const effective = store.isWatchdogDesktopNotifyEnabled();
    return {
      ok: true,
      desktopNotifyEnabled: effective,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  if (action === "setTtlDesktopNotify") {
    const cur = store.isTtlDesktopNotifyEnabled();
    const next =
      data.enabled !== undefined ? (data.enabled === true || data.enabled === "true" || data.enabled === "1") : !cur;
    store.setTtlDesktopNotifyEnabled(next);
    const effective = store.isTtlDesktopNotifyEnabled();
    return {
      ok: true,
      ttlDesktopNotifyEnabled: effective,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  const parseStrictIntervalSec = (rawVal, { allowNull = false } = {}) => {
    if (allowNull && rawVal === null) return { ok: true, value: null };
    if (
      rawVal === undefined ||
      rawVal === null ||
      typeof rawVal === "boolean" ||
      typeof rawVal === "object" ||
      (typeof rawVal === "string" && rawVal.trim() === "")
    ) {
      return { ok: false };
    }
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return { ok: false };
    if (parsed === 0) return { ok: true, value: 0 };
    if (parsed >= 60 && parsed <= 3600) return { ok: true, value: parsed };
    return { ok: false };
  };
  if (action === "setGlobalTtlKeepalive") {
    const rawMax = data.maxCount;
    const invalidType =
      rawMax === undefined ||
      rawMax === null ||
      typeof rawMax === "boolean" ||
      typeof rawMax === "object" ||
      (typeof rawMax === "string" && rawMax.trim() === "");
    const parsedMax = invalidType ? NaN : Number(rawMax);
    if (!Number.isFinite(parsedMax) || !Number.isInteger(parsedMax) || parsedMax < 0 || parsedMax > 20) {
      return { ok: false, status: 400, error: "Invalid 'maxCount' value: expected integer between 0 and 20" };
    }
    if (data.intervalSec !== undefined) {
      const iv = parseStrictIntervalSec(data.intervalSec);
      if (!iv.ok) {
        return {
          ok: false,
          status: 400,
          error: "Invalid 'intervalSec' value: expected 0 (auto) or integer between 60 and 3600"
        };
      }
      store.setGlobalTtlKeepaliveIntervalSec(iv.value);
    }
    store.setGlobalTtlKeepaliveMaxCount(parsedMax);
    notifyIslandSubscribers("setGlobalTtlKeepalive");
    const effectiveGlobal = store.getGlobalTtlKeepaliveMaxCount();
    const fallbackMax = store.getFallbackNonZeroKeepaliveMaxCount();
    const effectiveInterval = store.getGlobalTtlKeepaliveIntervalSec();
    return {
      ok: true,
      globalTtlKeepaliveMaxCount: effectiveGlobal,
      fallbackTtlKeepaliveMaxCount: fallbackMax,
      globalTtlKeepaliveIntervalSec: effectiveInterval,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  if (action === "setGlobalTtlKeepaliveInterval") {
    const iv = parseStrictIntervalSec(data.intervalSec);
    if (!iv.ok) {
      return {
        ok: false,
        status: 400,
        error: "Invalid 'intervalSec' value: expected 0 (auto) or integer between 60 and 3600"
      };
    }
    store.setGlobalTtlKeepaliveIntervalSec(iv.value);
    const effectiveInterval = store.getGlobalTtlKeepaliveIntervalSec();
    return {
      ok: true,
      globalTtlKeepaliveIntervalSec: effectiveInterval,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  if (action === "setTtlKeepaliveMinContextPct") {
    const rawPct = data.minContextPct !== undefined ? data.minContextPct : data.pct;
    const invalidType =
      rawPct === undefined ||
      rawPct === null ||
      typeof rawPct === "boolean" ||
      typeof rawPct === "object" ||
      (typeof rawPct === "string" && rawPct.trim() === "");
    const parsedPct = invalidType ? NaN : Number(rawPct);
    if (!Number.isFinite(parsedPct) || !Number.isInteger(parsedPct) || parsedPct < 0 || parsedPct > 100) {
      return {
        ok: false,
        status: 400,
        error: "Invalid 'minContextPct' value: expected integer between 0 and 100"
      };
    }
    store.setGlobalTtlKeepaliveMinContextPct(parsedPct);
    const effectivePct = store.getGlobalTtlKeepaliveMinContextPct();
    return {
      ok: true,
      globalTtlKeepaliveMinContextPct: effectivePct,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed })
    };
  }
  if (
    action === "setTtlKeepalive" ||
    action === "resetTtlKeepalive" ||
    action === "resetTtlKeepaliveOverride"
  ) {
    const rawExplicitConv = typeof data.conversationId === "string" ? data.conversationId.trim() : "";
    const hasExplicitEmptyConv = typeof data.conversationId === "string" && rawExplicitConv === "";
    const isReservedConv =
      rawExplicitConv === "" ||
      rawExplicitConv === "default" ||
      rawExplicitConv === "all" ||
      rawExplicitConv === "lifetime" ||
      rawExplicitConv === "app";
    if (!isReservedConv && rawExplicitConv !== "__unbound__" && !isSafeConversationId(rawExplicitConv)) {
      return { ok: false, status: 400, error: "Invalid 'conversationId' value" };
    }
    const kaConv =
      unboundHostTab
        ? "__unbound__"
        : !hasExplicitEmptyConv && targetConv && isSafeConversationId(targetConv)
          ? targetConv
          : monitor.getStatus({ scope, refresh: false, includeRichRescue: false })?.ttlKeepalive?.conversationId || "__unbound__";
    const kaRichAllowed = Boolean(confirmed && kaConv === targetConv && kaConv !== "__unbound__");

    if (kaConv !== "__unbound__" && monitor._isConversationSubagent(store, kaConv)) {
      try {
        store.deleteMeta(`cache:ttl_keepalive_state:${kaConv}`);
      } catch {}
      return {
        ok: true,
        conversationId: kaConv,
        isSubagent: true,
        ttlKeepaliveEnabled: false,
        ttlKeepaliveMaxCount: store.getTtlKeepaliveMaxCount(null),
        status: getScopedStatus({ conversationId: kaConv, scope, refresh: true, force: true, includeRichRescue: kaRichAllowed })
      };
    }

    if (action === "resetTtlKeepaliveOverride" || (action === "setTtlKeepalive" && data.followGlobal === true)) {
      store.clearTtlKeepaliveOverride(kaConv);
      notifyIslandSubscribers("resetTtlKeepaliveOverride");
      return {
        ok: true,
        conversationId: kaConv,
        isCustomOverride: false,
        ttlKeepaliveEnabled: store.isTtlKeepaliveEnabled(kaConv),
        ttlKeepaliveMaxCount: store.getTtlKeepaliveMaxCount(kaConv),
        ttlKeepaliveIntervalSec: store.getTtlKeepaliveIntervalSec(kaConv),
        status: getScopedStatus({ conversationId: kaConv, scope, refresh: true, force: true, includeRichRescue: kaRichAllowed })
      };
    }

    if (action === "setTtlKeepalive") {
      const wasEnabledBefore = store.isTtlKeepaliveEnabled(kaConv);
      let validatedInterval = null;
      if (data.intervalSec !== undefined) {
        const iv = parseStrictIntervalSec(data.intervalSec, { allowNull: true });
        if (!iv.ok) {
          return {
            ok: false,
            status: 400,
            error: "Invalid 'intervalSec' value: expected 0 (auto), integer between 60 and 3600, or null"
          };
        }
        validatedInterval = iv;
      }
      if (data.maxCount !== undefined) {
        const rawMax = data.maxCount;
        const invalidType =
          rawMax === null ||
          typeof rawMax === "boolean" ||
          typeof rawMax === "object" ||
          (typeof rawMax === "string" && rawMax.trim() === "");
        const parsedMax = invalidType ? NaN : Number(rawMax);
        if (!Number.isFinite(parsedMax) || !Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 20) {
          return { ok: false, status: 400, error: "Invalid 'maxCount' value: expected integer between 1 and 20" };
        }
        store.setTtlKeepaliveMaxCount(parsedMax, kaConv);
        if (data.enabled === undefined && !wasEnabledBefore) {
          store.setTtlKeepaliveEnabled(true, kaConv);
        }
      }
      if (validatedInterval !== null) {
        store.setTtlKeepaliveIntervalSec(validatedInterval.value, kaConv);
        if (
          data.enabled === undefined &&
          !wasEnabledBefore &&
          typeof validatedInterval.value === "number" &&
          validatedInterval.value >= 60
        ) {
          store.setTtlKeepaliveEnabled(true, kaConv);
        }
      }
      if (data.enabled !== undefined) {
        const next = data.enabled === true || data.enabled === "true" || data.enabled === "1";
        store.setTtlKeepaliveEnabled(next, kaConv);
      } else if (data.maxCount === undefined && validatedInterval === null) {
        const cur = store.isTtlKeepaliveEnabled(kaConv);
        store.setTtlKeepaliveEnabled(!cur, kaConv);
      }
      if (data.resetCount === true && kaConv) {
        store.resetTtlKeepaliveState(kaConv);
      }
      notifyIslandSubscribers("setTtlKeepalive");
      return {
        ok: true,
        conversationId: kaConv,
        isCustomOverride: store.hasCustomTtlKeepaliveOverride(kaConv),
        ttlKeepaliveEnabled: store.isTtlKeepaliveEnabled(kaConv),
        ttlKeepaliveMaxCount: store.getTtlKeepaliveMaxCount(kaConv),
        ttlKeepaliveIntervalSec: store.getTtlKeepaliveIntervalSec(kaConv),
        status: getScopedStatus({ conversationId: kaConv, scope, refresh: true, force: true, includeRichRescue: kaRichAllowed })
      };
    }

    store.resetTtlKeepaliveState(kaConv);
    notifyIslandSubscribers("resetTtlKeepalive");
    return {
      ok: true,
      conversationId: kaConv,
      status: getScopedStatus({ conversationId: kaConv, scope, refresh: true, force: true, includeRichRescue: kaRichAllowed })
    };
  }
  if (action === "manualTtlKeepalive") {
    const rawExplicitConv = typeof data.conversationId === "string" ? data.conversationId.trim() : "";
    const lowerConv = rawExplicitConv.toLowerCase();
    const isReservedOrUnbound =
      !rawExplicitConv ||
      lowerConv === "default" ||
      lowerConv === "all" ||
      lowerConv === "lifetime" ||
      lowerConv === "app" ||
      lowerConv === "__unbound__" ||
      lowerConv === "unknown" ||
      lowerConv === "none" ||
      lowerConv === "null" ||
      lowerConv === "undefined";
    if (
      unboundHostTab ||
      scope !== "conversation" ||
      data.conversationConfirmed === false ||
      isReservedOrUnbound ||
      /^-/.test(rawExplicitConv) ||
      !isSafeConversationId(rawExplicitConv)
    ) {
      return {
        ok: false,
        status: 400,
        error: "Invalid, unbound, or unconfirmed 'conversationId' for manualTtlKeepalive"
      };
    }
    const uiLang = typeof store.getUiLang === "function" ? store.getUiLang() : "en";
    const res = monitor.triggerManualKeepalive(rawExplicitConv, { uiLang });
    if (res.ok === false) {
      return {
        ok: false,
        status: res.status || 500,
        error: res.error || "Failed to trigger manual keepalive"
      };
    }
    const manualRichAllowed = Boolean(confirmed && rawExplicitConv === targetConv);
    notifyIslandSubscribers("manualTtlKeepalive");
    return {
      ...res,
      status: getScopedStatus({
        conversationId: rawExplicitConv,
        scope,
        refresh: false,
        includeRichRescue: manualRichAllowed
      })
    };
  }
  if (action === "setUiLang") {
    const requested = typeof data.lang === "string" ? data.lang.trim().toLowerCase() : "";
    if (requested !== "zh" && requested !== "en") {
      return { ok: false, status: 400, error: "Invalid 'lang' value: expected 'zh' or 'en'" };
    }
    store.setUiLang(requested);
    const info = store.getUiLangInfo();
    if (_popoutLivePrefs.lang !== info.lang) {
      _popoutLivePrefs = {
        ..._popoutLivePrefs,
        lang: info.lang,
        prefsSeq: _popoutLivePrefs.prefsSeq + 1
      };
      if (isLiveIslandChild()) {
        saveIslandRestoreState({ lang: info.lang }, { store });
      }
      notifyIslandSubscribers("setUiLang");
    }
    return {
      ok: true,
      uiLang: info.lang,
      uiLangSource: info.source,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed })
    };
  }
  if (action === "setHandoffGreeting") {
    const requestedMode = typeof data.mode === "string" ? data.mode.trim().toLowerCase() : "";
    if (!HANDOFF_GREETING_MODES.includes(requestedMode)) {
      return {
        ok: false,
        status: 400,
        error: `Invalid 'mode' value: expected one of ${HANDOFF_GREETING_MODES.join(", ")}`
      };
    }
    const hasCustom = Object.prototype.hasOwnProperty.call(data, "custom") && data.custom !== undefined;
    if (hasCustom && (typeof data.custom !== "string" || data.custom.length > 120)) {
      return {
        ok: false,
        status: 400,
        error: "Invalid 'custom' value: expected string of at most 120 characters"
      };
    }
    const pref = store.setHandoffGreetingPref({
      mode: requestedMode,
      ...(hasCustom ? { custom: data.custom } : {})
    });
    return {
      ok: true,
      handoffGreeting: pref,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed })
    };
  }
  if (action === "setUiAppearance") {
    const hasThemeMode = Object.prototype.hasOwnProperty.call(data, "themeMode") && data.themeMode !== undefined;
    const hasPalette = Object.prototype.hasOwnProperty.call(data, "palette") && data.palette !== undefined;
    if (!hasThemeMode && !hasPalette) {
      return { ok: false, status: 400, error: "Expected at least one of 'themeMode' or 'palette'" };
    }
    let requestedThemeMode;
    if (hasThemeMode) {
      const rawMode = typeof data.themeMode === "string" ? data.themeMode.trim().toLowerCase() : "";
      if (!UI_THEME_MODES.includes(rawMode)) {
        return {
          ok: false,
          status: 400,
          error: `Invalid 'themeMode' value: expected one of ${UI_THEME_MODES.join(", ")}`
        };
      }
      requestedThemeMode = rawMode;
    }
    let requestedPalette;
    if (hasPalette) {
      const rawPalette = typeof data.palette === "string" ? data.palette.trim().toLowerCase() : "";
      if (!UI_PALETTES.includes(rawPalette)) {
        return {
          ok: false,
          status: 400,
          error: `Invalid 'palette' value: expected one of ${UI_PALETTES.join(", ")}`
        };
      }
      requestedPalette = rawPalette;
    }
    const hasEffective =
      Object.prototype.hasOwnProperty.call(data, "effectiveTheme") && data.effectiveTheme !== undefined;
    let effectiveTheme = "";
    if (hasEffective) {
      const rawEff = typeof data.effectiveTheme === "string" ? data.effectiveTheme.trim().toLowerCase() : "";
      if (!POPOUT_ALLOWED_THEMES.has(rawEff)) {
        return { ok: false, status: 400, error: "Invalid 'effectiveTheme' value: expected 'light' or 'mocha'" };
      }
      effectiveTheme = rawEff;
    }
    const prevLiveTheme = resolvePopoutLiveTheme({ store });
    const prevLivePalette = resolvePopoutLivePalette({ store });
    const pref = store.setUiAppearancePref({
      ...(requestedThemeMode !== undefined ? { themeMode: requestedThemeMode } : {}),
      ...(requestedPalette !== undefined ? { palette: requestedPalette } : {})
    });
    const nextLiveTheme =
      pref.themeMode === "light" || pref.themeMode === "mocha"
        ? pref.themeMode
        : effectiveTheme || prevLiveTheme;
    const nextLivePalette = pref.palette;
    _lastUiAppearanceSync = {
      ts: Date.now(),
      themeMode: pref.themeMode,
      palette: nextLivePalette,
      effectiveTheme: nextLiveTheme
    };
    const liveChanged =
      _popoutLivePrefs.theme !== nextLiveTheme ||
      _popoutLivePrefs.palette !== nextLivePalette ||
      prevLiveTheme !== nextLiveTheme ||
      prevLivePalette !== nextLivePalette;
    if (liveChanged) {
      _popoutLivePrefs = {
        ..._popoutLivePrefs,
        theme: nextLiveTheme,
        palette: nextLivePalette,
        prefsSeq: _popoutLivePrefs.prefsSeq + 1
      };
      if (isLiveIslandChild()) {
        saveIslandRestoreState({ theme: nextLiveTheme, palette: nextLivePalette }, { store });
      } else {
        let preservedAlwaysOnTop = true;
        let preservedLang = "";
        try {
          const existingRaw = store.getMeta?.(ISLAND_LAUNCH_PREFS_META_KEY, "");
          if (typeof existingRaw === "string" && existingRaw.trim()) {
            const existing = JSON.parse(existingRaw);
            if (existing && typeof existing === "object") {
              if (typeof existing.alwaysOnTop === "boolean") preservedAlwaysOnTop = existing.alwaysOnTop;
              if (typeof existing.lang === "string" && POPOUT_ALLOWED_LANGS.has(existing.lang)) {
                preservedLang = existing.lang;
              }
            }
          }
        } catch {}
        saveIslandLaunchPrefs(
          {
            theme: nextLiveTheme,
            palette: nextLivePalette,
            ...(preservedLang ? { lang: preservedLang } : {}),
            alwaysOnTop: preservedAlwaysOnTop
          },
          { store }
        );
      }
      notifyIslandSubscribers("setUiAppearance");
    }
    return {
      ok: true,
      uiAppearance: pref,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed })
    };
  }
  if (action === "focusConversation") {
    if (data.skipOsFocus !== undefined && typeof data.skipOsFocus !== "boolean") {
      return { ok: false, status: 400, error: "Field 'skipOsFocus' must be a boolean" };
    }
    const hasExplicitConv = data.conversationId !== undefined && data.conversationId !== null;
    const explicitConv = typeof data.conversationId === "string" ? data.conversationId.trim() : "";
    const res = monitor.focusConversation(hasExplicitConv ? explicitConv : targetConv, {
      source: "sidecar_ui",
      skipOsFocus: data.skipOsFocus === true
    });
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    if (res.conversationId) {
      recordSidecarHostFocus(res.conversationId);
    }
    const focusRichAllowed = Boolean(
      scope === "conversation" &&
        !unboundHostTab &&
        data.conversationConfirmed !== false &&
        res.conversationId &&
        !RESERVED_CONFIRMED_CONV_IDS.has(res.conversationId.toLowerCase()) &&
        isSafeConversationId(res.conversationId)
    );
    return {
      ...res,
      status: getScopedStatus({ conversationId: res.conversationId, scope, refresh: false, includeRichRescue: focusRichAllowed })
    };
  }
  if (action === "ackJump") {
    const res = monitor.acknowledgePendingJump(data.jumpId);
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    return {
      ...res,
      status: getScopedStatus({ conversationId: statusTargetConv, scope, refresh: false, includeRichRescue: confirmed })
    };
  }
  if (action === "tick") {
    return getScopedStatus({ conversationId: statusTargetConv, scope, refresh: true, force: true, includeRichRescue: confirmed });
  }
  return {
    ok: false,
    status: 400,
    error:
      "Invalid watchdog action: expected 'ack', 'snooze', 'clear', 'markIdle', 'setEnabled', 'setDesktopNotify', 'setTtlDesktopNotify', 'setTtlKeepalive', 'manualTtlKeepalive', 'setGlobalTtlKeepalive', 'setTtlKeepaliveMinContextPct', 'resetTtlKeepalive', 'resetTtlKeepaliveOverride', 'setUiLang', 'setHandoffGreeting', 'setUiAppearance', 'focusConversation', 'ackJump', or 'tick'"
  };
}

export { isSameFilePath };

const isDirectRun = Boolean(process.argv[1] && isSameFilePath(process.argv[1], __selfPath));

function parseStrictCutoffBytes(raw) {
  if (raw === "none" || raw === 0 || raw === "0") return 0;
  if (typeof raw === "number") {
    if (Number.isInteger(raw) && raw >= 0 && raw <= 64 * 1024 * 1024) return raw;
    return null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d{1,9}$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n) && n >= 0 && n <= 64 * 1024 * 1024) return n;
    }
    return null;
  }
  return null;
}

export function handleCutoffMutation(data, defaultConvId = "default") {
  const store = getRuntimeStore();
  const { scope, targetSid, convId } = resolveTargetSession(data, defaultConvId);
  const cutoffBytes = parseStrictCutoffBytes(data?.cutoff);
  if (cutoffBytes === null) {
    return { ok: false, status: 400, error: "Invalid 'cutoff' value: must be a non-negative integer or 'none'" };
  }
  const saved = store.setCutoff(cutoffBytes, targetSid);
  const isGlobalTarget = !targetSid || targetSid === "all" || targetSid === "lifetime";
  const readCutoffInfo = (sid) =>
    typeof store.getCutoffInfo === "function"
      ? store.getCutoffInfo(sid)
      : { cutoffBytes: store.getCutoff(sid), source: "sqlite:user", savedCutoffBytes: null, overriddenBy: null };
  const effectiveInfo = readCutoffInfo(isGlobalTarget ? null : targetSid);
  const globalInfo = readCutoffInfo(null);
  const appInfo = readCutoffInfo("app");
  const convInfo = readCutoffInfo(convId);
  const overriddenBy =
    effectiveInfo.overriddenBy ||
    (isGlobalTarget && (effectiveInfo.source === "env" || effectiveInfo.source === "config")
      ? effectiveInfo.source
      : null);
  return {
    ok: true,
    cutoffBytes: saved,
    savedCutoffBytes: saved,
    effectiveCutoffBytes: effectiveInfo.cutoffBytes,
    effectiveSource: effectiveInfo.source,
    overriddenBy,
    scope,
    sessionId: targetSid,
    globalCutoffBytes: globalInfo.cutoffBytes,
    globalCutoffSource: globalInfo.source,
    savedGlobalCutoffBytes: globalInfo.savedCutoffBytes ?? (isGlobalTarget ? saved : null),
    appCutoffBytes: appInfo.cutoffBytes,
    appCutoffSource: appInfo.source,
    conversationCutoffBytes: convInfo.cutoffBytes,
    conversationCutoffSource: convInfo.source
  };
}

export function handleSearchPayload(data, queries, defaultConvId = "default") {
  const store = getRuntimeStore();
  const rawSourceId = typeof data?.sourceId === "string" && data.sourceId.trim() ? data.sourceId.trim() : null;
  const { scope, convId } = resolveTargetSession(data, defaultConvId);
  if (scope === "lifetime" || scope === "all") {
    return store.search({ queries, sourceId: rawSourceId, scope: "all", limit: 5 });
  }
  if (scope === "app" || scope === "session") {
    const appStart = getAppStartTime();
    return store.search({ queries, sourceId: rawSourceId, scope: "all", limit: 5, sinceTs: appStart });
  }
  return store.search({
    queries,
    sourceId: rawSourceId,
    sessionId: convId,
    scope: "session",
    limit: 5
  });
}

function handleExemptionsMutation(data, defaultConvId = "default") {
  const store = getRuntimeStore();
  const { scope, targetSid } = resolveTargetSession(data, defaultConvId);
  const action = data.action || "get";
  if (action === "toggleCategory" && data.category) {
    store.toggleExemptCategory(
      data.category,
      data.enabled !== undefined ? (data.enabled === true || data.enabled === "true" || data.enabled === "1") : null,
      targetSid
    );
  } else if (action === "setCategories" && Array.isArray(data.categories)) {
    store.setExemptCategories(data.categories, targetSid);
  } else if (action === "add" && data.ext) {
    store.addCustomExemptExtension(data.ext, targetSid);
  } else if (action === "remove" && data.ext) {
    store.removeCustomExemptExtension(data.ext, targetSid);
  } else if (action === "reset") {
    store.setExemptCategories(null, targetSid);
    store.setCustomExemptExtensions([], targetSid);
  } else if (action === "set" && Array.isArray(data.extensions)) {
    store.setExemptExtensions(data.extensions, targetSid);
  }
  return {
    ok: true,
    exemptCategories: store.getExemptCategories(targetSid),
    customExtensions: store.getCustomExemptExtensions(targetSid),
    exemptExtensions: store.getExemptExtensions(targetSid),
    scope,
    sessionId: targetSid
  };
}

function handleToggleActiveMutation(data, defaultConvId = "default") {
  const store = getRuntimeStore();
  const { scope, targetSid } = resolveTargetSession(data, defaultConvId);
  const current = store.isPaused(targetSid);
  const newPaused =
    data.paused !== undefined ? (data.paused === true || data.paused === "true" || data.paused === "1") : !current;
  const saved = store.setPaused(newPaused, targetSid);
  return { ok: true, isPaused: saved, scope, sessionId: targetSid };
}

function handlePurgeMutation(data, defaultConvId = "default") {
  const store = getRuntimeStore();
  const appStartTime = getAppStartTime();
  const { scope, convId } = resolveTargetSession(data, defaultConvId);
  if (scope === "lifetime" || scope === "all") {
    return store.purge({ scope: "all" });
  } else if (scope === "app" || scope === "session") {
    return store.purge({ scope: "app", sinceTs: appStartTime });
  }
  return store.purge({ scope: "session", sessionId: convId });
}

export function handleMaintenanceMutation(data) {
  const store = getRuntimeStore();
  const action = data.action || "prune";
  const withFailureStatus = (res) => {
    if (!res || res.ok !== false) return res;
    const isBusy = /busy|locked/i.test(`${String(res.error || "")} ${String(res.reason || "")}`);
    return { ...res, status: Number.isInteger(res.status) && res.status >= 400 ? res.status : (isBusy ? 503 : 500) };
  };
  if (action === "vacuum_only") {
    return withFailureStatus(store.maybeAutoVacuum({ force: true }));
  }
  if (action === "auto_vacuum") {
    return withFailureStatus(store.maybeAutoVacuum());
  }
  const maxAgeDays = parseSafeMaxAgeDays(data.maxAgeDays, 14);
  const vacuum = action === "vacuum" || data.vacuum === true || data.vacuum === "true" || data.vacuum === "1";
  return withFailureStatus(store.pruneByTtl({ maxAgeDays, vacuum }));
}

function handleFeatureToggleMutation(isCli, data, defaultConvId = "default") {
  const store = getRuntimeStore();
  const { scope, targetSid } = resolveTargetSession(data, defaultConvId);
  const cur = isCli ? store.isCliFilterEnabled(targetSid) : store.isReadDedupEnabled(targetSid);
  const next = data.enabled !== undefined ? (data.enabled === true || data.enabled === "true" || data.enabled === "1") : !cur;
  const saved = isCli ? store.setCliFilterEnabled(next, targetSid) : store.setReadDedupEnabled(next, targetSid);
  return { ok: true, [isCli ? "cliFilterEnabled" : "readDedupEnabled"]: saved, scope, sessionId: targetSid };
}

const STAR_PROMPT_ALLOWED_KEYS = new Set(["state"]);
const STAR_PROMPT_ALLOWED_STATES = new Set(["clicked", "dismissed", "copied_cli"]);

function handleStarPromptMutation(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object" };
  }
  for (const key of Object.keys(data)) {
    if (!STAR_PROMPT_ALLOWED_KEYS.has(key)) {
      return { ok: false, status: 400, error: `Unexpected field '${key}' in request body` };
    }
  }
  if (typeof data.state !== "string" || !STAR_PROMPT_ALLOWED_STATES.has(data.state)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid 'state' value: expected 'clicked', 'dismissed', or 'copied_cli'"
    };
  }
  const store = getRuntimeStore();
  const res = store.setStarPromptState(data.state);
  if (!res.ok) {
    return { ok: false, status: 400, error: res.error };
  }
  return { ok: true, starPrompt: store.evaluateStarPrompt({ markTriggered: false }) };
}

export async function handleRemoteNotifyMutation(data = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object" };
  }
  const store = getRuntimeStore();
  const monitor = getWatchdogMonitor();
  const action = typeof data.action === "string" && data.action.trim() ? data.action.trim() : "get";

  if (action === "get") {
    const resolved = resolveRemoteNotifyConfig(store);
    return {
      ok: true,
      remoteNotify: maskRemoteNotifyConfigForUi(resolved, monitor.remoteDispatcher.getCircuitStatus())
    };
  }

  if (action === "resetCircuit") {
    monitor.remoteDispatcher.resetCircuit();
    const resolved = resolveRemoteNotifyConfig(store);
    return {
      ok: true,
      remoteNotify: maskRemoteNotifyConfigForUi(resolved, monitor.remoteDispatcher.getCircuitStatus())
    };
  }

  if (action === "save") {
    const saved = saveRemoteNotifyConfigToStore(store, data);
    if (!saved.ok) {
      return { ok: false, status: saved.status || 400, error: saved.error };
    }
    if (
      data.channel !== undefined ||
      data.url !== undefined ||
      data.token !== undefined ||
      data.target !== undefined ||
      data.clearUrl === true ||
      data.clearToken === true ||
      data.clearTarget === true
    ) {
      monitor.remoteDispatcher.resetCircuit();
    }
    return {
      ok: true,
      remoteNotify: maskRemoteNotifyConfigForUi(saved.config, monitor.remoteDispatcher.getCircuitStatus())
    };
  }

  if (action === "test") {
    const uiLang = typeof store.getUiLang === "function" ? store.getUiLang() : "en";
    const knownWorktrees = collectKnownWorktrees(store, "all");
    const projectLabel = knownWorktrees.length > 0 ? path.basename(knownWorktrees[0]) : "agy-dart";
    const testRes = await monitor.emitRemoteAlert(
      {
        eventType: "test",
        severity: "info",
        workspaceLabel: projectLabel,
        convTitle: uiLang === "zh" ? "侧栏测试" : "Sidecar Test",
        conversationId: "test",
        uiLang
      },
      { store, isTest: true }
    );
    const resolved = resolveRemoteNotifyConfig(store);
    return {
      ...testRes,
      remoteNotify: maskRemoteNotifyConfigForUi(resolved, monitor.remoteDispatcher.getCircuitStatus())
    };
  }

  return {
    ok: false,
    status: 400,
    error: "Invalid remote-notify action: expected 'get', 'save', 'test', or 'resetCircuit'"
  };
}

const updateCoordinator = createUpdateCoordinator({
  sidecarDirectory: __dirname,
  getRuntimeStore,
  getExistingRuntimeStore: () => _runtimeStore,
  getPackageVersion,
  invalidateVersionCache
});

export const {
  isPluginUpdateBusy,
  handleVersionCheck,
  handlePluginUpdate,
  handleAutoUpdateMutation,
  runAutoUpdateCycle
} = updateCoordinator;
const { isAutoUpdateCheckEnabled, getDefaultVersionChecker, getDefaultPluginUpdater } = updateCoordinator;

function isQuotaWatchEnabled() {
  try {
    return getEffectiveConfig().quotaWatch !== false;
  } catch {
    return process.env.AGY_DART_DISABLE_QUOTA_WATCH !== "1";
  }
}

const defaultQuotaCoordinator = createQuotaCoordinator({
  getExistingRuntimeStore: () => _runtimeStore,
  isEnabled: isQuotaWatchEnabled,
  onUpdated: (reason) => notifyIslandSubscribers(reason)
});

export { QUOTA_ROUTE };

export async function handleQuotaRequest(data = {}, coordinator = defaultQuotaCoordinator) {
  const checked = validateQuotaRequest(data);
  if (!checked.ok) {
    return checked;
  }
  const activeCoordinator = coordinator || defaultQuotaCoordinator;
  const reqReason = checked.reason || "manual";
  const quota = checked.refresh
    ? await activeCoordinator.refresh({ reason: reqReason, force: false })
    : activeCoordinator.getSnapshot();
  if (checked.refresh && activeCoordinator !== defaultQuotaCoordinator) {
    notifyIslandSubscribers(`quota:${reqReason}`);
  }
  return { ok: true, quota };
}

const READ_ENDPOINTS = new Set([
  "/api/stats",
  "/api/doctor",
  "/api/resume",
  "/api/source-chunks",
  "/api/cache-diag",
  "/api/kv",
  "/api/handoff",
  "/api/watchdog",
  "/api/safety-audit",
  ISLAND_STATE_ROUTE
]);

function parseIslandAutoFollowFlag(raw) {
  if (raw === undefined || raw === null || raw === "") return true;
  if (typeof raw === "boolean") return raw;
  const normalized = String(raw).trim().toLowerCase();
  return !(normalized === "0" || normalized === "false" || normalized === "no");
}

function isIslandBusyPhase(phase) {
  return phase === "LLM_INFLIGHT" || phase === "TOOL_RUNNING" || phase === "THINKING";
}

function isValidIslandConvId(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  return Boolean(
    s &&
      s !== "default" &&
      s !== "__unbound__" &&
      s !== "all" &&
      s !== "app" &&
      s !== "lifetime" &&
      isSafeConversationId(s)
  );
}

function isStaleRetiredIslandSession(sess) {
  if (!sess || typeof sess !== "object") return false;
  return sess.subphase === "stale_cleanup" || sess.subphase === "disabled";
}

export function getIslandSessionUserTurnTs(sess) {
  if (!sess || typeof sess !== "object") return 0;
  const explicitUserTurn = Number(sess.lastUserTurnTs || 0);
  if (sess.lastTurnSynthetic === true) {
    return Number.isFinite(explicitUserTurn) && explicitUserTurn > 0 ? Math.floor(explicitUserTurn) : 0;
  }
  if (Number.isFinite(explicitUserTurn) && explicitUserTurn > 0) return Math.floor(explicitUserTurn);
  const started = Number(sess.startedTs || 0);
  if (Number.isFinite(started) && started > 0) return Math.floor(started);
  const act = Number(sess.lastActivityTs || 0);
  return Number.isFinite(act) && act > 0 ? Math.floor(act) : 0;
}

export function resolveIslandAutoFollowConversation({
  sessions = [],
  watchdogEnabled = true,
  lastHostFocused = null,
  lastPrimaryTurn = null,
  state = _islandAutoFollowState,
  isDisqualifiedFn = null
} = {}) {
  const targetState = state && typeof state === "object"
    ? state
    : { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };
  const allSessions = watchdogEnabled !== false && Array.isArray(sessions) ? sessions : [];

  const isSessionDisqualified = (cid) => {
    if (!isValidIslandConvId(cid)) return true;
    const clean = cid.trim();
    if (
      allSessions.some(
        (s) => s && s.conversationId === clean && (s.isSubagent === true || s.isCliSession === true)
      )
    ) {
      return true;
    }
    if (typeof isDisqualifiedFn === "function") {
      try {
        if (isDisqualifiedFn(clean)) return true;
      } catch {}
    }
    return false;
  };

  const primary = allSessions.filter(
    (s) => s && s.isSubagent !== true && s.isCliSession !== true && isValidIslandConvId(s.conversationId)
  );
  const eligible = primary.filter((s) => !isStaleRetiredIslandSession(s));
  const pool = eligible.length > 0 ? [...eligible] : [...primary];

  if (
    lastPrimaryTurn &&
    typeof lastPrimaryTurn === "object" &&
    isValidIslandConvId(lastPrimaryTurn.conversationId)
  ) {
    const ptId = lastPrimaryTurn.conversationId.trim();
    const ptTs = Number.isFinite(Number(lastPrimaryTurn.ts)) && Number(lastPrimaryTurn.ts) > 0
      ? Math.floor(Number(lastPrimaryTurn.ts))
      : 0;
    if (ptTs > 0 && !isSessionDisqualified(ptId)) {
      const existingIdx = pool.findIndex((s) => s.conversationId === ptId);
      if (existingIdx < 0) {
        pool.push({
          conversationId: ptId,
          phase: "IDLE",
          lastUserTurnTs: ptTs,
          lastTurnSynthetic: false,
          lastActivityTs: ptTs,
          convTitle: typeof lastPrimaryTurn.title === "string" ? lastPrimaryTurn.title : "",
          isSubagent: false,
          isCliSession: false
        });
      } else {
        const existing = pool[existingIdx];
        if (ptTs > getIslandSessionUserTurnTs(existing)) {
          pool[existingIdx] = {
            ...existing,
            lastUserTurnTs: ptTs,
            lastTurnSynthetic: false,
            lastActivityTs: Math.max(Number(existing.lastActivityTs || 0), ptTs),
            ...(isStaleRetiredIslandSession(existing) ? { subphase: "idle" } : {}),
            ...(!existing.convTitle && typeof lastPrimaryTurn.title === "string" && lastPrimaryTurn.title
              ? { convTitle: lastPrimaryTurn.title }
              : {})
          };
        }
      }
    }
  }

  pool.sort((a, b) => {
    const turnDiff = getIslandSessionUserTurnTs(b) - getIslandSessionUserTurnTs(a);
    if (turnDiff !== 0) return turnDiff;
    const aActive = a.phase && a.phase !== "IDLE" && a.lastTurnSynthetic !== true ? 1 : 0;
    const bActive = b.phase && b.phase !== "IDLE" && b.lastTurnSynthetic !== true ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;
    return Number(b.lastActivityTs || 0) - Number(a.lastActivityTs || 0);
  });

  const topTurnSess = pool.find((s) => getIslandSessionUserTurnTs(s) > 0) || pool[0] || null;
  const topTurnTs = topTurnSess ? getIslandSessionUserTurnTs(topTurnSess) : 0;

  const hostFocusId =
    lastHostFocused && isValidIslandConvId(lastHostFocused.conversationId)
      ? lastHostFocused.conversationId.trim()
      : "";
  const hostFocusTs =
    hostFocusId && Number.isFinite(Number(lastHostFocused.ts)) && Number(lastHostFocused.ts) > 0
      ? Math.floor(Number(lastHostFocused.ts))
      : 0;
  const validHostFocus = Boolean(hostFocusId && hostFocusTs > 0 && !isSessionDisqualified(hostFocusId));

  const currentIsDisqualified = Boolean(targetState.convId && isSessionDisqualified(targetState.convId));
  if (currentIsDisqualified) {
    targetState.lastAnchorTs = 0;
  }

  let nextConvId = "";
  let nextAnchorTs = Number(targetState.lastAnchorTs || 0);
  let switchedViaHostFocus = false;

  const hostFocusBeatsTopTurn =
    targetState.convId && !currentIsDisqualified
      ? hostFocusTs >= Math.max(topTurnTs, Number(targetState.lastAnchorTs || 0)) - 500
      : hostFocusTs >= topTurnTs;

  if (validHostFocus && hostFocusTs > Number(targetState.lastAppliedHostFocusTs || 0)) {
    if (currentIsDisqualified || hostFocusBeatsTopTurn) {
      targetState.lastAppliedHostFocusTs = Math.max(Number(targetState.lastAppliedHostFocusTs || 0), hostFocusTs);
      if (hostFocusTs > nextAnchorTs) nextAnchorTs = hostFocusTs;
      nextConvId = hostFocusId;
      switchedViaHostFocus = true;
    } else if (topTurnSess && topTurnTs > hostFocusTs) {
      targetState.lastAppliedHostFocusTs = Math.max(Number(targetState.lastAppliedHostFocusTs || 0), hostFocusTs);
    }
  } else if (validHostFocus && currentIsDisqualified) {
    targetState.lastAppliedHostFocusTs = Math.max(Number(targetState.lastAppliedHostFocusTs || 0), hostFocusTs);
    if (hostFocusTs > nextAnchorTs) nextAnchorTs = hostFocusTs;
    nextConvId = hostFocusId;
    switchedViaHostFocus = true;
  }

  if (!nextConvId && topTurnSess) {
    const curSess =
      targetState.convId && !currentIsDisqualified
        ? pool.find((s) => s.conversationId === targetState.convId) || null
        : null;
    const curTurnTs = curSess ? getIslandSessionUserTurnTs(curSess) : 0;
    const effectiveAnchorTs = Math.max(
      Number(targetState.lastAnchorTs || 0),
      curTurnTs,
      Number(targetState.lastAppliedHostFocusTs || 0)
    );

    if (!targetState.convId || currentIsDisqualified) {
      nextConvId = topTurnSess.conversationId;
      nextAnchorTs = Math.max(nextAnchorTs, topTurnTs);
    } else if (
      topTurnSess.conversationId !== targetState.convId &&
      !isStaleRetiredIslandSession(topTurnSess) &&
      topTurnTs > effectiveAnchorTs
    ) {
      nextConvId = topTurnSess.conversationId;
      nextAnchorTs = Math.max(nextAnchorTs, topTurnTs);
    } else if (curTurnTs > Number(targetState.lastAnchorTs || 0)) {
      targetState.lastAnchorTs = curTurnTs;
    }
  }

  if (nextConvId) {
    targetState.convId = nextConvId;
    targetState.lastAnchorTs = Math.max(Number(targetState.lastAnchorTs || 0), nextAnchorTs);
    if (switchedViaHostFocus) {
      targetState.lastAppliedHostFocusTs = Math.max(Number(targetState.lastAppliedHostFocusTs || 0), hostFocusTs);
    }
    return { conversationId: targetState.convId, switchedViaHostFocus };
  }

  if (currentIsDisqualified) {
    targetState.convId = "";
    targetState.lastAnchorTs = 0;
    return { conversationId: "", switchedViaHostFocus: false };
  }

  return { conversationId: targetState.convId || "", switchedViaHostFocus: false };
}

export function getIslandStatePayload(
  data = {},
  { env = process.env, platform = process.platform, quotaCoordinator = defaultQuotaCoordinator, force = false } = {}
) {
  syncAnnotationViewHostFocus();
  const autoFollow = parseIslandAutoFollowFlag(data?.autoFollow);
  const requestedConvId =
    typeof data?.conversationId === "string" && data.conversationId.trim()
      ? data.conversationId.trim()
      : "";
  const alwaysOnTopSupported = platform === "win32";
  const status = {
    ok: true,
    alwaysOnTop: _popoutAlwaysOnTop,
    alwaysOnTopSupported: isLiveIslandChild()
      ? true
      : typeof _popoutSupportsPin === "boolean"
        ? _popoutSupportsPin
        : alwaysOnTopSupported,
    popoutUrl: _popoutCompanionUrl || "",
    windowTitle: POPOUT_WINDOW_TITLE,
    lastHostFocused: getLastSidecarHostFocus(),
    theme: resolvePopoutLiveTheme(),
    palette: resolvePopoutLivePalette(),
    lang: resolvePopoutLiveLang({ env }),
    showQuota: resolvePopoutShowQuota(),
    hostOnly: resolvePopoutHostOnly(),
    autoLaunch: resolvePopoutAutoLaunch({ env }),
    prefsSeq: _popoutLivePrefs.prefsSeq,
    focusSeq: _popoutLivePrefs.focusSeq,
    ...(_popoutMode ? { mode: _popoutMode } : {})
  };

  const store = getRuntimeStore();
  // Fetch watchdog leases ONCE per island cycle and thread the snapshot into all helpers
  const leasesSnapshot = store ? listWatchdogLeases(store) : [];
  const leaseById = new Map();
  for (const lease of leasesSnapshot) {
    if (lease && lease.conversationId) {
      leaseById.set(lease.conversationId, lease);
    }
  }
  const wd = getWatchdogPayload(
    {
      scope: "conversation",
      ...(requestedConvId ? { conversationId: requestedConvId } : {})
    },
    "default",
    { force: Boolean(force), leasesSnapshot }
  );
  const sessions = Array.isArray(wd?.sessions) ? wd.sessions : [];
  const hf = wd?.lastHostFocused || status.lastHostFocused || null;
  const lastPrimaryTurn =
    store && typeof store.getLastPrimaryTurn === "function" ? store.getLastPrimaryTurn() : null;

  let resolvedConvId = requestedConvId;
  if (autoFollow) {
    const allowDefaultDb = isDefaultRuntimeStoreDb(store);
    const followRes = resolveIslandAutoFollowConversation({
      sessions,
      watchdogEnabled: wd?.enabled !== false,
      lastHostFocused: hf,
      lastPrimaryTurn,
      state: _islandAutoFollowState,
      isDisqualifiedFn: (cid) => {
        const cachedLease = leaseById.get(cid) || null;
        if (isSidecarConversationSubagent(cid, { store, lease: cachedLease })) return true;
        const leaseTx = cachedLease?.transcriptPath;
        const txPath =
          leaseTx || (allowDefaultDb ? resolveCandidateTranscriptPath(cid, { allowDefaultDb }) : "");
        return Boolean(txPath && isCliTranscriptPath(txPath));
      }
    });
    if (followRes.conversationId) {
      resolvedConvId = followRes.conversationId;
    }
  }

  let activePhase = "IDLE";
  let matchedSession = null;
  if (resolvedConvId) {
    matchedSession =
      sessions.find((s) => s && s.isSubagent !== true && s.conversationId === resolvedConvId) || null;
    if (matchedSession && typeof matchedSession.phase === "string" && matchedSession.phase.trim()) {
      activePhase = matchedSession.phase.trim();
    }
  }
  const isBusy = isIslandBusyPhase(activePhase);

  let activeConversationTitle = "";
  if (resolvedConvId && isValidIslandConvId(resolvedConvId)) {
    const rawTitle =
      (matchedSession && (matchedSession.convTitle || matchedSession.workspaceLabel)) ||
      (hf && hf.conversationId === resolvedConvId && hf.title) ||
      (lastPrimaryTurn && lastPrimaryTurn.conversationId === resolvedConvId && lastPrimaryTurn.title) ||
      (() => {
        try {
          const allowDefaultDb = isDefaultRuntimeStoreDb(store);
          if (!allowDefaultDb) return "";
          return lookupConversationSummary(resolvedConvId, { allowDefaultDb })?.title || "";
        } catch {
          return "";
        }
      })() ||
      "";
    activeConversationTitle = String(rawTitle || "")
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 64);
  }

  const kv = getCacheDiagPayload(
    {
      scope: "conversation",
      ...(resolvedConvId ? { conversationId: resolvedConvId } : {})
    },
    "default",
    { leasesSnapshot, leaseById }
  );
  const rawWinTok = Number(kv?.modelProfile?.windowTokens);
  const windowTokens = Number.isFinite(rawWinTok) && rawWinTok > 0 ? Math.floor(rawWinTok) : 200000;
  const hasUsage = Boolean(kv?.transcriptFound && kv?.turnsWithUsage);
  const curTokNum = Number(kv?.currentContextTokens);
  const contextTokens = hasUsage && Number.isFinite(curTokNum) ? Math.max(0, Math.floor(curTokNum)) : 0;
  const contextPct = hasUsage
    ? Math.max(0, Math.min(100, Math.round((contextTokens * 100) / windowTokens)))
    : 0;
  const rawWm = typeof kv?.watermark === "string" ? kv.watermark.trim().toLowerCase() : "ok";
  const watermark = hasUsage && (rawWm === "critical" || rawWm === "warn") ? rawWm : "ok";
  const rawTtlMax = Number(kv?.cacheTtlSec || kv?.estimatedTtlSec || 300);
  const ttlMaxSec = Number.isFinite(rawTtlMax) && rawTtlMax >= 30 ? Math.floor(rawTtlMax) : 300;
  const rawTtlRem = kv?.ttlRemainingSec;
  const ttlRemainingSec =
    hasUsage && rawTtlRem !== null && rawTtlRem !== undefined && Number.isFinite(Number(rawTtlRem))
      ? Math.max(0, Math.floor(Number(rawTtlRem)))
      : -1;
  const rawKaMax = Number(kv?.ttlKeepalive?.maxCount);
  const keepalive = {
    enabled: Boolean(kv?.ttlKeepalive?.enabled),
    usedCount: Math.max(0, Math.floor(Number(kv?.ttlKeepalive?.usedCount) || 0)),
    maxCount: Number.isFinite(rawKaMax) ? Math.max(1, Math.min(20, Math.floor(rawKaMax))) : 1
  };

  const activeQuota = quotaCoordinator || defaultQuotaCoordinator;
  const islandActivitySig =
    resolvedConvId && hasUsage
      ? `${resolvedConvId}:${kv?.turnsWithUsage || 0}:${contextTokens}:${activePhase}`
      : "";
  try {
    activeQuota.maybeTriggerOnActivity(islandActivitySig, "island");
  } catch {}
  const quota = activeQuota.getIslandQuotaSnapshot();

  return {
    ok: true,
    status,
    autoFollow,
    activeConversationId: resolvedConvId,
    activeConversationTitle,
    activePhase,
    isBusy,
    hasUsage,
    contextTokens,
    windowTokens,
    contextPct,
    watermark,
    ttlRemainingSec,
    ttlMaxSec,
    keepalive,
    quota
  };
}

const MUTATING_ENDPOINTS = new Set([
  "/api/cutoff",
  "/api/exemptions",
  "/api/toggle-active",
  "/api/paused",
  "/api/purge",
  "/api/maintenance",
  "/api/cli-filter",
  "/api/read-dedup",
  "/api/watchdog/action",
  "/api/remote-notify",
  "/api/star-prompt",
  POPOUT_ROUTE,
  AUTO_UPDATE_ROUTE,
  UPDATE_ROUTE
]);

export const SIDECAR_PAGE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'";

export const STANDALONE_PAGE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export function buildSidecarRootPageResponse(ResponseCtor = null, csrfToken = SIDECAR_CSRF_TOKEN) {
  const html = getRenderedHtml(csrfToken);
  if (typeof ResponseCtor === "function") {
    return new ResponseCtor(html, {
      contentType: "text/html; charset=utf-8",
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": SIDECAR_PAGE_CSP
      }
    });
  }
  return html;
}

export function shouldPushIslandSnapshot(client, payload, sig, { force = false, nowMs = Date.now() } = {}) {
  if (force || !client || client.lastSig !== sig) return true;
  const prevTtl = client.lastTtlRem;
  const curTtl = payload?.ttlRemainingSec;
  if ((prevTtl < 0) !== (curTtl < 0) || (prevTtl === 0) !== (curTtl === 0)) {
    return true;
  }
  if (prevTtl > 0 && curTtl > 0) {
    const elapsedSec = Math.floor((nowMs - client.lastSentAt) / 1000);
    const expected = Math.max(0, prevTtl - elapsedSec);
    if (Math.abs(curTtl - expected) >= 2) {
      return true;
    }
  }
  return false;
}

export function createStandaloneServer({
  csrfToken = crypto.randomBytes(24).toString("hex"),
  maxBodyBytes = MAX_REQUEST_BODY_BYTES,
  watchdogOptions = null,
  safetyAuditOptions = null,
  safetyRemotePollMs = 0,
  versionChecker = null,
  pluginUpdater = null,
  quotaCoordinator = null,
  onUpdated = null,
  onAutoInstallEnabled = null,
  reuseRuntime = false,
  popoutOptions = null,
  islandPollMs = ISLAND_STREAM_POLL_MS
} = {}) {
  const effectiveIslandPollMs =
    Number.isFinite(Number(islandPollMs)) && Number(islandPollMs) >= 50
      ? Math.floor(Number(islandPollMs))
      : ISLAND_STREAM_POLL_MS;
  const activeQuota = quotaCoordinator || defaultQuotaCoordinator;
  getRuntimeStore();
  const monitor = getWatchdogMonitor(watchdogOptions || {});
  if (!reuseRuntime) {
    monitor.start();
  }
  let safetyRemoteTimer = null;
  if (Number.isFinite(Number(safetyRemotePollMs)) && Number(safetyRemotePollMs) >= 20) {
    safetyRemoteTimer = setInterval(() => {
      runHeadlessSafetyRemoteTick(safetyAuditOptions);
    }, Math.floor(Number(safetyRemotePollMs)));
    safetyRemoteTimer.unref?.();
  }
  const sseClients = new Set();
  let islandPollTimer = null;
  let islandKeepaliveTimer = null;
  let broadcastingIsland = false;
  let islandListenerAttached = false;

  function buildIslandDiffSignature(payload) {
    return JSON.stringify({
      s: payload.status
        ? {
            aot: payload.status.alwaysOnTop,
            t: payload.status.theme,
            p: payload.status.palette,
            l: payload.status.lang,
            sq: payload.status.showQuota,
            ho: payload.status.hostOnly,
            al: payload.status.autoLaunch,
            ps: payload.status.prefsSeq,
            fs: payload.status.focusSeq,
            hf: payload.status.lastHostFocused?.conversationId || "",
            hft: payload.status.lastHostFocused?.ts || 0
          }
        : null,
      af: payload.autoFollow,
      cid: payload.activeConversationId,
      ctitle: payload.activeConversationTitle || "",
      ph: payload.activePhase,
      b: payload.isBusy,
      u: payload.hasUsage,
      ct: payload.contextTokens,
      wt: payload.windowTokens,
      cp: payload.contextPct,
      wm: payload.watermark,
      tm: payload.ttlMaxSec,
      ka: payload.keepalive,
      q: payload.quota || null
    });
  }

  function pushIslandSnapshotToClient(client, { force = false } = {}) {
    if (!client || client.closed || client.res.writableEnded || client.res.destroyed) {
      return false;
    }
    try {
      const payload = getIslandStatePayload(
        {
          autoFollow: client.autoFollow,
          ...(client.conversationId ? { conversationId: client.conversationId } : {})
        },
        { quotaCoordinator: activeQuota, force: Boolean(force) }
      );
      const sig = buildIslandDiffSignature(payload);
      const nowMs = Date.now();
      if (!shouldPushIslandSnapshot(client, payload, sig, { force, nowMs })) {
        return true;
      }
      client.res.write(`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`);
      client.lastSig = sig;
      client.lastTtlRem = payload.ttlRemainingSec;
      client.lastSentAt = nowMs;
      return true;
    } catch {
      return false;
    }
  }

  function stopIslandStreamTimersIfEmpty() {
    if (sseClients.size > 0) return;
    if (islandListenerAttached) {
      _islandStreamListeners.delete(serverIslandListener);
      islandListenerAttached = false;
    }
    if (islandPollTimer !== null) {
      clearInterval(islandPollTimer);
      islandPollTimer = null;
    }
    if (islandKeepaliveTimer !== null) {
      clearInterval(islandKeepaliveTimer);
      islandKeepaliveTimer = null;
    }
  }

  function removeIslandSseClient(client) {
    if (!client) return;
    client.closed = true;
    sseClients.delete(client);
    stopIslandStreamTimersIfEmpty();
  }

  function broadcastIslandSnapshots(force = false) {
    if (sseClients.size === 0 || broadcastingIsland) return;
    broadcastingIsland = true;
    try {
      for (const client of [...sseClients]) {
        const ok = pushIslandSnapshotToClient(client, { force });
        if (!ok) {
          removeIslandSseClient(client);
          try {
            if (!client.res.writableEnded && !client.res.destroyed) client.res.end();
          } catch {}
        }
      }
    } finally {
      broadcastingIsland = false;
    }
  }

  const serverIslandListener = () => {
    broadcastIslandSnapshots(true);
  };

  function ensureIslandStreamTimers() {
    if (!islandListenerAttached) {
      _islandStreamListeners.add(serverIslandListener);
      islandListenerAttached = true;
    }
    if (islandPollTimer === null) {
      islandPollTimer = setInterval(() => {
        broadcastIslandSnapshots(false);
      }, effectiveIslandPollMs);
      islandPollTimer.unref?.();
    }
    if (islandKeepaliveTimer === null) {
      islandKeepaliveTimer = setInterval(() => {
        for (const client of [...sseClients]) {
          if (client.closed || client.res.writableEnded || client.res.destroyed) {
            removeIslandSseClient(client);
            continue;
          }
          try {
            client.res.write(": ping\n\n");
          } catch {
            removeIslandSseClient(client);
          }
        }
      }, ISLAND_STREAM_KEEPALIVE_MS);
      islandKeepaliveTimer.unref?.();
    }
  }

  function closeAllIslandSseClients() {
    if (islandListenerAttached) {
      _islandStreamListeners.delete(serverIslandListener);
      islandListenerAttached = false;
    }
    for (const client of [...sseClients]) {
      client.closed = true;
      sseClients.delete(client);
      try {
        if (!client.res.writableEnded && !client.res.destroyed) {
          client.res.end();
        }
      } catch {}
    }
    stopIslandStreamTimersIfEmpty();
  }
  const srv = http.createServer(async (req, res) => {
    try {
      // 1. Anti-DNS-rebinding Host validation & anti-CSRF Origin/Sec-Fetch-Site validation
      if (!isAllowedHostHeader(req.headers.host)) {
        sendJson(res, 403, { error: "Forbidden host header" });
        return;
      }

      let url;
      try {
        url = new URL(req.url, `http://${req.headers.host}`);
      } catch {
        sendJson(res, 400, { error: "Invalid request URL" });
        return;
      }

      const isHtmlEntry = req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html");
      const isPreloadStub = req.method === "GET" && url.pathname === "/preload.js";
      const isUiAsset = req.method === "GET" && Object.prototype.hasOwnProperty.call(UI_STATIC_ASSETS, url.pathname);
      if (
        !isAllowedOriginHeader(req.headers.origin, req.headers.host) ||
        !isAllowedRefererHeader(req.headers.referer, req.headers.host) ||
        isCrossSiteFetchHeader(req.headers["sec-fetch-site"], { allowSameSite: isHtmlEntry || isPreloadStub || isUiAsset })
      ) {
        sendJson(res, 403, { error: "Cross-origin request blocked" });
        return;
      }

      if (isPreloadStub) {
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store"
        });
        res.end("/* standalone http mode */\n");
        return;
      }

      if (isUiAsset) {
        const asset = getStaticUiAsset(url.pathname);
        if (!asset) {
          res.writeHead(404, { "X-Content-Type-Options": "nosniff" });
          res.end("Not Found");
          return;
        }
        res.writeHead(200, {
          "Content-Type": asset.contentType,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store"
        });
        res.end(asset.body);
        return;
      }

      if (isHtmlEntry) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Content-Security-Policy": STANDALONE_PAGE_CSP,
          "Cache-Control": "no-store"
        });
        res.end(getRenderedHtml(csrfToken, { popout: url.searchParams.get("popout") === "1" }));
        return;
      }

      // 2. Enforce POST-only method semantics on /api/search, /api/version, /api/quota and mutating endpoints first
      //    so cross-site <img> GET attacks explicitly return 405 Method Not Allowed (Allow: POST).
      if (
        (url.pathname === "/api/search" ||
          url.pathname === VERSION_ROUTE ||
          url.pathname === QUOTA_ROUTE ||
          MUTATING_ENDPOINTS.has(url.pathname)) &&
        req.method !== "POST"
      ) {
        sendJson(
          res,
          405,
          {
            error:
              url.pathname === "/api/search" || url.pathname === VERSION_ROUTE || url.pathname === QUOTA_ROUTE
                ? "Method Not Allowed: use POST with application/json"
                : "Method Not Allowed: mutating endpoints require POST"
          },
          { Allow: "POST" }
        );
        return;
      }

      // 3. Require per-server random X-Agy-Dart-Token on EVERY standalone /api/* endpoint (GET and POST)
      if (url.pathname.startsWith("/api/")) {
        if (!timingSafeTokenMatch(req.headers["x-agy-dart-token"], csrfToken)) {
          sendJson(res, 403, { error: "Invalid or missing X-Agy-Dart-Token" });
          return;
        }
      }

      // 3b. Authenticated real-time SSE stream for native Dynamic Island (/api/island-stream)
      if (url.pathname === ISLAND_STREAM_ROUTE) {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: "Method Not Allowed: use GET with X-Agy-Dart-Token" }, { Allow: "GET" });
          return;
        }
        const streamQuery = Object.fromEntries(url.searchParams.entries());
        const streamFieldCheck = validateStringFields(streamQuery, ["conversationId"]);
        if (!streamFieldCheck.ok) {
          sendJson(res, 400, { error: streamFieldCheck.error });
          return;
        }
        if (sseClients.size >= ISLAND_STREAM_MAX_CLIENTS) {
          const oldest = sseClients.values().next().value;
          if (oldest) {
            removeIslandSseClient(oldest);
            try {
              if (!oldest.res.writableEnded && !oldest.res.destroyed) oldest.res.end();
            } catch {}
          }
        }
        try {
          req.socket?.setNoDelay?.(true);
        } catch {}
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
          "X-Content-Type-Options": "nosniff",
          "X-Accel-Buffering": "no"
        });
        res.flushHeaders?.();
        const client = {
          res,
          autoFollow: parseIslandAutoFollowFlag(streamQuery.autoFollow),
          conversationId:
            typeof streamQuery.conversationId === "string" ? streamQuery.conversationId.trim() : "",
          lastSig: "",
          lastTtlRem: -2,
          lastSentAt: 0,
          closed: false
        };
        sseClients.add(client);
        const onDisconnect = () => removeIslandSseClient(client);
        req.once("close", onDisconnect);
        res.once("close", onDisconnect);
        res.once("error", onDisconnect);
        broadcastingIsland = true;
        let sentInitial = false;
        try {
          sentInitial = pushIslandSnapshotToClient(client, { force: true });
        } finally {
          broadcastingIsland = false;
        }
        if (!sentInitial) {
          removeIslandSseClient(client);
          try {
            if (!res.writableEnded && !res.destroyed) res.end();
          } catch {}
          return;
        }
        ensureIslandStreamTimers();
        return;
      }

      // 4. Authenticated read-only API endpoints (POST JSON used by UI + authenticated GET with X-Agy-Dart-Token)
      if (READ_ENDPOINTS.has(url.pathname)) {
        if (req.method !== "GET" && req.method !== "POST") {
          sendJson(res, 405, { error: "Method Not Allowed: use POST with application/json" }, { Allow: "POST, GET" });
          return;
        }
        let data = Object.fromEntries(url.searchParams.entries());
        if (req.method === "POST") {
          if (!isJsonContentType(req.headers["content-type"])) {
            sendJson(res, 415, { error: "Content-Type must be application/json" });
            return;
          }
          const parsed = await readBoundedJsonBody(req, maxBodyBytes);
          if (!parsed.ok) {
            sendJson(
              res,
              parsed.status,
              { error: parsed.error },
              parsed.status === 413 ? { Connection: "close" } : {}
            );
            return;
          }
          data = { ...data, ...parsed.data };
        }
        const fieldCheck = validateStringFields(data, ["scope", "conversationId", "stallConversationId", "sessionId", "sourceId", "cwd"]);
        if (!fieldCheck.ok) {
          sendJson(res, 400, { error: fieldCheck.error });
          return;
        }
        if (url.pathname === "/api/stats") {
          for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          sendJson(res, 200, getStatsPayload(data, "default", { quotaCoordinator: activeQuota }));
          return;
        }
        if (url.pathname === "/api/doctor") {
          sendJson(res, 200, getDoctorPayload());
          return;
        }
        if (url.pathname === "/api/resume") {
          for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          sendJson(res, 200, getResumePayload(data));
          return;
        }
        if (url.pathname === "/api/source-chunks") {
          sendJson(res, 200, getSourceChunksPayload(data));
          return;
        }
        if (url.pathname === "/api/cache-diag" || url.pathname === "/api/kv") {
          for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          sendJson(res, 200, getCacheDiagPayload(data));
          return;
        }
        if (url.pathname === "/api/handoff") {
          for (const bf of ["fromSidecarHost", "conversationConfirmed", "includeSafety", "includeHandoffPrompt"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          const modeCheck = validateHandoffMode(data.mode, { allowAgent: req.method === "POST" });
          if (!modeCheck.ok) {
            sendJson(res, 400, { error: modeCheck.error });
            return;
          }
          sendJson(
            res,
            200,
            getHandoffPayload({ ...data, mode: modeCheck.mode }, "default", safetyAuditOptions, {
              allowDistill: req.method === "POST",
              allowHandoffPrompt: req.method === "POST"
            })
          );
          return;
        }
        if (url.pathname === "/api/watchdog") {
          for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          sendJson(res, 200, getWatchdogPayload(data));
          return;
        }
        if (url.pathname === "/api/safety-audit") {
          for (const bf of ["forceRefresh", "includeMarkdown", "setDesktopNotify"]) {
            const bCheck = validateOptionalBooleanField(data, bf);
            if (!bCheck.ok) {
              sendJson(res, 400, { error: bCheck.error });
              return;
            }
          }
          sendJson(res, 200, getSafetyAuditPayload(data, safetyAuditOptions));
          return;
        }
        if (url.pathname === ISLAND_STATE_ROUTE) {
          sendJson(res, 200, getIslandStatePayload(data, { quotaCoordinator: activeQuota }));
          return;
        }
      }

      // 5. POST-only /api/search (authenticated read-only FTS5 query, bounded JSON body)
      if (url.pathname === "/api/search") {
        if (!isJsonContentType(req.headers["content-type"])) {
          sendJson(res, 415, { error: "Content-Type must be application/json" });
          return;
        }
        const parsed = await readBoundedJsonBody(req, maxBodyBytes);
        if (!parsed.ok) {
          sendJson(
            res,
            parsed.status,
            { error: parsed.error },
            parsed.status === 413 ? { Connection: "close" } : {}
          );
          return;
        }
        const searchCheck = validateAndNormalizeSearchInput(parsed.data);
        if (!searchCheck.ok) {
          sendJson(res, 400, { error: searchCheck.error });
          return;
        }
        const searchFieldCheck = validateStringFields(parsed.data, ["sourceId", "conversationId", "sessionId", "scope"]);
        if (!searchFieldCheck.ok) {
          sendJson(res, 400, { error: searchFieldCheck.error });
          return;
        }
        sendJson(res, 200, handleSearchPayload(parsed.data, searchCheck.queries));
        return;
      }

      // 5b. POST-only /api/version (rate-limited remote GitHub release version check)
      if (url.pathname === VERSION_ROUTE) {
        if (!isJsonContentType(req.headers["content-type"])) {
          sendJson(res, 415, { error: "Content-Type must be application/json" });
          return;
        }
        const parsed = await readBoundedJsonBody(req, maxBodyBytes);
        if (!parsed.ok) {
          sendJson(
            res,
            parsed.status,
            { error: parsed.error },
            parsed.status === 413 ? { Connection: "close" } : {}
          );
          return;
        }
        const verRes = await handleVersionCheck(parsed.data, versionChecker || getDefaultVersionChecker());
        if (verRes.ok === false && verRes.status === 400) {
          sendJson(res, 400, { error: verRes.error });
        } else {
          sendJson(res, 200, verRes);
        }
        return;
      }

      // 5c. POST-only /api/quota (single-flight read-only official `agy` CLI quota snapshot & manual refresh)
      if (url.pathname === QUOTA_ROUTE) {
        if (!isJsonContentType(req.headers["content-type"])) {
          sendJson(res, 415, { error: "Content-Type must be application/json" });
          return;
        }
        const parsed = await readBoundedJsonBody(req, maxBodyBytes);
        if (!parsed.ok) {
          sendJson(
            res,
            parsed.status,
            { error: parsed.error },
            parsed.status === 413 ? { Connection: "close" } : {}
          );
          return;
        }
        const quotaRes = await handleQuotaRequest(parsed.data, activeQuota);
        if (quotaRes.ok === false && quotaRes.status === 400) {
          sendJson(res, 400, { error: quotaRes.error });
        } else {
          sendJson(res, 200, quotaRes);
        }
        return;
      }

      // 6. Mutating endpoints: strictly POST + application/json + per-server CSRF token + <= 64 KB body
      if (MUTATING_ENDPOINTS.has(url.pathname)) {
        if (!isJsonContentType(req.headers["content-type"])) {
          sendJson(res, 415, { error: "Content-Type must be application/json" });
          return;
        }
        const parsed = await readBoundedJsonBody(req, maxBodyBytes);
        if (!parsed.ok) {
          sendJson(
            res,
            parsed.status,
            { error: parsed.error },
            parsed.status === 413 ? { Connection: "close" } : {}
          );
          return;
        }
        const data = parsed.data;
        const mutFieldCheck = validateStringFields(data, [
          "scope",
          "conversationId",
          "sessionId",
          "action",
          "category",
          "ext",
          "jumpId",
          "version"
        ]);
        if (!mutFieldCheck.ok) {
          sendJson(res, 400, { error: mutFieldCheck.error });
          return;
        }
        if (url.pathname === "/api/cutoff") {
          const cutoffRes = handleCutoffMutation(data);
          if (cutoffRes.ok === false && cutoffRes.status) {
            sendJson(res, cutoffRes.status, { error: cutoffRes.error });
          } else {
            sendJson(res, 200, cutoffRes);
          }
        } else if (url.pathname === "/api/toggle-active" || url.pathname === "/api/paused") {
          sendJson(res, 200, handleToggleActiveMutation(data));
        } else if (url.pathname === "/api/exemptions") {
          sendJson(res, 200, handleExemptionsMutation(data));
        } else if (url.pathname === "/api/purge") {
          sendJson(res, 200, handlePurgeMutation(data));
        } else if (url.pathname === "/api/maintenance") {
          const maintRes = handleMaintenanceMutation(data);
          if (maintRes && maintRes.ok === false) {
            const errStatus =
              Number.isInteger(maintRes.status) && maintRes.status >= 400 && maintRes.status <= 599
                ? maintRes.status
                : 500;
            sendJson(res, errStatus, maintRes);
          } else {
            sendJson(res, 200, maintRes);
          }
        } else if (url.pathname === "/api/cli-filter" || url.pathname === "/api/read-dedup") {
          sendJson(res, 200, handleFeatureToggleMutation(url.pathname === "/api/cli-filter", data));
        } else if (url.pathname === "/api/watchdog/action") {
          const wdRes = handleWatchdogActionMutation(data);
          if (wdRes.ok === false && wdRes.status) {
            sendJson(res, wdRes.status, { error: wdRes.error });
          } else {
            sendJson(res, 200, wdRes);
          }
        } else if (url.pathname === "/api/remote-notify") {
          const rnRes = await handleRemoteNotifyMutation(data);
          if (rnRes.ok === false && rnRes.status) {
            sendJson(res, rnRes.status, { error: rnRes.error });
          } else {
            sendJson(res, 200, rnRes);
          }
        } else if (url.pathname === "/api/star-prompt") {
          const spRes = handleStarPromptMutation(data);
          if (spRes.ok === false && spRes.status) {
            sendJson(res, spRes.status, { error: spRes.error });
          } else {
            sendJson(res, 200, spRes);
          }
        } else if (url.pathname === POPOUT_ROUTE) {
          const popRes = await handlePopoutMutation(data, {
            resolveUrl: async () => {
              const addr = srv.address();
              const boundPort = typeof addr === "object" && addr ? addr.port : 0;
              return boundPort > 0
                ? { ok: true, url: `http://127.0.0.1:${boundPort}/?popout=1`, token: csrfToken }
                : { ok: false, error: "standalone_port_unavailable" };
            },
            ...(popoutOptions || {})
          });
          if (popRes.ok === false && popRes.status === 400) {
            sendJson(res, 400, { error: popRes.error });
          } else {
            sendJson(res, 200, popRes);
          }
        } else if (url.pathname === AUTO_UPDATE_ROUTE) {
          const auRes = handleAutoUpdateMutation(data, { onAutoInstallEnabled });
          if (auRes.ok === false && auRes.status) {
            sendJson(res, auRes.status, { error: auRes.error });
          } else {
            sendJson(res, 200, auRes);
          }
        } else if (url.pathname === UPDATE_ROUTE) {
          const updRes = await handlePluginUpdate(data, pluginUpdater || getDefaultPluginUpdater(), onUpdated);
          if (updRes.ok === false && updRes.status === 400) {
            sendJson(res, 400, { error: updRes.error });
          } else {
            sendJson(res, 200, updRes);
          }
        }
        return;
      }

      res.writeHead(404, { "X-Content-Type-Options": "nosniff" });
      res.end("Not Found");
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error" });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });
  const origClose = srv.close.bind(srv);
  srv.close = (...args) => {
    closeAllIslandSseClients();
    return origClose(...args);
  };
  srv.on("close", () => {
    closeAllIslandSseClients();
    if (safetyRemoteTimer !== null) {
      clearInterval(safetyRemoteTimer);
      safetyRemoteTimer = null;
    }
    if (!reuseRuntime) {
      closeRuntimeStore();
    }
  });
  Object.defineProperty(srv, "_agyDartCsrfToken", {
    value: csrfToken,
    enumerable: false,
    configurable: false,
    writable: false
  });
  return srv;
}

export function shouldAutoExitStandaloneOnUpdate(env = process.env, { wantsPopout = false } = {}) {
  if (wantsPopout) return false;
  return Boolean(
    typeof env?.ANTIGRAVITY_LS_ADDRESS === "string" &&
      env.ANTIGRAVITY_LS_ADDRESS.trim() &&
      typeof env?.ANTIGRAVITY_CSRF_TOKEN === "string" &&
      env.ANTIGRAVITY_CSRF_TOKEN.trim() &&
      typeof env?.ANTIGRAVITY_SIDECAR_WEB_PORT === "string" &&
      env.ANTIGRAVITY_SIDECAR_WEB_PORT.trim()
  );
}

export function createUpdatedRestartScheduler({
  isShuttingDown = () => false,
  getMonitor = () => _watchdogMonitor,
  shutdownCleanly = () => {},
  delayMs = 450,
  pollMs = 250,
  maxWaitMs = 15_000,
  setTimeoutFn = setTimeout
} = {}) {
  let scheduled = false;
  return function scheduleUpdatedRestart() {
    if (scheduled || isShuttingDown()) return;
    scheduled = true;
    const scheduleExit = (waitedMs = 0) => {
      if (isShuttingDown()) return;
      const mon = getMonitor?.();
      if (mon?._keepaliveInFlight && mon._keepaliveInFlight.size > 0 && waitedMs < maxWaitMs) {
        const id = setTimeoutFn(() => scheduleExit(waitedMs + pollMs), pollMs);
        id?.unref?.();
        return;
      }
      void shutdownCleanly(0);
    };
    const id = setTimeoutFn(() => scheduleExit(0), delayMs);
    id?.unref?.();
  };
}

export function createCleanShutdown({
  isBusy = () => false,
  onClose = async () => {},
  exit = (code) => process.exit(code),
  pollIntervalMs = 500,
  maxWaitMs = 15_000,
  setTimeoutFn = setTimeout,
  now = Date.now
} = {}) {
  let shuttingDown = false;
  let pendingPromise = null;
  return function shutdownCleanly(code = 0) {
    if (shuttingDown) return pendingPromise;
    shuttingDown = true;
    const deadlineMs = now() + maxWaitMs;
    pendingPromise = (async () => {
      while (true) {
        let busy = false;
        try {
          busy = Boolean(isBusy());
        } catch {
          busy = false;
        }
        if (!busy || now() >= deadlineMs) break;
        const waitMs = Math.max(1, Math.min(pollIntervalMs, deadlineMs - now()));
        await new Promise((resolve) => {
          const timer = setTimeoutFn(resolve, waitMs);
          timer?.unref?.();
        });
      }
      try {
        await onClose();
      } catch {}
      exit(code);
    })();
    return pendingPromise;
  };
}

export function maybeStartHostLivenessGuard({
  env = process.env,
  onHostGone,
  createGuard = createHostLivenessGuard
} = {}) {
  if (env?.AGY_DART_DISABLE_LIVENESS_GUARD === "1") return null;
  const guard = createGuard({
    lsAddress: env?.ANTIGRAVITY_LS_ADDRESS,
    onHostGone
  });
  guard.start();
  return guard;
}

if (isDirectRun) {
  let SidecarApp = null;
  let SidecarResponse = null;

  try {
    const userSdkPath = path.join(os.homedir(), ".gemini", "config", "node_modules", "sidecar_sdk", "index.mjs");
    const sdkModule = await import(pathToFileURL(userSdkPath).href);
    SidecarApp = sdkModule.SidecarApp;
    SidecarResponse = sdkModule.Response || null;
  } catch {
    try {
      const sdkModule = await import("sidecar_sdk");
      SidecarApp = sdkModule.SidecarApp;
      SidecarResponse = sdkModule.Response || null;
    } catch {
      // Standalone fallback
    }
  }

  const isSidecarEnv = shouldUseSidecarApp(process.env, Boolean(SidecarApp));

  if (
    !isSidecarEnv &&
    SidecarApp &&
    typeof process.env.ANTIGRAVITY_LS_ADDRESS === "string" && process.env.ANTIGRAVITY_LS_ADDRESS.trim() &&
    typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" && process.env.ANTIGRAVITY_CSRF_TOKEN.trim() &&
    typeof process.env.ANTIGRAVITY_SIDECAR_WEB_PORT === "string" && process.env.ANTIGRAVITY_SIDECAR_WEB_PORT.trim() &&
    process.env.SIDECAR_FORCE_HTTP !== "1" &&
    !(typeof process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN === "string" && process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN.trim())
  ) {
    console.error(
      "[agy-dart sidecar] ANTIGRAVITY_SIDECAR_UI_TOKEN is missing/empty; refusing fail-open SidecarApp mode and falling back to authenticated standalone HTTP server."
    );
  }

  if (isSidecarEnv) {
    const extraWatchFile =
      typeof process.env.AGY_DART_SIDECAR_WATCH_FILE === "string" && process.env.AGY_DART_SIDECAR_WATCH_FILE.trim()
        ? [path.resolve(process.env.AGY_DART_SIDECAR_WATCH_FILE.trim())]
        : [];
    const watchedBackendFiles = [
      __selfPath,
      path.resolve(__dirname, "../../plugin.json"),
      path.resolve(__dirname, "host-liveness.mjs"),
      path.resolve(__dirname, "island-binary.mjs"),
      path.resolve(__dirname, "popout-window.mjs"),
      path.resolve(__dirname, "http-helpers.mjs"),
      path.resolve(__dirname, "http-security.mjs"),
      path.resolve(__dirname, "update-coordinator.mjs"),
      path.resolve(__dirname, "quota-fetcher.mjs"),
      path.resolve(__dirname, "version-check.mjs"),
      path.resolve(__dirname, "update-archive.mjs"),
      path.resolve(__dirname, "version-update.mjs"),
      path.resolve(__dirname, "../../context/lib/handoff.js"),
      path.resolve(__dirname, "../../context/lib/memory-bank.js"),
      path.resolve(__dirname, "../../context/lib/conversation-api.js"),
      path.resolve(__dirname, "../../context/lib/watchdog.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-notify.js"),
      path.resolve(__dirname, "../../context/lib/remote-notify.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-keepalive.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-lease.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-lease-core.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-transcript.js"),
      path.resolve(__dirname, "../../context/lib/watchdog-summaries.js"),
      path.resolve(__dirname, "../../context/lib/store.js"),
      path.resolve(__dirname, "../../context/lib/store/settings-maintenance.js"),
      path.resolve(__dirname, "../../context/lib/cache-analyzer.js"),
      path.resolve(__dirname, "../../context/lib/cache/transcript-locator.js"),
      path.resolve(__dirname, "../../context/lib/cache/usage-normalizer.js"),
      path.resolve(__dirname, "../../context/lib/config.js"),
      ...extraWatchFile
    ];
    const snapshotSidecarMtimes = () =>
      watchedBackendFiles
        .map((fp) => {
          try {
            return Math.round(fs.statSync(fp).mtimeMs);
          } catch {
            return 0;
          }
        })
        .join("|");

    getRuntimeStore();
    const app = new SidecarApp();
    const monitor = getWatchdogMonitor({
      keepaliveSendFn: ({ conversationId, message }) => sendSidecarKeepaliveMessage(conversationId, message)
    });
    monitor.start();

    const updateMarkerPath = path.join(__dirname, "../..", UPDATE_MARKER_NAME);
    let livenessGuard = null;
    let shuttingDown = false;
    const sidecarTimers = new Set();
    const trackTimeout = (fn, ms) => {
      const id = setTimeout(() => {
        sidecarTimers.delete(id);
        if (shuttingDown) return;
        fn();
      }, ms);
      id.unref?.();
      sidecarTimers.add(id);
      return id;
    };
    const trackInterval = (fn, ms) => {
      const id = setInterval(() => {
        if (shuttingDown) return;
        fn();
      }, ms);
      id.unref?.();
      sidecarTimers.add(id);
      return id;
    };
    const clearAllSidecarTimers = () => {
      for (const id of sidecarTimers) {
        clearTimeout(id);
        clearInterval(id);
      }
      sidecarTimers.clear();
    };
    const runCleanShutdown = createCleanShutdown({
      isBusy: () =>
        isPluginUpdateBusy() ||
        hasActiveUpdateMarker(updateMarkerPath) ||
        Boolean(monitor?._keepaliveInFlight && monitor._keepaliveInFlight.size > 0),
      onClose: async () => {
        clearAllSidecarTimers();
        livenessGuard?.stop?.();
        stopWatchdogMonitor();
        await app.close?.();
        closeRuntimeStore();
      }
    });
    const shutdownCleanly = (code = 0) => {
      shuttingDown = true;
      _sidecarShuttingDown = true;
      clearAllSidecarTimers();
      return runCleanShutdown(code);
    };
    process.once("SIGTERM", () => {
      void shutdownCleanly(0);
    });
    process.once("SIGINT", () => {
      void shutdownCleanly(0);
    });
    livenessGuard = maybeStartHostLivenessGuard({
      env: process.env,
      onHostGone: () => {
        clearIslandRestoreState();
        clearIslandSessionDismissed();
        void shutdownCleanly(0);
      }
    });

    if (process.env.AGY_DART_DISABLE_SIDECAR_AUTORELOAD !== "1") {
      const bootMtimeSig = snapshotSidecarMtimes();
      const rawPoll = Number(process.env.AGY_DART_SIDECAR_RELOAD_POLL_MS);
      const reloadPollMs = Number.isFinite(rawPoll) && rawPoll >= 150 ? Math.floor(rawPoll) : 10000;
      const reloadTimer = trackInterval(() => {
        if (shuttingDown || isPluginUpdateBusy()) return;
        if (hasActiveUpdateMarker(path.join(__dirname, "../..", UPDATE_MARKER_NAME))) return;
        if (monitor._keepaliveInFlight && monitor._keepaliveInFlight.size > 0) return;
        const nextSig = snapshotSidecarMtimes();
        if (nextSig !== bootMtimeSig && !nextSig.split("|").includes("0")) {
          clearInterval(reloadTimer);
          sidecarTimers.delete(reloadTimer);
          // sidecar.json configures `"restart_policy": "always"`, so exiting 0 lets
          // Antigravity's language_server respawn server.mjs with updated ESM code automatically.
          void shutdownCleanly(0);
        }
      }, reloadPollMs);
    }

    app.page("/", () => buildSidecarRootPageResponse(SidecarResponse, SIDECAR_CSRF_TOKEN));
    registerSidecarUiAssets(app, SidecarResponse);

    const scheduleUpdatedRestart = () => {
      const scheduleExit = (waitedMs = 0) => {
        if (shuttingDown) return;
        if (monitor._keepaliveInFlight && monitor._keepaliveInFlight.size > 0 && waitedMs < 15_000) {
          trackTimeout(() => scheduleExit(waitedMs + 250), 250);
          return;
        }
        void shutdownCleanly(0);
      };
      trackTimeout(() => scheduleExit(0), 450);
    };
    const triggerBackgroundAutoUpdate = () => {
      if (shuttingDown) return Promise.resolve();
      return runAutoUpdateCycle({
        store: getRuntimeStore(),
        monitor,
        onUpdated: scheduleUpdatedRestart
      }).catch(() => {});
    };

    registerSidecarRoutes(app, {
      onUpdated: scheduleUpdatedRestart,
      onAutoInstallEnabled: triggerBackgroundAutoUpdate,
      ResponseCtor: SidecarResponse
    });

    await app.run();
    // Replace sidecar_sdk's blocking execFileSync /_sidecar/get-conversation-metadata handler
    // with an async HTTP-first + LRU-cached handler so iframe reloads never freeze the event loop.
    installFastSidecarMetadataRoute(app, { ResponseCtor: SidecarResponse });
    console.log(`[agy-dart sidecar] registered and running`);

    trackTimeout(() => {
      void defaultQuotaCoordinator.triggerStartup();
    }, 300);

    trackTimeout(() => {
      void triggerBackgroundAutoUpdate();
      scheduleNativeIslandBinaryWarmup({
        env: process.env,
        platform: process.platform,
        arch: process.arch,
        isShuttingDown: () => shuttingDown
      });
    }, 1500);

    trackTimeout(() => {
      void maybeRestorePersistedIsland({
        env: process.env,
        platform: process.platform,
        isShuttingDown: () => shuttingDown,
        openPopoutFn: (saved) =>
          handlePopoutMutation(
            {
              action: "open",
              focusExisting: false,
              theme: saved.theme,
              palette: saved.palette,
              lang: saved.lang,
              alwaysOnTop: saved.alwaysOnTop
            },
            {
              resolveUrl: () =>
                ensurePopoutCompanionServer({
                  quotaCoordinator: defaultQuotaCoordinator,
                  onUpdated: scheduleUpdatedRestart,
                  onAutoInstallEnabled: triggerBackgroundAutoUpdate
                }),
              isShuttingDown: () => shuttingDown,
              env: process.env,
              platform: process.platform
            }
          )
      }).catch(() => {});
    }, 1500);

    trackInterval(() => {
      void triggerBackgroundAutoUpdate();
    }, 6 * 60 * 60_000);

    let deferredVacuumTimer = null;
    const runIdleAutoVacuum = () => {
      if (shuttingDown) return;
      let store;
      let activeLeases = [];
      try {
        store = getRuntimeStore();
        activeLeases = listWatchdogLeases(store, { includeIdle: false });
      } catch {
        return;
      }
      if (
        !shouldRunIdleAutoVacuum({
          shuttingDown,
          updateBusy: isPluginUpdateBusy(),
          keepaliveInFlightCount: monitor?._keepaliveInFlight?.size || 0,
          activeLeaseCount: activeLeases.length
        })
      ) {
        if (!deferredVacuumTimer && !shuttingDown) {
          deferredVacuumTimer = trackTimeout(() => {
            deferredVacuumTimer = null;
            runIdleAutoVacuum();
          }, 5 * 60_000);
        }
        return;
      }
      try {
        store.maybeAutoVacuum();
      } catch {}
      try {
        if (typeof store?.optimizeFtsIndexes === "function") {
          store.optimizeFtsIndexes();
        }
      } catch {}
      try {
        if (!isPopoutTestSuppressed(process.env)) {
          pruneStalePopoutProfiles({
            activeMode: isLiveIslandChild() ? "island" : _popoutMode || "",
            keepBrowser: !isLiveIslandChild() ? _popoutBrowser || "" : ""
          });
        }
      } catch {}
    };
    trackTimeout(runIdleAutoVacuum, 20_000);
    trackInterval(runIdleAutoVacuum, 12 * 60 * 60_000);
    trackInterval(() => {
      runHeadlessSafetyRemoteTick(null);
    }, 30_000);
  } else {
    const cliArgs = process.argv.slice(2);
    const { wantsPopout, wantsPin, preferredBrowser } = parsePopoutCliArgs(cliArgs, process.env);
    const explicitPort =
      typeof process.env.AGY_DART_DASHBOARD_PORT === "string" && process.env.AGY_DART_DASHBOARD_PORT.trim() !== "";
    const port = wantsPopout && !explicitPort ? 0 : resolveStandalonePort(process.env);
    let standaloneShuttingDown = false;
    let standaloneServer = null;
    const shutdownStandaloneCleanly = createCleanShutdown({
      isBusy: () =>
        hasActiveUpdateMarker(path.join(__dirname, "../..", UPDATE_MARKER_NAME)) ||
        Boolean(_watchdogMonitor?._keepaliveInFlight && _watchdogMonitor._keepaliveInFlight.size > 0),
      onClose: async () => {
        standaloneShuttingDown = true;
        _sidecarShuttingDown = true;
        stopWatchdogMonitor();
        if (standaloneServer) {
          await new Promise((resolve) => {
            try {
              standaloneServer.close(() => resolve());
              standaloneServer.closeAllConnections?.();
            } catch {
              resolve();
            }
          });
        }
        closeRuntimeStore();
      }
    });
    const scheduleStandaloneUpdatedRestart = createUpdatedRestartScheduler({
      isShuttingDown: () => standaloneShuttingDown,
      getMonitor: () => _watchdogMonitor,
      shutdownCleanly: () => {
        standaloneShuttingDown = true;
        _sidecarShuttingDown = true;
        return shutdownStandaloneCleanly(0);
      }
    });
    const server = createStandaloneServer({
      safetyRemotePollMs: 30_000,
      onUpdated: shouldAutoExitStandaloneOnUpdate(process.env, { wantsPopout })
        ? scheduleStandaloneUpdatedRestart
        : null,
      watchdogOptions: {
        keepaliveSendFn: ({ conversationId, message }) => sendSidecarKeepaliveMessage(conversationId, message)
      }
    });
    standaloneServer = server;
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      const baseUrl = `http://127.0.0.1:${boundPort}`;
      console.log(`[agy-dart dashboard] standalone server listening at ${baseUrl}`);
      void defaultQuotaCoordinator.triggerStartup();
      if (wantsPopout && boundPort > 0) {
        let cliShuttingDown = false;
        server.once("close", () => {
          cliShuttingDown = true;
        });
        process.once("SIGTERM", () => {
          cliShuttingDown = true;
        });
        process.once("SIGINT", () => {
          cliShuttingDown = true;
        });
        const popoutUrl = `${baseUrl}/?popout=1`;
        const cliLang = resolvePopoutLiveLang({ env: process.env });
        const cliTheme = resolvePopoutLiveTheme();
        const cliPalette = resolvePopoutLivePalette();
        const cliBaseOpts = {
          focusExisting: false,
          alwaysOnTop: wantsPin && (process.platform === "win32" || process.platform === "darwin"),
          apiToken: typeof server._agyDartCsrfToken === "string" ? server._agyDartCsrfToken : "",
          theme: cliTheme,
          palette: cliPalette,
          lang: cliLang,
          parentPid: process.pid,
          expectedVersion: readLocalVersion() || getPackageVersion(),
          preferredBrowser,
          env: process.env,
          platform: process.platform,
          arch: process.arch
        };
        const onCliEarlyCrashFallback = createIslandEarlyCrashFallback({
          url: popoutUrl,
          openOpts: {
            ...cliBaseOpts,
            showQuota: resolvePopoutShowQuota(),
            hostOnly: resolvePopoutHostOnly(),
            autoLaunch: resolvePopoutAutoLaunch({ env: process.env })
          },
          isShuttingDown: () => cliShuttingDown || _sidecarShuttingDown
        });
        const runCliOpen = openPopoutCompanionWindow(popoutUrl, {
          ...cliBaseOpts,
          showQuota: resolvePopoutShowQuota(),
          hostOnly: resolvePopoutHostOnly(),
          autoLaunch: resolvePopoutAutoLaunch({ env: process.env }),
          onIslandSpawned: (child, spec) =>
            attachIslandChild(child, spec, {
              onEarlyCrashFallback:
                spec?.browser === "native-island-win" || spec?.browser === "macos-wkwebview"
                  ? onCliEarlyCrashFallback
                  : null
            })
        }).then((res) => {
          if (res?.ok && typeof res.alwaysOnTop === "boolean") {
            _popoutAlwaysOnTop = res.alwaysOnTop;
            _popoutSupportsPin = res.alwaysOnTopSupported;
            if (typeof res.mode === "string") _popoutMode = res.mode;
            if (typeof res.browser === "string") _popoutBrowser = res.browser;
            if (
              res.mode === "island" &&
              res.browser !== "native-island-win" &&
              !res.suppressedInTest &&
              process.platform === "win32" &&
              process.arch === "x64"
            ) {
              scheduleNativeIslandBinaryWarmup({
                env: process.env,
                platform: process.platform,
                arch: process.arch,
                lang: cliLang,
                isShuttingDown: () => cliShuttingDown || _sidecarShuttingDown
              });
            }
          } else if (res?.ok === false) {
            console.error(`[agy-dart dashboard] Could not open companion window: ${res.error}`);
          }
          return res;
        });
        _popoutOpenPromise = runCliOpen;
        void runCliOpen.finally(() => {
          if (_popoutOpenPromise === runCliOpen) {
            _popoutOpenPromise = null;
          }
        });
      }
    });
  }
}

export function registerSidecarRoutes(
  app,
  {
    versionChecker = null,
    pluginUpdater = null,
    quotaCoordinator = null,
    onUpdated = null,
    onAutoInstallEnabled = null,
    safetyAuditOptions = null,
    popoutOptions = null,
    ResponseCtor = null
  } = {}
) {
  const activeQuota = quotaCoordinator || defaultQuotaCoordinator;
  ensureSidecarEventLoopMonitor();
  const makeBadRequest = (msg, status = 400) => {
    const code = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 400;
    const body = { ok: false, status: code, error: msg };
    if (typeof ResponseCtor === "function") {
      return new ResponseCtor(JSON.stringify(body), {
        contentType: "application/json",
        status: code
      });
    }
    return body;
  };
  const normalizeSidecarBody = (raw) => {
    if (raw === undefined) return {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return raw;
  };

  // ALL /api/* routes are POST-only in SidecarApp mode because sidecar_sdk only enforces
  // X-Sidecar-Token validation for non-GET requests (blocks unauthenticated GET / DNS-rebinding reads).
  app.api("/api/stats", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    return getStatsPayload(data, app.config?.conversationId, { quotaCoordinator: activeQuota });
  }, "POST");
  app.api("/api/doctor", (rawData) => {
    if (rawData !== undefined && normalizeSidecarBody(rawData) === null) {
      return makeBadRequest("Request body must be a JSON object");
    }
    return getDoctorPayload();
  }, "POST");
  app.api("/api/resume", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    return getResumePayload(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/source-chunks", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["sourceId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return getSourceChunksPayload(data);
  }, "POST");
  const cacheDiagHandler = (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId", "cwd"]);
    if (!check.ok) return makeBadRequest(check.error);
    for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    return getCacheDiagPayload(data, app.config?.conversationId);
  };
  app.api("/api/cache-diag", cacheDiagHandler, "POST");
  app.api("/api/kv", cacheDiagHandler, "POST");
  app.api("/api/handoff", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "stallConversationId", "sessionId", "cwd"]);
    if (!check.ok) return makeBadRequest(check.error);
    for (const bf of ["fromSidecarHost", "conversationConfirmed", "includeSafety", "includeHandoffPrompt"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    const modeCheck = validateHandoffMode(data.mode, { allowAgent: true });
    if (!modeCheck.ok) return makeBadRequest(modeCheck.error);
    return getHandoffPayload({ ...data, mode: modeCheck.mode }, app.config?.conversationId, safetyAuditOptions, {
      allowHandoffPrompt: true
    });
  }, "POST");
  app.api("/api/search", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const searchCheck = validateAndNormalizeSearchInput(data);
    if (!searchCheck.ok) return makeBadRequest(searchCheck.error);
    const fieldCheck = validateStringFields(data, ["sourceId", "conversationId", "sessionId", "scope"]);
    if (!fieldCheck.ok) return makeBadRequest(fieldCheck.error);
    return handleSearchPayload(data, searchCheck.queries, app.config?.conversationId);
  }, "POST");
  app.api("/api/cutoff", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    const res = handleCutoffMutation(data, app.config?.conversationId);
    if (res.ok === false) return makeBadRequest(res.error, res.status || 400);
    return res;
  }, "POST");
  app.api("/api/exemptions", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId", "action", "category", "ext"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handleExemptionsMutation(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/toggle-active", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handleToggleActiveMutation(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/paused", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handleToggleActiveMutation(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/purge", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handlePurgeMutation(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/maintenance", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = handleMaintenanceMutation(data);
    if (res && res.ok === false) {
      const code = Number.isInteger(res.status) && res.status >= 400 && res.status <= 599 ? res.status : 500;
      if (typeof ResponseCtor === "function") {
        return new ResponseCtor(JSON.stringify(res), {
          contentType: "application/json",
          status: code
        });
      }
      return { ...res, status: code };
    }
    return res;
  }, "POST");
  app.api("/api/cli-filter", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handleFeatureToggleMutation(true, data, app.config?.conversationId);
  }, "POST");
  app.api("/api/read-dedup", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    return handleFeatureToggleMutation(false, data, app.config?.conversationId);
  }, "POST");
  app.api("/api/watchdog", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId"]);
    if (!check.ok) return makeBadRequest(check.error);
    for (const bf of ["fromSidecarHost", "conversationConfirmed", "hostFocusEvent"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    return getWatchdogPayload(data, app.config?.conversationId);
  }, "POST");
  app.api("/api/safety-audit", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    for (const bf of ["forceRefresh", "includeMarkdown", "setDesktopNotify"]) {
      const bCheck = validateOptionalBooleanField(data, bf);
      if (!bCheck.ok) return makeBadRequest(bCheck.error);
    }
    return getSafetyAuditPayload(data, safetyAuditOptions);
  }, "POST");
  app.api("/api/watchdog/action", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["scope", "conversationId", "sessionId", "action", "jumpId"]);
    if (!check.ok) return makeBadRequest(check.error);
    const res = handleWatchdogActionMutation(data, app.config?.conversationId);
    if (res.ok === false) return makeBadRequest(res.error, res.status || 400);
    return res;
  }, "POST");
  app.api("/api/remote-notify", async (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const check = validateStringFields(data, ["action", "channel", "url", "token", "target"]);
    if (!check.ok) return makeBadRequest(check.error);
    const res = await handleRemoteNotifyMutation(data);
    if (res.ok === false && Number.isInteger(res.status) && res.status >= 400) {
      return makeBadRequest(res.error, res.status);
    }
    return res;
  }, "POST");
  app.api("/api/star-prompt", (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = handleStarPromptMutation(data);
    if (res.ok === false) return makeBadRequest(res.error, res.status || 400);
    return res;
  }, "POST");
  app.api(POPOUT_ROUTE, async (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = await handlePopoutMutation(data, {
      resolveUrl: () =>
        ensurePopoutCompanionServer({
          versionChecker,
          pluginUpdater,
          quotaCoordinator: activeQuota,
          onUpdated,
          onAutoInstallEnabled,
          safetyAuditOptions,
          popoutOptions
        }),
      ...(popoutOptions || {})
    });
    if (res.ok === false && Number.isInteger(res.status) && res.status >= 400) {
      return makeBadRequest(res.error, res.status);
    }
    return res;
  }, "POST");
  app.api(VERSION_ROUTE, async (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = await handleVersionCheck(data, versionChecker || getDefaultVersionChecker());
    if (res.ok === false && Number.isInteger(res.status) && res.status >= 400) {
      return makeBadRequest(res.error, res.status);
    }
    return res;
  }, "POST");
  app.api(QUOTA_ROUTE, async (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = await handleQuotaRequest(data, activeQuota);
    if (res.ok === false && Number.isInteger(res.status) && res.status >= 400) {
      return makeBadRequest(res.error, res.status);
    }
    return res;
  }, "POST");
  app.api(AUTO_UPDATE_ROUTE, (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = handleAutoUpdateMutation(data, { onAutoInstallEnabled });
    if (res.ok === false) return makeBadRequest(res.error, res.status || 400);
    return res;
  }, "POST");
  app.api(UPDATE_ROUTE, async (rawData) => {
    const data = normalizeSidecarBody(rawData);
    if (!data) return makeBadRequest("Request body must be a JSON object");
    const res = await handlePluginUpdate(data, pluginUpdater || getDefaultPluginUpdater(), onUpdated);
    if (res.ok === false && Number.isInteger(res.status) && res.status >= 400) {
      return makeBadRequest(res.error, res.status);
    }
    return res;
  }, "POST");
}
