import { useI18n, type T } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
import { TARGET_MODES, type TargetMode } from '../../shared/index.ts';
import { badgeOf, elapsedMs, isSpectator, topBarOf, type BadgeVM } from './model.ts';
import { useNow } from './useNow.ts';
import './hud.css';

export function ConnBadge({ b, t }: { b: BadgeVM; t: T }) {
  const text =
    b.kind === 'ok' ? t('hud.ping', { ms: b.rttMs }) : b.kind === 'reconnecting' ? t('conn.reconnecting', { seconds: b.seconds }) : b.kind === 'lost' ? t('conn.lost') : b.kind === 'connecting' ? t('conn.connecting') : '';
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

/** Room code, round, elapsed time, sudden-death stage, target mode switch, connection badge. */
export function TopBar() {
  const { t } = useI18n();
  const state = useStore((s) => s);
  const phase = state.room?.phase;
  const ticking = phase === 'playing' || phase === 'countdown';
  const now = useNow(ticking || state.conn.status === 'reconnecting', 250);
  const vm = topBarOf(state, elapsedMs(state, now, (ms) => store.conn.toLocal(ms)));
  const spectator = isSpectator(state);
  return (
    <header className="top-bar" data-testid="top-bar">
      <div className="top-left">
        <span className="room-code" data-testid="room-code" aria-label={t('hud.room')}>
          {vm.code}
        </span>
        {spectator && <span className="chip" data-testid="spectating">{t('hud.spectating')}</span>}
      </div>
      <div className="top-mid">
        <span data-testid="round">{t('hud.round', { n: vm.round })}</span>
        <span className="clock" data-testid="clock">{vm.clock}</span>
        {vm.stage > 0 && (
          <span className="chip chip-danger" data-testid="stage">
            {t('hud.suddenDeath', { n: vm.stage })}
          </span>
        )}
      </div>
      <div className="top-right">
        {vm.modes.length > 1 && <ModeSwitch modes={vm.modes} mode={vm.mode} t={t} />}
        <ConnBadge b={badgeOf(state, now)} t={t} />
      </div>
    </header>
  );
}
