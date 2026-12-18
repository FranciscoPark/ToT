import { useEffect, useRef, useState } from 'react';
import {
  ATTACK_TABLE,
  B2B_BONUS,
  comboBonus,
  GARBAGE_CAP_PER_LOCK,
  MAX_LEVEL,
  RECONNECT_GRACE_MS,
  SUDDEN_DEATH_START_MS,
  SUDDEN_DEATH_STEP_MS,
  TSPIN_MINI_TABLE,
  TSPIN_TABLE,
} from '../../shared/index.ts';
import { type MessageKey, useI18n } from '../i18n/index.ts';
import { type GameKey, loadHandling } from '../settings/handling.ts';
import { GAME_KEYS, keyLabel } from './handlingForm.ts';
import './lobby.css';

/** Combo rows for the table, read from the engine: [first n, last n or null, bonus]. */
export function comboRows(): [number, number | null, number][] {
  const rows: [number, number | null, number][] = [];
  for (let n = 2; n <= 6; n++) {
    const b = comboBonus(n);
    const last = rows[rows.length - 1];
    if (last && last[2] === b) last[1] = n;
    else rows.push([n, null, b]);
  }
  const last = rows[rows.length - 1];
  last[1] = null;
  return rows;
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String((ms % 60000) / 1000).padStart(2, '0')}`;

/** A button that opens the how-to-play dialog: goal, controls (your own keys), the attack table, defence. */
export function HowToPlayButton({ className = 'lb-btn ghost' }: { className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} data-testid="howto-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('help.open')}
      </button>
      {open && <HowToPlayDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function HowToPlayDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const keys = loadHandling().keys;
  const keyText = (a: GameKey) => keys[a].map(keyLabel).join(' / ');

  // Esc closes, Tab stays inside the dialog, focus returns to whatever opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab') {
        const f = boxRef.current?.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])');
        if (!f || f.length === 0) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
  }, [onClose]);

  const rows = comboRows();
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} className="dialog howto" role="dialog" aria-modal="true" aria-labelledby="howto-title" data-testid="howto">
        <header className="dialog-head">
          <h2 id="howto-title">{t('help.title')}</h2>
          <button ref={closeRef} type="button" className="lb-btn ghost small" data-testid="howto-close" onClick={onClose}>
            {t('help.close')}
          </button>
        </header>

        <p>{t('help.goal')}</p>

        <section aria-labelledby="h-controls">
          <h3 id="h-controls">{t('help.controls')}</h3>
          <h4 className="muted hint">{t('help.keysTitle')}</h4>
          <dl className="keys-table">
            {GAME_KEYS.map((a) => (
              <div key={a}>
                <dt>{t(`settings.key.${a}` as MessageKey)}</dt>
                <dd>
                  <kbd>{keyText(a)}</kbd>
                </dd>
              </div>
            ))}
            <div>
              <dt>{t('help.target')}</dt>
              <dd>
                <kbd>1 – 5</kbd>
              </dd>
            </div>
            <div>
              <dt>{t('help.targetRandom')}</dt>
              <dd>
                <kbd>0</kbd>
              </dd>
            </div>
            <div>
              <dt>{t('help.targetRetaliate')}</dt>
              <dd>
                <kbd>9</kbd>
              </dd>
            </div>
          </dl>
          <p className="muted hint">{t('help.controlsNote')}</p>
          <h4 data-testid="howto-touch">{t('help.touchTitle')}</h4>
          <ul className="bullets">
            <li>{t('help.touchMove')}</li>
            <li>{t('help.touchActs')}</li>
            <li>{t('help.touchDrop')}</li>
            <li>{t('help.touchTarget')}</li>
          </ul>
          <p className="muted hint">{t('help.touchNote')}</p>
        </section>

        <section aria-labelledby="h-attack">
          <h3 id="h-attack">{t('help.attack')}</h3>
          <table className="attack-table" data-testid="attack-table">
            <thead>
              <tr>
                <th scope="col">{t('help.cleared')}</th>
                <th scope="col" className="num">
                  {t('help.sent')}
                </th>
              </tr>
            </thead>
            <tbody>
              {ATTACK_TABLE.map((sent, i) =>
                i === 0 ? null : (
                  <tr key={i}>
                    <td>{t('help.lines', { n: i })}</td>
                    <td className="num">{sent}</td>
                  </tr>
                ),
              )}
              {rows.map(([from, to, bonus]) => (
                <tr key={`c${from}`}>
                  <td>{t('help.combo', { range: to === null ? `${from}+` : from === to ? `${from}` : `${from}–${to}` })}</td>
                  <td className="num">+{bonus}</td>
                </tr>
              ))}
              <tr>
                <td>{t('help.b2b')}</td>
                <td className="num">+{B2B_BONUS}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted hint">
            {t('help.tspin', {
              single: TSPIN_TABLE[1],
              double: TSPIN_TABLE[2],
              triple: TSPIN_TABLE[3],
              mini1: TSPIN_MINI_TABLE[1],
              mini2: TSPIN_MINI_TABLE[2],
            })}
          </p>
        </section>

        <section aria-labelledby="h-defence">
          <h3 id="h-defence">{t('help.defence')}</h3>
          <ul className="bullets">
            <li>{t('help.defence1', { cap: GARBAGE_CAP_PER_LOCK })}</li>
            <li>{t('help.defence2')}</li>
            <li>{t('help.targeting')}</li>
            <li>{t('help.sudden', { start: mmss(SUDDEN_DEATH_START_MS), step: SUDDEN_DEATH_STEP_MS / 1000, max: MAX_LEVEL })}</li>
            <li>{t('help.handicap')}</li>
            <li>{t('help.reconnect', { seconds: RECONNECT_GRACE_MS / 1000 })}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
