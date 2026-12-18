import { useMemo } from 'react';
import { useI18n, type T } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
import { TARGET_MODES, type TargetMode } from '../../shared/index.ts';
import { badgeOf, elapsedMs, formatClock, iAmOut, myPlace, stageFor, topBarOf, type BadgeVM } from './model.ts';
import { useTouchUi } from '../play/touchUi.ts';
import { LeaveButton } from './LeaveDialog.tsx';
import { useNow } from './useNow.ts';
import './hud.css';

export function ConnBadge({ b, t }: { b: BadgeVM; t: T }) {
  const text =
    b.kind === 'ok' ? t('hud.ping', { ms: b.rttMs }) : b.kind === 'reconnecting' ? (b.seconds > 0 ? t('conn.reconnecting', { seconds: b.seconds }) : t('conn.heldSeat')) : b.kind === 'lost' ? t('conn.lost') : b.kind === 'connecting' ? t('conn.connecting') : '';
  return (
    <span className="conn-badge" role="status" data-testid="conn-badge" data-kind={b.kind} data-quality={b.kind === 'ok' ? b.quality : undefined}>
      <span className="conn-dot" aria-hidden="true" />
      {text}
    </span>
  );
}

export function ModeSwitch({ modes, mode, t }: { modes: TargetMode[]; mode: TargetMode | null; t: T }) {
  const shown = TARGET_MODES.filter((m) => modes.includes(m));
  return (
    <div className="mode-switch" role="group" aria-label={t('hud.target')} data-testid="mode-switch">
      {shown.map((m) => (
        <button key={m} type="button" className="mode-btn" aria-pressed={mode === m} data-mode={m} onClick={() => send({ t: 'target', mode: m })}>
          {t(`hud.mode.${m}`)}
        </button>
      ))}
    </div>
  );
}

/**
 * Touch screens: one button that shows the current target mode and cycles to the next allowed one (random, retaliate).
 * Aiming at one opponent is done by tapping their board, so "manual" is not in the cycle (a manual mode without a
 * player is the same as random on the server); tapping the button while aiming goes back to the first mode.
 */
export function ModeCycle({ modes, mode, t }: { modes: TargetMode[]; mode: TargetMode | null; t: T }) {
  const cycle = TARGET_MODES.filter((m) => modes.includes(m) && m !== 'manual');
  const next = cycle[(cycle.indexOf(mode as TargetMode) + 1) % cycle.length];
  if (cycle.length < 2 && mode !== 'manual') return null;
  return (
    <button type="button" className="mode-cycle" data-testid="mode-cycle" data-mode={mode ?? ''} aria-label={`${t('hud.modeCycle')}: ${t(`hud.mode.${mode ?? 'random'}`)}`} onClick={() => send({ t: 'target', mode: next })}>
      {t(`hud.mode.${mode ?? 'random'}`)}
    </button>
  );
}

/** Elapsed time and sudden-death stage. The only part of the bar that ticks (4 times a second while a round runs). */
function Clock({ t }: { t: T }) {
  const room = useStore((s) => s.room);
  const round = useStore((s) => s.round);
  const roundEnd = useStore((s) => s.roundEnd);
  const phase = room?.phase;
  const now = useNow(phase === 'playing' || phase === 'countdown', 250);
  const elapsed = elapsedMs({ room, round, roundEnd }, now, (ms) => store.conn.toLocal(ms));
  const stage = stageFor(phase, elapsed);
  return (
    <>
      <span className="clock" data-testid="clock">{formatClock(elapsed)}</span>
      {stage > 0 && (
        <span className="hud-chip hud-chip-danger" data-testid="stage">
          {t('hud.suddenDeath', { n: stage })}
        </span>
      )}
    </>
  );
}

function Badge({ t }: { t: T }) {
  const conn = useStore((s) => s.conn);
  const now = useNow(conn.status === 'reconnecting', 250);
  return <ConnBadge b={badgeOf({ conn }, now)} t={t} />;
}

/** Room code, round, elapsed time, sudden-death stage, target mode switch, connection badge, leave button. */
export function TopBar() {
  const { t } = useI18n();
  const room = useStore((s) => s.room);
  const round = useStore((s) => s.round);
  const me = useStore((s) => s.me);
  const places = useStore((s) => s.places);
  const dead = useStore((s) => s.local.dead);
  const out = iAmOut({ me, places, local: { dead } }) && room?.phase === 'playing';
  const place = myPlace({ me, places });
  const touch = useTouchUi();
  const vm = useMemo(() => topBarOf({ room, round, me, places, local: { dead } }, 0), [room, round, me, places, dead]);
  return (
    <header className="top-bar" data-testid="top-bar">
      <div className="top-left">
        <span className="hud-code" data-testid="room-code" aria-label={t('hud.room')}>
          {vm.code}
        </span>
        {me?.spectator && <span className="hud-chip" data-testid="spectating">{t('hud.spectating')}</span>}
      </div>
      <div className="top-mid">
        <span data-testid="round">{t('hud.round', { n: vm.round })}</span>
        <Clock t={t} />
        {out && (
          <span className="hud-chip hud-chip-danger" data-testid="ko" role="status" title={t('hud.koWatching')}>
            KO{place !== null ? ` ${t('hud.place', { n: place })}` : ''}
          </span>
        )}
      </div>
      <div className="top-right">
        {vm.modes.length > 1 && (touch ? <ModeCycle modes={vm.modes} mode={vm.mode} t={t} /> : <ModeSwitch modes={vm.modes} mode={vm.mode} t={t} />)}
        <Badge t={t} />
        <LeaveButton />
      </div>
    </header>
  );
}
