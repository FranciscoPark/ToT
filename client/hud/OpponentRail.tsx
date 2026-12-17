import { memo, useMemo } from 'react';
import { useI18n, type T } from '../i18n/index.ts';
import { send, useStore } from '../store/store.ts';
import { MiniBoard } from './MiniBoard.tsx';
import { boardPath, railOpponents, type OpponentVM } from './model.ts';
import './hud.css';

/** One opponent: nickname, wins, monochrome board; outlined when I aim at them, arrow when they aim at me, dimmed with rank when out. */
function CardView({ o, t, selectable }: { o: OpponentVM; t: T; selectable: boolean }) {
  const out = o.place !== null;
  const path = useMemo(() => boardPath(o.cells), [o.cells]);
  return (
    <button
      type="button"
      className="opp"
      data-testid={`opp-${o.name}`}
      data-target={o.isTarget}
      data-targets-me={o.targetsMe}
      data-out={out}
      data-offline={!o.connected}
      disabled={!selectable || out}
      aria-pressed={o.isTarget}
      aria-label={`${o.name}${o.hotkey ? ` (${o.hotkey})` : ''}`}
      onClick={() => send({ t: 'target', mode: 'manual', player: o.id })}
    >
      <span className="opp-head">
        {o.hotkey !== null && <kbd className="opp-key">{o.hotkey}</kbd>}
        <span className="opp-wins">{t('hud.wins', { n: o.wins })}</span>
      </span>
      <span className="opp-name" title={o.name}>{o.name}</span>
      <span className="opp-frame">
        <MiniBoard path={path} empty={!o.cells} />
        {o.targetsMe && (
          <svg className="opp-arrow" viewBox="0 0 12 12" role="img" aria-label={t('hud.targetsYou')} data-testid="arrow">
            <path d="M1 1 L11 6 L1 11 L4 6 Z" />
          </svg>
        )}
        {o.pending > 0 && !out && <span className="opp-pending">{o.pending}</span>}
        {out && (
          <span className="opp-out" data-testid="opp-out">
            <span className="opp-out-label">KO</span>
            <span className="opp-out-place">{t('hud.place', { n: o.place ?? 0 })}</span>
          </span>
        )}
        {!o.connected && !out && <span className="opp-offline">{t('hud.offline')}</span>}
      </span>
    </button>
  );
}

/** Re-renders only when this opponent's own numbers or board change (props are spread so memo can compare them). */
const Card = memo(function Card(p: OpponentVM & { t: T; selectable: boolean }) {
  const { t, selectable, ...o } = p;
  return <CardView o={o} t={t} selectable={selectable} />;
});
export const OpponentCard = CardView;

/** Left rail: the first 2 opponents by seat; right rail: the next 3. A spectator has no rails (SpectatorView shows everyone). */
export function OpponentRail({ side }: { side: 'left' | 'right' }) {
  const { t } = useI18n();
  const room = useStore((s) => s.room);
  const round = useStore((s) => s.round);
  const me = useStore((s) => s.me);
  const boards = useStore((s) => s.boards);
  const targets = useStore((s) => s.targets);
  const places = useStore((s) => s.places);
  const dead = useStore((s) => s.local.dead);
  const list = useMemo(() => railOpponents({ room, round, me, boards, targets, places }, side), [room, round, me, boards, targets, places, side]);
  const canAim = !!me && !me.spectator && (round?.settings.allowedTargeting.includes('manual') ?? false) && !dead && !(me && places[me.id] !== undefined);
  return (
    <aside className={`opponent-rail opponent-rail-${side}`} data-side={side} data-count={list.length}>
      {list.map((o) => (
        <Card key={o.id} {...o} t={t} selectable={canAim} />
      ))}
    </aside>
  );
}
