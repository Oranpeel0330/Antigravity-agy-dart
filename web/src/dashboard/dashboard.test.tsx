// @vitest-environment jsdom
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../shared/api-client';
import { ApiClient } from '../shared/api-client';
import { LANG_STORAGE_KEY } from '../shared/i18n';
import { PALETTE_STORAGE_KEY, THEME_STORAGE_KEY } from '../shared/theme';
import { App } from './components/App';
import { HANDOFF_GREETING_STORAGE_KEY } from './handoff-prompt';
import { mountDashboard } from './main';
import { createDashboardStore, type DashboardStore } from './store';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function flushUi(ms = 25): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

interface CallRecord {
  path: string;
  body: unknown;
}

function createMockBackend(recorded: CallRecord[]): FetchLike {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const u = new URL(rawUrl, 'http://127.0.0.1:8765');
    let parsedBody: unknown = null;
    if (typeof init?.body === 'string' && init.body) {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    recorded.push({ path: u.pathname, body: parsedBody });

    switch (u.pathname) {
      case '/api/stats':
        return jsonResp({
          ok: true,
          scope: u.searchParams.get('scope') || 'conversation',
          sessionId: 'sess-p2-1',
          version: '2.5.0',
          stats: {
            sessionId: 'sess-p2-1',
            calls: 14,
            totalRawBytes: 100_000,
            totalReturnedBytes: 25_000,
            keptOutBytes: 75_000,
            savingsPercent: 75,
            tokensKeptOut: 18_750,
            sourcesCount: 6,
            chunksCount: 42,
            breakdown: {},
          },
          featureRoi: {},
          quota: { available: true, status: 'ok', refreshing: false, fetchedAt: Date.now(), stale: false },
          paused: false,
          cliFilter: true,
          readDedup: true,
        });
      case '/api/doctor':
        return jsonResp({
          ok: true,
          version: '2.5.0',
          doctor: {
            dbPath: 'context.db',
            schemaVersion: '10',
            userVersion: 10,
            integrity: 'ok',
            health: {
              dbSizeBytes: 65536,
              walSizeBytes: 4096,
              pageSize: 4096,
              pageCount: 16,
              freelistPages: 0,
              reclaimableBytes: 0,
              reclaimablePct: 0,
              lastVacuumTs: 0,
            },
          },
          config: {},
          configErr: '',
        });
      case '/api/cache-diag':
        return jsonResp({
          ok: true,
          sessionId: 'sess-p2-1',
          cacheTtlSec: 300,
          estimatedTtlSec: 210,
          watermark: 'high',
          modelProfile: { windowTokens: 200_000 },
        });
      case '/api/watchdog':
        return jsonResp({
          ok: true,
          enabled: true,
          sessions: [],
        });
      case '/api/resume':
        return jsonResp({
          ok: true,
          sessionId: 'sess-p2-1',
          sessionCheckpoint: {
            worktree: '/repo',
            modifiedFiles: ['web/src/dashboard/main.tsx'],
            modifiedFileCount: 1,
            lastTest: {
              command: 'go test ./...',
              ok: true,
              outcome: 'pass',
              exitCode: 0,
            },
            lastBuild: null,
          },
          recentSources: [],
          recentEvents: [],
        });
      case '/api/safety-audit':
        return jsonResp({
          ok: true,
          status: 'ok',
          audit: {
            status: 'ok',
            parseStatus: 'ok',
            recognizedLines: 88,
            oversizedLinesSkipped: 0,
            bytesScanned: 16384,
            truncatedRestart: false,
            stage1Total: 12,
            precheckCalls: 420,
            heavyCalls: 2,
            heavyCharsTotal: 40_000,
            rateLimit429Count: 0,
            fallbackEscalationCount: 0,
            nextCursor: { inode: 0, offset: 0, size: 0, modTimeUnix: 0 },
          },
        });
      case '/api/quota':
        return jsonResp({
          ok: true,
          quota: {
            available: true,
            status: 'ok',
            refreshing: false,
            fetchedAt: Date.now(),
            stale: false,
            gemini: {
              fiveHour: {
                id: 'gemini-5h',
                window: '5h',
                remainingFraction: 0.85,
                remainingPct: 85,
                remainingPctExact: 85,
                resetAtMs: Date.now() + 3_600_000,
                level: 'ok',
                disabled: false,
              },
              weekly: {
                id: 'gemini-wk',
                window: 'weekly',
                remainingFraction: 0.92,
                remainingPct: 92,
                remainingPctExact: 92,
                resetAtMs: Date.now() + 86_400_000,
                level: 'ok',
                disabled: false,
              },
            },
          },
        });
      case '/api/version':
        return jsonResp({
          ok: true,
          status: 'up_to_date',
          currentVersion: '2.5.0',
          latestVersion: '2.5.0',
          state: {
            status: 'idle',
            busy: false,
            currentVersion: '2.5.0',
            latestVersion: '2.5.0',
            lastCheckAt: '2026-12-09T00:00:00Z',
            lastError: '',
            restartRequired: false,
          },
        });
      case '/api/island-state':
      case '/api/island-stream': {
        const snap = {
          ok: true,
          status: {
            enabled: true,
            hostOnly: false,
            alwaysOnTop: false,
            theme: 'auto',
            palette: 'macaron',
            lang: 'en',
            showQuota: true,
            autoLaunch: false,
          },
          autoFollow: true,
          activeConversationId: 'sess-p2-1',
          activeConversationTitle: 'Phase P2 Dashboard',
          activePhase: 'IDLE',
          isBusy: false,
          hasUsage: true,
          contextTokens: 96_000,
          windowTokens: 200_000,
          contextPct: 48,
          watermark: 'high',
          ttlRemainingSec: 210,
          ttlMaxSec: 300,
          keepalive: { enabled: true, usedCount: 1, maxCount: 3 },
          quota: { available: true, status: 'ok', refreshing: false, fetchedAt: Date.now(), stale: false },
          sessions: [],
        };
        if (u.pathname === '/api/island-stream') {
          return new Response(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        return jsonResp(snap);
      }
      case '/api/handoff':
        return jsonResp({
          ok: true,
          sessionId: 'sess-p2-1',
          mode: 'brief',
          brief: {
            sessionId: 'sess-p2-1',
            workspace: 'D:/Claude/agy-dart',
            branch: 'feat/typed-ui-rewrite',
            markdown: '# Handoff Snapshot\n- Branch: `feat/typed-ui-rewrite`\n- Status: All checks green',
            summary: 'Phase P2 UI ready',
            truncated: false,
            openTasks: ['Run P2 verify'],
            recentSources: [],
          },
        });
      case '/api/watchdog/action':
      case '/api/popout':
        return jsonResp({ ok: true });
      default:
        return jsonResp({ ok: true });
    }
  });
}

describe('Dashboard v2 Shell & Core Telemetry Bands', () => {
  let root: HTMLElement | null = null;
  let activeStore: DashboardStore | null = null;
  let versionMeta: HTMLMetaElement | null = null;

  afterEach(() => {
    activeStore?.stop();
    activeStore = null;
    if (root) {
      render(null, root);
      root.remove();
      root = null;
    }
    versionMeta?.remove();
    versionMeta = null;
    delete window.apiFetch;
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-theme-mode');
    document.documentElement.removeAttribute('data-palette');
  });

  function setupHarness(): { calls: CallRecord[]; store: DashboardStore; container: HTMLElement } {
    versionMeta = document.createElement('meta');
    versionMeta.name = 'agy-dart-version';
    versionMeta.content = '2.5.0-test';
    document.head.appendChild(versionMeta);

    const calls: CallRecord[] = [];
    const fetchMock = createMockBackend(calls);
    const client = new ApiClient({ fetchImpl: fetchMock, doc: document });
    const store = createDashboardStore({ api: client, doc: document, storage: localStorage, pollIntervalMs: 60_000 });

    const container = document.createElement('div');
    container.id = 'app';
    document.body.appendChild(container);
    root = container;
    activeStore = store;

    render(<App store={store} />, container);
    store.start();

    return { calls, store, container };
  }

  it('exports working bound window.apiFetch when mountDashboard runs', async () => {
    const fetchMock = vi.fn(async () => jsonResp({ ok: true }));
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      root = document.createElement('div');
      document.body.appendChild(root);
      const store = mountDashboard(root);
      activeStore = store;
      expect(typeof window.apiFetch).toBe('function');
      const detached = window.apiFetch!;
      await detached('/api/version', { method: 'GET' });
      expect(fetchMock).toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('mounts topbar version, 7-chip jump strip, toggles language & appearance with backend calls', async () => {
    const { calls } = setupHarness();
    await flushUi();

    expect(document.getElementById('dashboard-version')?.textContent).toBe('v2.5.0-test');
    const jumpChips = document.querySelectorAll('[data-section-jump-strip] [data-nav-target]');
    expect(jumpChips.length).toBe(7);
    expect(jumpChips[0]?.getAttribute('aria-current')).toBe('true');

    // Language toggle zh -> updates DOM, localStorage, and calls backend endpoints
    const zhBtn = document.getElementById('lang-zh-btn') as HTMLButtonElement;
    zhBtn.click();
    await flushUi();
    expect(zhBtn.classList.contains('is-active')).toBe(true);
    expect(document.documentElement.lang).toBe('zh');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('zh');
    expect(
      calls.some(
        (c) =>
          c.path === '/api/watchdog/action' &&
          (c.body as { action?: string; lang?: string })?.action === 'setUiLang' &&
          (c.body as { lang?: string })?.lang === 'zh'
      )
    ).toBe(true);

    // Appearance menu -> select sakura + mocha
    (document.getElementById('appearance-menu-btn') as HTMLButtonElement).click();
    await flushUi(2);
    expect(document.getElementById('appearance-menu')).not.toBeNull();

    (document.getElementById('appearance-palette-sakura') as HTMLButtonElement).click();
    await flushUi();
    expect(document.documentElement.getAttribute('data-palette')).toBe('sakura');
    expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe('sakura');

    (document.getElementById('appearance-menu-btn') as HTMLButtonElement).click();
    await flushUi(2);
    (document.getElementById('appearance-theme-mocha') as HTMLButtonElement).click();
    await flushUi();
    expect(document.documentElement.getAttribute('data-theme')).toBe('mocha');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('mocha');

    expect(
      calls.some(
        (c) =>
          c.path === '/api/watchdog/action' &&
          (c.body as { action?: string; themeMode?: string; palette?: string })?.action ===
            'setUiAppearance' &&
          (c.body as { themeMode?: string })?.themeMode === 'mocha' &&
          (c.body as { palette?: string })?.palette === 'sakura'
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.path === '/api/popout' &&
          (c.body as { action?: string; theme?: string; palette?: string })?.action === 'setTheme' &&
          ((c.body as { theme?: string })?.theme === 'light' ||
            (c.body as { theme?: string })?.theme === 'mocha')
      )
    ).toBe(true);
  });

  it('renders Band 1 KV-cache metrics & toggles Handoff drawer open/load/close', async () => {
    setupHarness();
    await flushUi();

    expect(document.getElementById('kv-ctx-pct')?.textContent).toBe('48%');
    expect(document.getElementById('kv-ctx-tokens')?.textContent).toContain('96k / 200k');

    const drawer = document.getElementById('kv-handoff-drawer')!;
    expect(drawer.classList.contains('hidden')).toBe(true);

    (document.getElementById('kv-handoff-btn') as HTMLButtonElement).click();
    await flushUi();
    expect(drawer.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('kv-handoff-preview')?.textContent).toContain('Handoff Snapshot');

    const greetingSelect = document.getElementById('kv-handoff-greeting') as HTMLSelectElement;
    greetingSelect.value = 'wingman';
    greetingSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi(2);
    expect(localStorage.getItem(HANDOFF_GREETING_STORAGE_KEY)).toContain('wingman');

    (document.getElementById('kv-handoff-close-btn') as HTMLButtonElement).click();
    await flushUi(2);
    expect(drawer.classList.contains('hidden')).toBe(true);
  });

  it('renders Band 1b Safety Audit toggle and Band 2b Savings telemetry', async () => {
    setupHarness();
    await flushUi();

    // Band 1b Safety Audit
    const safetyBody = document.getElementById('safety-details-body')!;
    expect(safetyBody.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('safety-kpi-precheck')?.textContent).toBe('420');
    expect(document.getElementById('safety-kpi-heavy')?.textContent).toBe('2');

    (document.getElementById('safety-details-toggle-btn') as HTMLButtonElement).click();
    await flushUi(2);
    expect(safetyBody.classList.contains('hidden')).toBe(false);

    // Band 2b Savings Breakdown
    expect(document.getElementById('metric-reduction-rate')?.textContent).toBe('75%');
    expect(document.getElementById('metric-tokens-saved')?.textContent).toBe('~19k');
    expect(document.getElementById('metric-data-filtered')?.textContent).toContain('97.7 KB → 24.4 KB');
    expect(document.getElementById('metric-search-chunks')?.textContent).toBe('42');

    // Doctor placeholder health status
    expect(document.getElementById('doctor-status')?.textContent).toBe('HEALTHY');
  });
});
