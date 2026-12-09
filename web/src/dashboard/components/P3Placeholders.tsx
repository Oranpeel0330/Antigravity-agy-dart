import type { JSX } from 'preact';
import { t } from '../../shared/i18n';
import type { DashboardState } from '../store';

interface P3PlaceholdersProps {
  state: DashboardState;
}

export function P3Placeholders({ state }: P3PlaceholdersProps): JSX.Element {
  const { locale } = state;
  const healthy =
    Boolean(state.doctor?.ok) && state.doctor?.doctor?.integrity === 'ok';

  return (
    <>
      <section
        id="watchdog-card"
        data-band="watchdog"
        class="card p3-placeholder-card"
        data-popout-hide="true"
      >
        <div class="card-head">
          <div class="card-title-group">
            <h2 class="card-title">{t(locale, 'wdCardTitle')}</h2>
            <span class="badge">
              {state.watchdog?.sessions?.length ?? 0} sessions
            </span>
          </div>
          <span class="p3-placeholder-note">{t(locale, 'p3PlaceholderNote')}</span>
        </div>
      </section>

      <section
        id="search-inspector-card"
        data-band="search"
        class="card p3-placeholder-card"
        data-popout-hide="true"
      >
        <div class="card-head">
          <h2 class="card-title">{t(locale, 'searchTitle')}</h2>
          <span class="p3-placeholder-note">{t(locale, 'p3PlaceholderNote')}</span>
        </div>
      </section>

      <details
        id="exempt-accordion"
        data-band="exempt"
        class="card p3-placeholder-card"
        data-popout-hide="true"
      >
        <summary class="accordion-summary">
          <h2 class="card-title">{t(locale, 'exemptTitle')}</h2>
          <span class="p3-placeholder-note">{t(locale, 'p3PlaceholderNote')}</span>
        </summary>
      </details>

      <details
        id="gates-health-accordion"
        data-band="health"
        class="card p3-placeholder-card"
        data-popout-hide="true"
      >
        <summary class="accordion-summary">
          <div class="card-title-group">
            <h2 class="card-title">{t(locale, 'gatesHealthTitle')}</h2>
            <span
              id="doctor-status"
              class={`badge ${healthy ? 'is-ok' : state.doctor ? 'is-danger' : ''}`}
            >
              {state.doctor
                ? t(locale, healthy ? 'statusHealthy' : 'diagCheckFailed')
                : '--'}
            </span>
          </div>
          <span class="p3-placeholder-note">{t(locale, 'p3PlaceholderNote')}</span>
        </summary>
      </details>
    </>
  );
}
