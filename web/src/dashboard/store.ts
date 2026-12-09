import type {
  CacheDiagResponse,
  DoctorResponse,
  HandoffBriefDTO,
  IslandSnapshotResponse,
  QuotaResponse,
  ResumeResponse,
  SafetyAuditResponse,
  SearchScope,
  StatsResponse,
  UILocale,
  UIPalette,
  UIThemeMode,
  VersionResponse,
  WatchdogAction,
  WatchdogResponse,
} from '../generated/api-contract';
import { ApiClient } from '../shared/api-client';
import {
  detectInitialLocale,
  saveLocale,
  t,
  type Locale,
} from '../shared/i18n';
import {
  applyPaletteMode,
  applyThemeMode,
  initThemeSync,
  resolveEffectiveTheme,
  syncThemeColorMeta,
} from '../shared/theme';
import {
  copyTextToClipboard,
  readMetaVersion,
} from './format';
import {
  buildCompactCommand,
  buildSemanticHandoffPrompt,
  persistHandoffGreetingPref,
  readStoredHandoffGreetingPref,
  sanitizeHandoffGreetingCustom,
  type HandoffGreetingMode,
  type HandoffGreetingPref,
} from './handoff-prompt';

export type EffectiveTheme = 'light' | 'mocha';
export type UpdateSourceMode = 'auto' | 'official' | 'cn';

export type SectionId =
  | 'kv-cache-card'
  | 'safety-audit-card'
  | 'watchdog-card'
  | 'savings-breakdown-card'
  | 'search-inspector-card'
  | 'exempt-accordion'
  | 'gates-health-accordion';

export interface DashboardState {
  version: string;
  locale: Locale;
  themeMode: UIThemeMode;
  palette: UIPalette;
  effectiveTheme: EffectiveTheme;
  scope: SearchScope;
  autoFollow: boolean;
  lockedConversationId: string;
  activeSection: SectionId;

  loading: boolean;
  refreshing: boolean;
  disconnected: boolean;
  lastError: string;
  lastUpdatedMs: number;

  stats: StatsResponse | null;
  doctor: DoctorResponse | null;
  cacheDiag: CacheDiagResponse | null;
  watchdog: WatchdogResponse | null;
  resume: ResumeResponse | null;
  safety: SafetyAuditResponse | null;
  quota: QuotaResponse | null;
  island: IslandSnapshotResponse | null;
  versionStatus: VersionResponse | null;

  // Topbar interactive states
  appearanceMenuOpen: boolean;
  updateSourceMenuOpen: boolean;
  keepaliveMenuOpen: boolean;
  updateSource: UpdateSourceMode;
  autoUpdateEnabled: boolean;
  versionChecking: boolean;
  versionInstalling: boolean;
  versionBannerDismissed: boolean;
  quotaRefreshing: boolean;
  quotaStale: boolean;
  quotaFetchedAtMs: number;
  popoutState: 'idle' | 'opening' | 'opened' | 'focused' | 'failed';
  popoutPinned: boolean;
  isPopoutWindow: boolean;

  // Keepalive & Band 1 interactive states
  globalKeepaliveMax: number;
  ttlNotifyEnabled: boolean;
  warmPending: boolean;
  errorViewerOpen: boolean;

  // Handoff drawer state
  handoffOpen: boolean;
  handoffLoading: boolean;
  handoffError: string;
  handoffBrief: HandoffBriefDTO | null;
  handoffGreeting: HandoffGreetingPref;
  handoffCopyStatus: 'brief' | 'prompt' | 'compact' | 'error' | null;

  // Safety audit UI state
  safetyDetailsOpen: boolean;
  safetyRefreshing: boolean;
  safetyBurnAlertEnabled: boolean;
  safetyCopyStatus: 'copied' | 'error' | null;
}

export interface DashboardStoreDeps {
  api?: ApiClient;
  doc?: Document | null;
  storage?: Storage | null;
  pollIntervalMs?: number;
}

