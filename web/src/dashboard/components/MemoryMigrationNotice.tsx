import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { MemoryMigration } from '../../generated/api-contract';
import { t, type Locale } from '../../shared/i18n';
import type { DashboardStore } from '../store';

interface Props {
  plan: MemoryMigration;
  locale: Locale;
  store: DashboardStore;
}

export function MemoryMigrationNotice({ plan, locale, store }: Props): JSX.Element {
  const [status, setStatus] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  async function migrate(): Promise<void> {
    if (plan.blocked || status === 'busy') return;
    setStatus('busy');
    setStatus((await store.migrateMemory(plan)) ? 'done' : 'error');
  }

  return (
    <section id="memory-migration" class="card" data-popout-hide="true" aria-labelledby="memory-title">
      <h2 id="memory-title" class="card-title">{t(locale, 'memoryMigrationTitle')}</h2>
      <div><span class="muted-note">{t(locale, 'memoryMigrationSource')}</span> {plan.source}</div>
      <div><span class="muted-note">{t(locale, 'memoryMigrationDestination')}</span> {plan.destination}</div>
      {status === 'done' ? (
        <div role="status">{t(locale, 'memoryMigrationDone')}</div>
      ) : plan.blocked ? (
        <div role="alert">{t(locale, 'memoryMigrationBlocked')}</div>
      ) : (
        <>
          <div>{t(locale, 'memoryMigrationBackup')}</div>
          {status === 'error' && <div role="alert">{t(locale, 'memoryMigrationError')}</div>}
          <button type="button" class="btn btn-primary" onClick={migrate} disabled={status === 'busy'}>
            {t(locale, status === 'busy' ? 'memoryMigrationBusy' : 'memoryMigrationAction')}
          </button>
        </>
      )}
    </section>
  );
}
