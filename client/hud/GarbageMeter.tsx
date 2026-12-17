import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import { meterOf } from './model.ts';
import './hud.css';

/** Queued garbage on the board's left edge (store.local.pending); red above GARBAGE_DANGER. */
export function GarbageMeter() {
  const { t } = useI18n();
  const m = meterOf(useStore((s) => s.local.pending));
  return (
    <div
      className="garbage-meter"
      role="meter"
      aria-label={t('hud.garbage', { n: m.pending })}
      aria-valuemin={0}
      aria-valuenow={m.pending}
      data-danger={m.danger}
      data-testid="garbage-meter"
      style={{ ['--fill' as string]: m.fill }}
    >
      <span className="garbage-meter-fill" />
      {m.pending > 0 && <span className="garbage-meter-n">{m.pending}</span>}
    </div>
  );
}
