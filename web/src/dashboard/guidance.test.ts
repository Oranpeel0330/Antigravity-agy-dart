// @vitest-environment jsdom
import { h, render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { SearchScope } from '../generated/api-contract';
import { t } from '../shared/i18n';
import { KvCacheBand } from './components/KvCacheBand';
import {
  resolvePanelGuidanceState,
  type GuidanceCacheDiagInput,
  type GuidanceCheckRecordInput,
  type GuidanceCheckStatusInput,
  type GuidanceFailureInput,
  type GuidanceResumeInput,
  type GuidanceSlotInput,
} from './guidance';
import { createDashboardStore, type DashboardStore } from './store';

describe('Dashboard guidance parity (v1.22.4-v1.22.7)', () => {
  let root: HTMLElement | null = null;
  let activeStore: DashboardStore | null = null;

  afterEach(() => {
    activeStore?.stop();
    activeStore = null;
    if (root) {
      render(null, root);
      root.remove();
      root = null;
    }
    localStorage.clear();
  });

  it('Dashboard binds missing error details to the same check, independent of checkpoint order', () => {
    const command = 'npm test';
    const a: GuidanceFailureInput = {
      command,
      checkKey: `cwd:${'a'.repeat(32)}:test:pkg-test:*`,
      exitCode: 2,
      failureExcerpt: 'Error: FAIL_A',
    };
    const b: GuidanceFailureInput = {
      ...a,
      checkKey: `cwd:${'b'.repeat(32)}:test:pkg-test:*`,
      failureExcerpt: 'Error: FAIL_B',
    };
    const live: GuidanceCheckRecordInput = {
      outcome: 'fail',
      command,
      checkKey: b.checkKey,
      exitCode: 2,
      errorExcerpt: '',
    };

    const resolve = (failures: GuidanceFailureInput[], current: GuidanceCheckRecordInput = live) => {
      const kv: GuidanceCacheDiagInput = {
        checkStatus: {
          hasConfirmedResult: true,
          latestCheck: current,
          latestRealFailure: current,
        },
      };
      const resume: GuidanceResumeInput = {
        sessionCheckpoint: {
          lastTest: { ok: true, unresolvedFailures: failures },
        },
      };
      return resolvePanelGuidanceState({
        kv,
        resume,
        scope: 'conversation',
        isConfirmed: true,
        locale: 'en',
      }).errorDetail;
    };

    expect(resolve([a, b])?.errorExcerpt).toBe('Error: FAIL_B');
    expect(resolve([b, a])?.errorExcerpt).toBe('Error: FAIL_B');
    expect(resolve([a])?.errorExcerpt).toBe('');
    expect(resolve([b], { ...live, command: 'npm run other' })?.errorExcerpt).toBe('');
    expect(resolve([b], { ...live, exitCode: 3 })?.errorExcerpt).toBe('');
    expect(resolve([b], { ...live, exitCode: null })?.errorExcerpt).toBe('');
    expect(
      resolve([{ ...b, at: '2026-12-10T00:00:00Z' }], { ...live, at: '2026-12-11T00:00:00Z' })
        ?.errorExcerpt
    ).toBe('');
    expect(resolve([b], { ...live, missingDetails: true })?.errorExcerpt).toBe('');
    expect(resolve([b], { ...live, firstErrorLine: 'Error: current' })?.errorExcerpt).toBe('');
    expect(resolve([{ ...b, checkKey: '' }], { ...live, checkKey: '' })?.errorExcerpt).toBe('');
  });

  it('tail-sampled guidance keeps earlier checkpoint failures without masking newer results', () => {
    const command = 'node --test b.test.js';
    const passStatus: GuidanceCheckStatusInput = {
      hasConfirmedResult: true,
      latestCheck: {
        outcome: 'pass',
        kind: 'test',
        checkKey: '',
        name: command,
        command,
        exitCode: 0,
        firstErrorLine: '',
        errorExcerpt: '',
        missingDetails: false,
        missingFailureCount: 0,
        seq: 1,
      },
      latestRealFailure: null,
      unresolvedFailures: [],
    };
    const a: GuidanceFailureInput = {
      command: 'node --test a.test.js',
      exitCode: 1,
      failureExcerpt: 'Error: FAILED_A',
    };
    const saved: GuidanceResumeInput = {
      sessionCheckpoint: {
        lastTest: { ok: true, command, unresolvedFailures: [a] },
      },
    };

    const resolve = (
      resume: GuidanceResumeInput,
      status: GuidanceCheckStatusInput = passStatus,
      mode: 'tail' | 'stream_full' = 'tail',
      scope: SearchScope = 'conversation'
    ) =>
      resolvePanelGuidanceState({
        kv: {
          transcriptFound: true,
          turnsWithUsage: 1,
          checkStatus: status,
          transcriptSampling: {
            mode,
            isTailSampled: mode === 'tail',
            sourceBytes: 1024,
            retainedSteps: 2,
            droppedSteps: mode === 'tail' ? 10 : 0,
          },
        },
        resume,
        scope,
        isConfirmed: true,
        locale: 'en',
      });

    const tailWithPrior = resolve(saved);
    expect(tailWithPrior.kind).toBe('fail');
    expect(tailWithPrior.errorDetail?.errorExcerpt).toBe('Error: FAILED_A');

    expect(resolve(saved, passStatus, 'stream_full').kind).toBe('pass');
    expect(resolve({ sessionCheckpoint: { lastTest: { ok: true, command } } }).kind).toBe('pass');

    const current: GuidanceCheckRecordInput = {
      outcome: 'fail',
      command,
      errorExcerpt: 'Error: FAILED_B',
    };
    expect(
      resolve(saved, {
        hasConfirmedResult: true,
        latestCheck: current,
        latestRealFailure: current,
        unresolvedFailures: [current],
      }).errorDetail?.errorExcerpt
    ).toBe('Error: FAILED_B');

    const timeout = resolve(saved, {
      hasConfirmedResult: true,
      latestCheck: { outcome: 'timeout', command },
    });
    expect(timeout.kind).toBe('timeout');
    expect(timeout.errorIsPrevious).toBe(true);
    expect(timeout.errorDetail?.errorExcerpt).toBe('Error: FAILED_A');

    expect(resolve(saved, passStatus, 'tail', 'app').errorDetail).toBeNull();
  });

  it('Dashboard keeps an unknown exit code unknown after a batch retry and renders without exit badge', () => {
    const failure: GuidanceFailureInput = {
      command: 'npm test',
      exitCode: null,
      failureExcerpt: 'spawn error',
    };
    const slots: GuidanceSlotInput[] = [
      { ...failure, ok: false },
      { ok: true, unresolvedFailures: [failure] },
    ];
    for (const lastTest of slots) {
      const detail = resolvePanelGuidanceState({
        kv: null,
        resume: { sessionCheckpoint: { lastTest } },
        scope: 'conversation',
        isConfirmed: true,
        locale: 'en',
      }).errorDetail;
      expect(detail?.exitCode).toBeNull();
      expect(detail?.errorExcerpt).toBe('spawn error');
    }

    const store = createDashboardStore({ doc: document, storage: localStorage, pollIntervalMs: 60_000 });
    activeStore = store;
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = container;

    const baseState = store.getState();
    const renderBand = (errorIsTimeout: boolean) => {
      render(
        h(KvCacheBand, {
          store,
          state: {
            ...baseState,
            locale: 'en',
            scope: 'conversation',
            errorViewerOpen: true,
            cacheDiag: {
              ok: true,
              sessionId: 'conv-unknown-exit',
              cacheTtlSec: 300,
              estimatedTtlSec: 180,
              watermark: 'ok',
              modelProfile: { windowTokens: 200_000 },
              transcriptFound: true,
              turnsWithUsage: 2,
              checkStatus: errorIsTimeout
                ? {
                    hasConfirmedResult: true,
                    unresolvedCount: 1,
                    checksByKind: {},
                    latestCheck: {
                      outcome: 'timeout',
                      kind: 'test',
                      checkKey: '',
                      name: 'npm test',
                      command: 'npm test',
                      exitCode: null,
                      firstErrorLine: '',
                      errorExcerpt: '',
                      missingDetails: false,
                      missingFailureCount: 0,
                      seq: 2,
                    },
                    latestRealFailure: {
                      outcome: 'fail',
                      kind: 'test',
                      checkKey: '',
                      name: 'npm test',
                      command: 'npm test',
                      exitCode: null,
                      firstErrorLine: '',
                      errorExcerpt: '',
                      missingDetails: false,
                      missingFailureCount: 0,
                      seq: 1,
                    },
                    unresolvedFailures: [],
                  }
                : null,
            },
            resume: {
              ok: true,
              sessionId: 'conv-unknown-exit',
              recentSources: [],
              recentEvents: [],
              sessionCheckpoint: {
                worktree: '',
                modifiedFiles: [],
                modifiedFileCount: 0,
                lastTest: {
                  command: 'npm test',
                  ok: false,
                  outcome: 'fail',
                  exitCode: null,
                  at: '2026-12-12T00:00:00Z',
                },
                lastBuild: null,
              },
            },
          },
        }),
        container
      );
    };

    renderBand(false);
    const viewer = container.querySelector('#kv-error-viewer');
    expect(viewer).not.toBeNull();
    expect(viewer?.textContent).toContain(t('en', 'errorBadgeLatest'));
    expect(viewer?.textContent).not.toContain('exit ');
    expect(container.querySelector('.kv-error-excerpt')?.textContent).toBe(
      t('en', 'errorViewerNoExcerptNoCode')
    );

    renderBand(true);
    expect(container.querySelector('#kv-error-viewer')?.textContent).toContain(
      t('en', 'errorBadgePrevious')
    );
    expect(container.querySelector('#kv-error-viewer')?.textContent).not.toContain('exit ');
  });

  it('renders readable check name instead of cwd checkKey and isolates close button in error header', () => {
    const store = createDashboardStore({ doc: document, storage: localStorage, pollIntervalMs: 60_000 });
    activeStore = store;
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = container;

    const checkKey = 'cwd:281f571d3e56c0a092cfc29a47a8191e:test:node:scripts/release-pipeline.mjs|check|agy-cmd';
    const displayName = 'node scripts/release-pipeline.mjs check agy-cmd --stage pre --allow-dirty';
    const fullPreview =
      '$iso = "E:\\tmp\\agyr1"; Remove-Item -Recurse -Force $iso; ' + displayName;
    const failRec = {
      outcome: 'fail' as const,
      kind: 'test',
      checkKey,
      name: displayName + ' (1.2s)',
      command: fullPreview,
      exitCode: 1,
      firstErrorLine: 'FAIL verify-all.mjs',
      errorExcerpt: '=== agy-cmd v3.1.1 [PRE] => FAIL ===',
      missingDetails: false,
      missingFailureCount: 0,
      files: ['scripts/native/verify-all.mjs'],
      seq: 1,
    };

    render(
      h(KvCacheBand, {
        store,
        state: {
          ...store.getState(),
          locale: 'zh',
          scope: 'conversation',
          errorViewerOpen: true,
          cacheDiag: {
            ok: true,
            sessionId: 'conv-display-fix',
            cacheTtlSec: 300,
            estimatedTtlSec: 180,
            watermark: 'ok',
            modelProfile: { windowTokens: 200_000 },
            transcriptFound: true,
            turnsWithUsage: 3,
            checkStatus: {
              hasConfirmedResult: true,
              unresolvedCount: 1,
              checksByKind: {},
              latestCheck: failRec,
              latestRealFailure: failRec,
              unresolvedFailures: [failRec],
            },
          },
        },
      }),
      container
    );

    const viewer = container.querySelector('#kv-error-viewer');
    expect(viewer).not.toBeNull();
    expect(viewer?.textContent).not.toContain('cwd:281f571d');

    const nameBadge = container.querySelector('#kv-error-check-name');
    expect(nameBadge?.textContent).toBe(displayName);
    expect(nameBadge?.getAttribute('title')).toBe(fullPreview);

    const header = container.querySelector('.kv-error-header');
    const metaGroup = header?.querySelector('.kv-error-meta-group');
    const closeBtn = header?.querySelector('#kv-error-close-btn');
    expect(header).not.toBeNull();
    expect(metaGroup).not.toBeNull();
    expect(closeBtn).not.toBeNull();
    expect(metaGroup?.contains(closeBtn as Node)).toBe(false);
    expect(closeBtn?.parentElement).toBe(header);

    const fileBadge = header?.querySelector('.kv-error-file-badge');
    expect(fileBadge?.getAttribute('title')).toBe('scripts/native/verify-all.mjs');
  });

  it('uses summaryHeader when name and command are empty, and prefers non-placeholder slot.name in checkpoint fallback', () => {
    const withSummary = resolvePanelGuidanceState({
      kv: {
        transcriptFound: true,
        turnsWithUsage: 1,
        checkStatus: {
          hasConfirmedResult: true,
          latestCheck: {
            outcome: 'fail',
            kind: 'test',
            name: '',
            command: '',
            summaryHeader: 'Checks: 1/2 passed, 1 failed',
            exitCode: 1,
            errorExcerpt: 'boom',
            missingDetails: false,
            missingFailureCount: 0,
            seq: 1,
          },
          latestRealFailure: null,
          unresolvedFailures: [],
        },
      },
      resume: null,
      scope: 'conversation',
      isConfirmed: true,
      locale: 'en',
    });
    expect(withSummary.errorDetail?.name).toBe('Checks: 1/2 passed, 1 failed');

    const namedSlot = resolvePanelGuidanceState({
      kv: null,
      resume: {
        sessionCheckpoint: {
          lastTest: {
            ok: false,
            name: 'release-check (34280ms)',
            command: '$iso = "E:\\tmp"; npm test',
            exitCode: 1,
            failureExcerpt: 'FAIL',
          },
        },
      },
      scope: 'conversation',
      isConfirmed: true,
      locale: 'en',
    });
    expect(namedSlot.errorDetail?.name).toBe('release-check');

    const placeholderSlot = resolvePanelGuidanceState({
      kv: null,
      resume: {
        sessionCheckpoint: {
          lastTest: {
            ok: true,
            name: 'check-1',
            command: 'npm test',
            exitCode: 0,
          },
        },
      },
      scope: 'conversation',
      isConfirmed: true,
      locale: 'en',
    });
    expect(placeholderSlot.kind).toBe('pass');
    expect(placeholderSlot.text).toContain('npm test');
    expect(placeholderSlot.text).not.toContain('check-1');
  });
});