const UPDATE_SOURCE_KEY = 'agy-dart-update-source';
const AUTO_UPDATE_KEY = 'agy-dart-auto-update';
const TTL_NOTIFY_KEY = 'agy-dart-ttl-notify';
const SAFETY_BURN_ALERT_KEY = 'agy-dart-safety-burn-alert';

function readBoolPref(storage: Storage | null, key: string, fallback = false): boolean {
  try {
    const raw = storage?.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore storage failures
  }
  return fallback;
}

function writeBoolPref(storage: Storage | null, key: string, val: boolean): void {
  try {
    storage?.setItem(key, val ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

function readUpdateSource(storage: Storage | null): UpdateSourceMode {
  try {
    const raw = storage?.getItem(UPDATE_SOURCE_KEY);
    if (raw === 'official' || raw === 'cn' || raw === 'auto') return raw;
  } catch {
    // ignore storage failures
  }
  return 'auto';
}

export interface DashboardStore {
  getState: () => DashboardState;
  subscribe: (listener: () => void) => () => void;
  start: () => void;
  stop: () => void;
  refreshAll: (manual?: boolean) => Promise<void>;
  setLocale: (locale: Locale) => Promise<void>;
  selectPalette: (palette: UIPalette) => Promise<void>;
  selectThemeMode: (mode: UIThemeMode) => Promise<void>;
  setAppearanceMenuOpen: (open: boolean) => void;
  setUpdateSourceMenuOpen: (open: boolean) => void;
  setKeepaliveMenuOpen: (open: boolean) => void;
  setUpdateSource: (source: UpdateSourceMode) => void;
  toggleAutoUpdate: () => void;
  checkForUpdates: () => Promise<void>;
  dismissVersionBanner: () => void;
  setScope: (scope: SearchScope) => Promise<void>;
  toggleAutoFollow: () => Promise<void>;
  refreshQuota: () => Promise<void>;
  openPopoutWindow: () => Promise<void>;
  togglePopoutPin: () => Promise<void>;
  jumpToSection: (id: SectionId) => void;
  setActiveSection: (id: SectionId) => void;
  setGlobalKeepalive: (maxCount: number) => Promise<void>;
  setTtlKeepalive: (opts: {
    enabled?: boolean;
    maxCount?: number;
    intervalSec?: number;
    followGlobal?: boolean;
    resetCount?: boolean;
  }) => Promise<void>;
  toggleTtlNotify: () => Promise<void>;
  warmCacheNow: () => Promise<void>;
  setErrorViewerOpen: (open: boolean) => void;
  toggleHandoffDrawer: () => Promise<void>;
  closeHandoffDrawer: () => void;
  loadHandoffBrief: () => Promise<void>;
  setHandoffGreetingMode: (mode: HandoffGreetingMode) => void;
  setHandoffGreetingCustom: (custom: string) => void;
  copyHandoffBrief: () => Promise<void>;
  copyHandoffPrompt: () => Promise<void>;
  copyCompactCommand: () => Promise<void>;
  refreshSafetyAudit: () => Promise<void>;
  toggleSafetyDetails: () => void;
  toggleSafetyBurnAlert: () => Promise<void>;
  copySafetyRedactedEvidence: () => Promise<void>;
}

export function createDashboardStore(deps: DashboardStoreDeps = {}): DashboardStore {
  const api = deps.api ?? new ApiClient();
  const doc = deps.doc !== undefined ? deps.doc : typeof document !== 'undefined' ? document : null;
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof localStorage !== 'undefined'
        ? localStorage
        : null;
  const pollIntervalMs = deps.pollIntervalMs ?? 5000;

  const isPopout = doc?.documentElement?.getAttribute('data-popout') === '1';
  const initialLocale = detectInitialLocale({
    search: typeof window !== 'undefined' ? window.location?.search ?? '' : '',
    storage,
  });

  let initialThemeMode: UIThemeMode = 'auto';
  let initialPalette: UIPalette = 'macaron';
  let initialEffective: EffectiveTheme = resolveEffectiveTheme('auto');
  let initialized = false;

  const stopThemeSync = initThemeSync({
    doc,
    storage,
    onChange: ({ themeMode, effectiveTheme, palette }) => {
      initialThemeMode = themeMode;
      initialEffective = effectiveTheme;
      initialPalette = palette;
      if (initialized) {
        if (
          state.themeMode !== themeMode ||
          state.palette !== palette ||
          state.effectiveTheme !== effectiveTheme
        ) {
          patch({ themeMode, palette, effectiveTheme });
        }
      }
    },
  });

  if (doc) {
    const modeAttr = doc.documentElement.getAttribute('data-theme-mode');
    if (modeAttr === 'auto' || modeAttr === 'light' || modeAttr === 'mocha') {
      initialThemeMode = modeAttr;
    }
    const effAttr = doc.documentElement.getAttribute('data-theme');
    if (effAttr === 'light' || effAttr === 'mocha') {
      initialEffective = effAttr;
    }
    const palAttr = doc.documentElement.getAttribute('data-palette');
    if (palAttr) {
      initialPalette = palAttr as UIPalette;
    }
  }

  let state: DashboardState = {
    version: readMetaVersion(doc),
    locale: initialLocale,
    themeMode: initialThemeMode,
    palette: initialPalette,
    effectiveTheme: initialEffective,
    scope: 'conversation',
    autoFollow: true,
    lockedConversationId: '',
    activeSection: 'kv-cache-card',

    loading: true,
    refreshing: false,
    disconnected: false,
    lastError: '',
    lastUpdatedMs: 0,

    stats: null,
    doctor: null,
    cacheDiag: null,
    watchdog: null,
    resume: null,
    safety: null,
    quota: null,
    island: null,
    versionStatus: null,

    appearanceMenuOpen: false,
    updateSourceMenuOpen: false,
    keepaliveMenuOpen: false,
    updateSource: readUpdateSource(storage),
    autoUpdateEnabled: readBoolPref(storage, AUTO_UPDATE_KEY, false),
    versionChecking: false,
    versionInstalling: false,
    versionBannerDismissed: false,
    quotaRefreshing: false,
    quotaStale: false,
    quotaFetchedAtMs: 0,
    popoutState: 'idle',
    popoutPinned: false,
    isPopoutWindow: isPopout,

    globalKeepaliveMax: 0,
    ttlNotifyEnabled: readBoolPref(storage, TTL_NOTIFY_KEY, false),
    warmPending: false,
    errorViewerOpen: false,

    handoffOpen: false,
    handoffLoading: false,
    handoffError: '',
    handoffBrief: null,
    handoffGreeting: readStoredHandoffGreetingPref(storage),
    handoffCopyStatus: null,

    safetyDetailsOpen: false,
    safetyRefreshing: false,
    safetyBurnAlertEnabled: readBoolPref(storage, SAFETY_BURN_ALERT_KEY, false),
    safetyCopyStatus: null,
  };

  if (doc) {
    doc.documentElement.lang = state.locale;
    doc.title = t(state.locale, 'pageTitle');
    syncThemeColorMeta(state.palette, state.effectiveTheme, doc);
  }
  initialized = true;

  const listeners = new Set<() => void>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let streamSub: { stop: () => void } | null = null;
  let started = false;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  function emit(): void {
    for (const fn of listeners) fn();
  }

  function patch(partial: Partial<DashboardState>): void {
    state = { ...state, ...partial };
    emit();
  }

  function currentSessionId(): string {
    if (!state.autoFollow && state.lockedConversationId) {
      return state.lockedConversationId;
    }
    return (
      state.island?.activeConversationId ||
      state.stats?.sessionId ||
      state.cacheDiag?.sessionId ||
      ''
    );
  }

  async function syncAppearanceToBackend(
    themeMode: UIThemeMode,
    palette: UIPalette,
    effectiveTheme: EffectiveTheme,
    locale: UILocale
  ): Promise<void> {
    await Promise.allSettled([
      api.request('/api/watchdog/action', {
        action: 'setUiAppearance',
        themeMode,
        palette,
        effectiveTheme,
      }),
      api.request('/api/popout', {
        action: 'setTheme',
        theme: effectiveTheme,
        palette,
        lang: locale,
      }),
    ]);
  }

  let quotaInFlight = false;

  async function refreshQuotaInBackground(): Promise<void> {
    if (quotaInFlight) return;
    quotaInFlight = true;
    try {
      const res = await api.request('/api/quota');
      patch({
        quota: res,
        quotaStale: false,
        quotaFetchedAtMs: Date.now(),
      });
    } catch {
      // keep existing quota snapshot if background refresh fails
    } finally {
      quotaInFlight = false;
    }
  }

  async function refreshAll(manual = false): Promise<void> {
    if (manual) patch({ refreshing: true });
    const sessionId = currentSessionId();
    const scope = state.scope;

    void refreshQuotaInBackground();

    const statsReq = api.request('/api/stats', {
      scope,
      ...(sessionId ? { sessionId } : {}),
    });
    const doctorReq = api.request('/api/doctor');
    const cacheDiagReq = api.request('/api/cache-diag', sessionId ? { sessionId } : undefined);
    const watchdogReq = api.request('/api/watchdog');
    const resumeReq = api.request('/api/resume', sessionId ? { sessionId } : undefined);
    const safetyReq = api.request('/api/safety-audit');
    const versionReq = api.request('/api/version');

    const [
      statsRes,
      doctorRes,
      cacheDiagRes,
      watchdogRes,
      resumeRes,
      safetyRes,
      versionRes,
    ] = await Promise.allSettled([
      statsReq,
      doctorReq,
      cacheDiagReq,
      watchdogReq,
      resumeReq,
      safetyReq,
      versionReq,
    ]);

    const next: Partial<DashboardState> = {
      loading: false,
      refreshing: false,
    };

    let anySuccess = false;
    let firstErr = '';

    if (statsRes.status === 'fulfilled') {
      next.stats = statsRes.value;
      anySuccess = true;
      if (statsRes.value.version && state.version === '--') {
        next.version = statsRes.value.version.startsWith('v')
          ? statsRes.value.version
          : `v${statsRes.value.version}`;
      }
    } else if (!firstErr) {
      firstErr = statsRes.reason instanceof Error ? statsRes.reason.message : String(statsRes.reason);
    }

    if (doctorRes.status === 'fulfilled') {
      next.doctor = doctorRes.value;
      anySuccess = true;
    } else if (!firstErr) {
      firstErr = doctorRes.reason instanceof Error ? doctorRes.reason.message : String(doctorRes.reason);
    }

    if (cacheDiagRes.status === 'fulfilled') {
      next.cacheDiag = cacheDiagRes.value;
      anySuccess = true;
    }

    if (watchdogRes.status === 'fulfilled') {
      next.watchdog = watchdogRes.value;
      anySuccess = true;
    }

    if (resumeRes.status === 'fulfilled') {
      next.resume = resumeRes.value;
      anySuccess = true;
    }

    if (safetyRes.status === 'fulfilled') {
      next.safety = safetyRes.value;
      anySuccess = true;
    }

    if (versionRes.status === 'fulfilled') {
      next.versionStatus = versionRes.value;
      anySuccess = true;
    }

    if (anySuccess) {
      next.disconnected = false;
      next.lastError = '';
      next.lastUpdatedMs = Date.now();
    } else {
      next.disconnected = true;
      next.lastError = firstErr || t(state.locale, 'disconnected');
    }

    patch(next);
  }

  function startIslandStream(): void {
    streamSub?.stop();
    streamSub = api.connectIslandStream(
      {
        onSnapshot: (snap: IslandSnapshotResponse) => {
          const patchState: Partial<DashboardState> = {
            island: snap,
            loading: false,
            disconnected: false,
            lastUpdatedMs: Date.now(),
          };
          if (typeof snap.autoFollow === 'boolean') {
            patchState.autoFollow = snap.autoFollow;
          }
          if (snap.status?.alwaysOnTop !== undefined) {
            patchState.popoutPinned = Boolean(snap.status.alwaysOnTop);
          }
          if (snap.quota && (!state.quota || ('ok' in state.quota && state.quota.ok))) {
            patchState.quota = { ok: true, quota: snap.quota };
          }
          patch(patchState);
        },
        onError: () => {
          // Non-fatal: polling continues and SidecarApp may not expose island-stream SSE.
        },
      },
      {
        autoFollow: state.autoFollow,
        ...(state.lockedConversationId ? { conversationId: state.lockedConversationId } : {}),
      }
    );
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => {
      if (started) return;
      started = true;
      void refreshAll(false);
      startIslandStream();
      pollTimer = setInterval(() => {
        void refreshAll(false);
      }, pollIntervalMs);
    },
    stop: () => {
      started = false;
      stopThemeSync();
      streamSub?.stop();
      streamSub = null;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (copyResetTimer) {
        clearTimeout(copyResetTimer);
        copyResetTimer = null;
      }
    },
    refreshAll,
    setLocale: async (locale) => {
      saveLocale(locale, storage);
      if (doc) {
        doc.documentElement.lang = locale;
        doc.title = t(locale, 'pageTitle');
      }
      patch({ locale });
      await Promise.allSettled([
        api.request('/api/watchdog/action', { action: 'setUiLang', lang: locale }),
        api.request('/api/popout', {
          action: 'setTheme',
          theme: state.effectiveTheme,
          palette: state.palette,
          lang: locale,
        }),
      ]);
    },
    selectPalette: async (palette) => {
      const applied = applyPaletteMode(palette, { doc, storage, persist: true });
      const effectiveTheme = resolveEffectiveTheme(state.themeMode);
      syncThemeColorMeta(applied, effectiveTheme, doc);
      patch({ palette: applied, effectiveTheme, appearanceMenuOpen: false });
      await syncAppearanceToBackend(state.themeMode, applied, effectiveTheme, state.locale);
    },
    selectThemeMode: async (mode) => {
      const { themeMode, effectiveTheme } = applyThemeMode(mode, { doc, storage, persist: true });
      syncThemeColorMeta(state.palette, effectiveTheme, doc);
      patch({ themeMode, effectiveTheme, appearanceMenuOpen: false });
      await syncAppearanceToBackend(themeMode, state.palette, effectiveTheme, state.locale);
    },
    setAppearanceMenuOpen: (open) => {
      patch({
        appearanceMenuOpen: open,
        updateSourceMenuOpen: open ? false : state.updateSourceMenuOpen,
        keepaliveMenuOpen: open ? false : state.keepaliveMenuOpen,
      });
    },
    setUpdateSourceMenuOpen: (open) => {
      patch({
        updateSourceMenuOpen: open,
        appearanceMenuOpen: open ? false : state.appearanceMenuOpen,
        keepaliveMenuOpen: open ? false : state.keepaliveMenuOpen,
      });
    },
    setKeepaliveMenuOpen: (open) => {
      patch({
        keepaliveMenuOpen: open,
        appearanceMenuOpen: open ? false : state.appearanceMenuOpen,
        updateSourceMenuOpen: open ? false : state.updateSourceMenuOpen,
      });
    },
    setUpdateSource: (source) => {
      try {
        storage?.setItem(UPDATE_SOURCE_KEY, source);
      } catch {
        // ignore storage failures
      }
      patch({ updateSource: source, updateSourceMenuOpen: false });
    },
    toggleAutoUpdate: () => {
      const next = !state.autoUpdateEnabled;
      writeBoolPref(storage, AUTO_UPDATE_KEY, next);
      patch({ autoUpdateEnabled: next });
    },
    checkForUpdates: async () => {
      patch({ versionChecking: true, versionBannerDismissed: false });
      try {
        const res = await api.request('/api/version', { force: true });
        patch({ versionStatus: res, versionChecking: false });
      } catch (err) {
        const msg = err instanceof Error ? err.message : t(state.locale, 'versionCheckFailed');
        patch({
          versionChecking: false,
          versionStatus: {
            ok: false,
            status: 'error',
            currentVersion: state.version,
            reason: 'fetch_failed',
            error: msg,
            state: {
              status: 'error',
              busy: false,
              currentVersion: state.version,
              latestVersion: '',
              lastCheckAt: new Date().toISOString(),
              lastError: msg,
              restartRequired: false,
            },
          },
        });
      }
    },
    dismissVersionBanner: () => {
      patch({ versionBannerDismissed: true });
    },
    setScope: async (scope) => {
      if (state.scope === scope) return;
      patch({ scope });
      await refreshAll(true);
    },
    toggleAutoFollow: async () => {
      const nextFollow = !state.autoFollow;
      const lockId = nextFollow ? '' : currentSessionId();
      patch({ autoFollow: nextFollow, lockedConversationId: lockId });
      startIslandStream();
      await refreshAll(false);
    },
    refreshQuota: async () => {
      patch({ quotaRefreshing: true });
      try {
        const res = await api.request('/api/quota', { refresh: true });
        patch({
          quota: res,
          quotaRefreshing: false,
          quotaStale: false,
          quotaFetchedAtMs: Date.now(),
        });
      } catch {
        patch({ quotaRefreshing: false, quotaStale: true });
      }
    },
    openPopoutWindow: async () => {
      patch({ popoutState: 'opening' });
      try {
        await api.request('/api/popout', { action: 'open' });
        patch({ popoutState: 'opened' });
      } catch {
        patch({ popoutState: 'failed' });
      }
    },
    togglePopoutPin: async () => {
      const nextPin = !state.popoutPinned;
      patch({ popoutPinned: nextPin });
      await Promise.allSettled([
        api.request('/api/popout', { action: 'setAlwaysOnTop', alwaysOnTop: nextPin }),
      ]);
    },
    jumpToSection: (id) => {
      patch({ activeSection: id });
      const el = doc?.getElementById(id);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    setActiveSection: (id) => {
      if (state.activeSection !== id) {
        patch({ activeSection: id });
      }
    },
    setGlobalKeepalive: async (maxCount) => {
      const clamped = Math.max(0, Math.min(20, Math.round(maxCount)));
      patch({ globalKeepaliveMax: clamped });
      await Promise.allSettled([
        api.request('/api/watchdog/action', {
          action: 'setGlobalKeepalive' as WatchdogAction,
          maxCount: clamped,
          enabled: clamped > 0,
        }),
      ]);
    },
    setTtlKeepalive: async (opts) => {
      const convId = currentSessionId();
      await Promise.allSettled([
        api.request('/api/watchdog/action', {
          action: opts.resetCount
            ? 'resetTtlKeepalive'
            : opts.followGlobal
              ? 'resetTtlKeepaliveOverride'
              : 'setTtlKeepalive',
          ...(convId ? { conversationId: convId } : {}),
          ...(opts.enabled !== undefined ? { enabled: opts.enabled } : {}),
          ...(opts.maxCount !== undefined ? { maxCount: opts.maxCount } : {}),
          ...(opts.intervalSec !== undefined ? { intervalSec: opts.intervalSec } : {}),
          ...(opts.followGlobal !== undefined ? { followGlobal: opts.followGlobal } : {}),
          ...(opts.resetCount !== undefined ? { resetCount: opts.resetCount } : {}),
        }),
      ]);
      await refreshAll(false);
    },
    toggleTtlNotify: async () => {
      const next = !state.ttlNotifyEnabled;
      writeBoolPref(storage, TTL_NOTIFY_KEY, next);
      patch({ ttlNotifyEnabled: next });
      await Promise.allSettled([
        api.request('/api/watchdog/action', {
          action: 'setDesktopNotify',
          enabled: next,
        }),
      ]);
    },
    warmCacheNow: async () => {
      const convId = currentSessionId();
      patch({ warmPending: true });
      try {
        await api.request('/api/watchdog/action', {
          action: 'manualKeepalive',
          ...(convId ? { conversationId: convId } : {}),
        });
      } catch {
        // ignore backend refusal if session is idle/busy
      } finally {
        patch({ warmPending: false });
      }
      await refreshAll(false);
    },
    setErrorViewerOpen: (open) => {
      patch({ errorViewerOpen: open });
    },
    toggleHandoffDrawer: async () => {
      if (state.handoffOpen) {
        patch({ handoffOpen: false });
        return;
      }
      patch({ handoffOpen: true });
      const storeApi = state.handoffBrief;
      if (!storeApi) {
        await loadHandoffInternal();
      }
    },
    closeHandoffDrawer: () => {
      patch({ handoffOpen: false });
    },
    loadHandoffBrief: loadHandoffInternal,
    setHandoffGreetingMode: (mode) => {
      const saved = persistHandoffGreetingPref(
        { mode, custom: state.handoffGreeting.custom },
        storage
      );
      patch({ handoffGreeting: saved });
    },
    setHandoffGreetingCustom: (custom) => {
      const cleaned = sanitizeHandoffGreetingCustom(custom);
      const saved = persistHandoffGreetingPref(
        { mode: 'custom', custom: cleaned },
        storage
      );
      patch({ handoffGreeting: saved });
    },
    copyHandoffBrief: async () => {
      const text = state.handoffBrief?.markdown || '';
      const ok = await copyTextToClipboard(text, doc);
      setCopyBadge(ok ? 'brief' : 'error');
    },
    copyHandoffPrompt: async () => {
      if (!state.handoffBrief) return;
      const text = buildSemanticHandoffPrompt(
        state.handoffBrief,
        state.locale,
        state.handoffGreeting
      );
      const ok = await copyTextToClipboard(text, doc);
      setCopyBadge(ok ? 'prompt' : 'error');
    },
    copyCompactCommand: async () => {
      if (!state.handoffBrief) return;
      const text = buildCompactCommand(state.handoffBrief, state.locale);
      const ok = await copyTextToClipboard(text, doc);
      setCopyBadge(ok ? 'compact' : 'error');
    },
    refreshSafetyAudit: async () => {
      patch({ safetyRefreshing: true });
      try {
        const res = await api.request('/api/safety-audit');
        patch({ safety: res, safetyRefreshing: false });
      } catch {
        patch({ safetyRefreshing: false });
      }
    },
    toggleSafetyDetails: () => {
      patch({ safetyDetailsOpen: !state.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const next = !state.safetyBurnAlertEnabled;
      writeBoolPref(storage, SAFETY_BURN_ALERT_KEY, next);
      patch({ safetyBurnAlertEnabled: next });
      await Promise.allSettled([
        api.request('/api/watchdog/action', {
          action: 'setDesktopNotify',
          enabled: next,
        }),
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const audit = state.safety?.audit;
      const payload = {
        status: audit?.status ?? state.safety?.status ?? 'not_detected',
        parseStatus: audit?.parseStatus ?? 'unknown',
        recognizedLines: audit?.recognizedLines ?? 0,
        oversizedLinesSkipped: audit?.oversizedLinesSkipped ?? 0,
        bytesScanned: audit?.bytesScanned ?? 0,
        stage1Total: audit?.stage1Total ?? 0,
        precheckCalls: audit?.precheckCalls ?? 0,
        heavyCalls: audit?.heavyCalls ?? 0,
        heavyCharsTotal: audit?.heavyCharsTotal ?? 0,
        rateLimit429Count: audit?.rateLimit429Count ?? 0,
        fallbackEscalationCount: audit?.fallbackEscalationCount ?? 0,
      };
      const ok = await copyTextToClipboard(JSON.stringify(payload, null, 2), doc);
      patch({ safetyCopyStatus: ok ? 'copied' : 'error' });
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        patch({ safetyCopyStatus: null });
      }, 2200);
    },
  };

  function setCopyBadge(kind: DashboardState['handoffCopyStatus']): void {
    patch({ handoffCopyStatus: kind });
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      patch({ handoffCopyStatus: null });
    }, 2200);
  }

  async function loadHandoffInternal(): Promise<void> {
    const sessionId = currentSessionId();
    patch({ handoffLoading: true, handoffError: '' });
    try {
      const res = await api.request('/api/handoff', {
        ...(sessionId ? { sessionId } : {}),
        mode: 'brief',
      });
      patch({
        handoffLoading: false,
        handoffBrief: res.brief ?? null,
        handoffError: res.brief ? '' : t(state.locale, 'handoffEmpty'),
      });
    } catch (err) {
      patch({
        handoffLoading: false,
        handoffError: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
