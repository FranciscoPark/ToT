import { memo, useEffect, useMemo, useState } from 'react';
import { useI18n, type T } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
import { MiniBoard } from './MiniBoard.tsx';
import { boardPath, railOpponents, type OpponentVM } from './model.ts';
import './hud.css';

/** One opponent: nickname, wins, monochrome board; outlined when I aim at them, arrow when they aim at me, dimmed with rank when out. */
/** The opponent who last sent me garbage and a counter that restarts the flash on every hit. */
export interface Hit {
  from: string | null;
  n: number;
}
const HIT_MS = 1200;

/** Listens for `garbage` messages (the play lane drains the inbox, so the connection is the place to see them). */
export function useIncomingHit(): Hit {
  const [hit, setHit] = useState<Hit>({ from: null, n: 0 });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = store.conn.on('garbage', (m) => {
      clearTimeout(timer);
      setHit((h) => ({ from: m.from, n: h.n + 1 }));
      timer = setTimeout(() => setHit((h) => ({ from: null, n: h.n })), HIT_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  return hit;
}

function CardView({ o, t, selectable, hitN = 0 }: { o: OpponentVM; t: T; selectable: boolean; hitN?: number }) {
  const out = o.place !== null;
  const path = useMemo(() => boardPath(o.cells), [o.cells]);
  return (
    <button
      type="button"
      className="opp"
      data-slot="opponent-card"
      data-testid={`opp-${o.name}`}
      data-target={o.isTarget}
      data-targets-me={o.targetsMe}
      data-out={out}
      data-offline={!o.connected}
      data-hit={hitN > 0}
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
        {hitN > 0 && <span className="opp-hit" key={hitN} data-testid="opp-hit" aria-hidden="true" />}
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
const Card = memo(function Card(p: OpponentVM & { t: T; selectable: boolean; hitN: number }) {
  const { t, selectable, hitN, ...o } = p;
  return <CardView o={o} t={t} selectable={selectable} hitN={hitN} />;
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
  const hit = useIncomingHit();
  const list = useMemo(() => railOpponents({ room, round, me, boards, targets, places }, side), [room, round, me, boards, targets, places, side]);
  const canAim = !!me && !me.spectator && (round?.settings.allowedTargeting.includes('manual') ?? false) && !dead && !(me && places[me.id] !== undefined);
  return (
    <aside className={`opponent-rail opponent-rail-${side}`} data-side={side} data-count={list.length}>
      {list.map((o) => (
        <Card key={o.id} {...o} t={t} selectable={canAim} hitN={hit.from === o.id ? hit.n : 0} />
      ))}
    </aside>
  );
}
