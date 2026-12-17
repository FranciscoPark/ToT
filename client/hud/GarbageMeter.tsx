import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import { meterOf } from './model.ts';
import './hud.css';

/**
 * Queued garbage beside the board. The bar is as tall as the 20 visible rows and filled one board row per pending
 * line, with a tick between rows, so "3 lines" reads as exactly 3 rows. The number sits at the top of the fill; above
 * GARBAGE_DANGER the fill is striped, the number gets a frame and a label and it pulses, so danger is not only red.
 */
export function GarbageMeter() {
  const { t } = useI18n();
  const m = meterOf(useStore((s) => s.local.pending));
  return (
    <div className="gm" data-testid="garbage-meter-wrap" data-danger={m.danger} style={{ ['--fill' as string]: m.fill }}>
      <div
        className="garbage-meter"
        role="meter"
        aria-label={t('hud.garbage', { n: m.pending })}
        aria-valuemin={0}
        aria-valuemax={20}
        aria-valuenow={m.pending}
        data-danger={m.danger}
        data-testid="garbage-meter"
        title={t('hud.garbage', { n: m.pending })}
      >
        <span className="gm-ticks" aria-hidden="true" />
        {m.danger && <span className="gm-stripes" aria-hidden="true" />}
      </div>
      {m.pending > 0 && (
        <span className="gm-count" data-testid="garbage-count" aria-hidden="true">
          <span className="gm-n">{m.pending}</span>
          {m.danger && <span className="gm-tag">{t('hud.danger')}</span>}
        </span>
      )}
    </div>
  );
}
