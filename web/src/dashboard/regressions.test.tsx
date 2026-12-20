import { h, render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../shared/api-client';
import { App } from './components/App';
import { buildSemanticHandoffPrompt } from './handoff-prompt';
import { createDashboardStore } from './store';

describe('Dashboard contract and security regressions', () => {
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    if (host) {
      render(null, host);
      host.remove();
      host = null;
    }
  });

  it('handles warn watermark, Go safety statuses, Topbar URLs, keepalive hydration/500, and handoff CLI', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);

    const api = new ApiClient({
      fetchImpl: async (input) => {
        const u = String(input);
        if (u === '/api/watchdog/action') {
          return new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500 });
        }
        if (u === '/api/watchdog') {
          return new Response(JSON.stringify({ ok: true, enabled: true, sessions: [] }), { status: 200 });
        }
        if (u === '/api/safety-audit') {
          return new Response(
            JSON.stringify({
              ok: true,
              status: '429_avalanche',
              audit: {
                status: '429_avalanche',
                parseStatus: 'recognized',
                recognizedLines: 10,
                oversizedLinesSkipped: 0,
                bytesScanned: 1024,
                truncatedRestart: false,
                stage1Total: 5,
                precheckCalls: 4,
                heavyCalls: 3,
                heavyCharsTotal: 9000,
                rateLimit429Count: 2,
                fallbackEscalationCount: 1,
                nextCursor: { offset: 1024, size: 1024, modTimeUnix: 1 },
              },
            }),
            { status: 200 }
          );
        }
        if (u === '/api/version') {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'current',
              currentVersion: '2.0.0',
              latestVersion: '1.22.2',
              releaseUrl: 'javascript:alert(1)',
              state: {
                status: 'checked',
                busy: false,
                currentVersion: '2.0.0',
                latestVersion: '1.22.2',
                lastCheckAt: '',
                lastError: '',
                restartRequired: false,
              },
            }),
            { status: 200 }
          );
        }
        if (u.startsWith('/api/island-state')) {
          return new Response(
            JSON.stringify({
              ok: true,
              status: {
                ok: true,
                alwaysOnTop: false,
                alwaysOnTopSupported: false,
                popoutUrl: '',
                windowTitle: 'x',
                showQuota: true,
                hostOnly: true,
                autoLaunch: false,
                prefsSeq: 0,
                focusSeq: 0,
              },
              autoFollow: true,
              activeConversationId: 'c1',
              activeConversationTitle: 'c1',
              activePhase: 'IDLE',
              isBusy: false,
              hasUsage: true,
              contextTokens: 140000,
              windowTokens: 200000,
              contextPct: 70,
              watermark: 'warn',
              ttlRemainingSec: 120,
              ttlMaxSec: 300,
              keepalive: { enabled: false, usedCount: 0, maxCount: 1 },
              quota: {},
              sessions: [],
            }),
            { status: 200 }
          );
        }
        if (u.startsWith('/api/island-stream')) {
          return new Response('', { status: 404 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const store = createDashboardStore({
      api,
      doc: document,
      win: window,
      storage: localStorage,
      pollIntervalMs: 60000,
    });
    render(h(App, { store }), host);
    store.start();
    await new Promise((r) => setTimeout(r, 80));

    expect(document.getElementById('kv-watermark-badge')?.className).toContain('is-warn');
    expect(document.getElementById('safety-status-badge')?.className).toContain('is-danger');
    expect(document.getElementById('github-star-link')?.getAttribute('href')).toBe(
      'https://github.com/zou172866/Antigravity-agy-dart'
    );
    expect(document.getElementById('version-update-banner')).toBeNull();
    expect(store.getState().globalKeepaliveHydrated).toBe(false);

    store.stop();
    render(null, host);
    host.remove();
    host = null;

    // Verify javascript: releaseUrl is stripped even when status === 'update', and HTTP 500 reverts globalKeepaliveMax.
    host = document.createElement('div');
    document.body.appendChild(host);
    const api2 = new ApiClient({
      fetchImpl: async (input) => {
        const u = String(input);
        if (u === '/api/watchdog/action') {
          return new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500 });
        }
        if (u === '/api/watchdog') {
          return new Response(
            JSON.stringify({ ok: true, enabled: true, globalTtlKeepaliveMaxCount: 3, sessions: [] }),
            { status: 200 }
          );
        }
        if (u === '/api/version') {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'update',
              currentVersion: '1.22.2',
              latestVersion: '99.0.0',
              releaseUrl: 'javascript:alert(1)',
              state: {
                status: 'checked',
                busy: false,
                currentVersion: '1.22.2',
                latestVersion: '99.0.0',
                lastCheckAt: '',
                lastError: '',
                restartRequired: false,
              },
            }),
            { status: 200 }
          );
        }
        if (u.startsWith('/api/island-stream')) {
          return new Response('', { status: 404 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const store2 = createDashboardStore({
      api: api2,
      doc: document,
      win: window,
      storage: localStorage,
      pollIntervalMs: 60000,
    });
    render(h(App, { store: store2 }), host);
    store2.start();
    await new Promise((r) => setTimeout(r, 80));

    expect(document.querySelector('#version-update-banner a')).toBeNull();
    expect(store2.getState().globalKeepaliveHydrated).toBe(true);
    expect(store2.getState().globalKeepaliveMax).toBe(3);
    await store2.setGlobalKeepalive(7);
    expect(store2.getState().globalKeepaliveMax).toBe(3);

    store2.stop();

    const prompt = buildSemanticHandoffPrompt(
      {
        sessionId: 'sess-123',
        workspace: '',
        branch: '',
        gitDiffStat: '',
        stallContext: null,
        checkpoint: { worktree: '', modifiedFiles: [], modifiedFileCount: 0, lastTest: null, lastBuild: null },
        recentSources: [],
        userConstraints: [],
        openTasks: [],
        summary: '',
        markdown: '',
        redactedSecrets: 0,
        truncated: false,
      },
      'en',
      { mode: 'none', custom: '' }
    );
    expect(prompt).not.toContain('agy-dart resume');
    expect(prompt).toContain("ctx_resume(sessionId='sess-123')");
  });
});
