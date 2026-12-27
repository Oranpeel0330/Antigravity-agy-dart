import type { ApiClient } from '../shared/api-client';
import { t } from '../shared/i18n';
import {
  WARM_MIN_CTX_KEY,
  type DashboardState,
} from './store-types';

export interface ExemptionsAndGatesDeps {
  getState: () => DashboardState;
  patch: (partial: Partial<DashboardState>) => void;
  api: ApiClient;
  storage: Storage | null;
  getSessionId: () => string;
  onRefresh: () => Promise<void>;
}

export function createExemptionsAndGatesActions(deps: ExemptionsAndGatesDeps): {
  setWarmMinCtxPct: (pct: number) => void;
  setCutoffBytes: (bytes: number) => Promise<void>;
  toggleExemptCategory: (categoryId: string) => Promise<void>;
  addCustomExemption: (rawExt: string) => Promise<boolean>;
  removeCustomExemption: (ext: string) => Promise<void>;
  resetExemptions: () => Promise<void>;
  toggleCliFilter: () => Promise<void>;
  toggleReadDedup: () => Promise<void>;
  runMaintenance: (action: 'optimize' | 'vacuum') => Promise<void>;
} {
  const { getState, patch, api, storage, getSessionId, onRefresh } = deps;
  const target = () => ({ scope: getState().scope, conversationId: getSessionId() });
  // A response can arrive after a manual or automatic session switch.
  async function save(change: (scope: ReturnType<typeof target>) => Promise<Partial<DashboardState>>) {
    const scope = target();
    const current = () => scope.scope === getState().scope && scope.conversationId === getSessionId();
    try {
      const values = await change(scope);
      if (!current()) return false;
      patch({ ...values, exemptError: '' });
      return true;
    } catch (err) {
      if (current()) patch({ exemptError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }
  function exemption(action: string, ext = '') {
    return save(async scope => {
      const result = await api.request('/api/exemptions', { action, ext, ...scope });
      return { customExtensions: result.exemptions ?? [], activeCategories: result.activeCategories ?? [] };
    });
  }
  return {
    // Band 4: Exempt File Types & Cutoff
    setWarmMinCtxPct: (pct) => {
      const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : 15;
      try {
        storage?.setItem(WARM_MIN_CTX_KEY, String(clamped));
      } catch {
        // ignore
      }
      patch({ warmMinCtxPct: clamped });
    },
    setCutoffBytes: async (bytes) => {
      await save(async scope => {
        const res = await api.request('/api/cutoff', { ...scope, cutoffBytes: Math.max(0, Math.round(bytes)) });
        return { cutoffBytes: res.cutoffBytes };
      });
    },
    toggleExemptCategory: async (categoryId) => { await exemption('toggleCategory', categoryId); },
    addCustomExemption: async (rawExt) => {
      const clean = rawExt.trim().replace(/^\*\./, '.');
      if (!/^\.?[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(clean)) {
        patch({ exemptError: t(getState().locale, 'invalidExtFmt') });
        return false;
      }
      return exemption('add', clean);
    },
    removeCustomExemption: async (ext) => { await exemption('remove', ext); },
    resetExemptions: async () => { await exemption('reset'); },

    // Band 5: Lifecycle Gates & Engine Health
    toggleCliFilter: async () => {
      await save(async scope => {
        const res = await api.request('/api/cli-filter', { enabled: !getState().cliFilterEnabled, ...scope });
        return { cliFilterEnabled: res.enabled };
      });
    },
    toggleReadDedup: async () => {
      await save(async scope => {
        const res = await api.request('/api/read-dedup', { enabled: !getState().readDedupEnabled, ...scope });
        return { readDedupEnabled: res.enabled };
      });
    },
    runMaintenance: async (action) => {
      patch({ maintenanceStatus: 'running', maintenanceReclaimedBytes: 0 });
      try {
        const res = await api.request('/api/maintenance', { action });
        if ('checkpointStatus' in res) {
          patch({
            maintenanceStatus: res.checkpointStatus === 'busy' ? 'deferred' : 'ok',
          });
        } else {
          patch({ maintenanceStatus: 'ok' });
        }
        await onRefresh();
      } catch {
        patch({ maintenanceStatus: 'error' });
      }
    },
  };
}
