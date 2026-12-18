import { useMemo, type ReactNode } from 'react';
import { useI18n, type T } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import { ColourBoard } from './MiniBoard.tsx';
import { opponents, sitOutReason, watchOrder, type OpponentVM } from './model.ts';
import './hud.css';

/** Every board of a list, larger and coloured: name, wins, who each aims at, rank when out (dimmed). */
export function BoardWall({ list, t, extra, className }: { list: OpponentVM[]; t: T; extra?: ReactNode; className: string }) {
  return (
    <div className={className} data-testid={className} data-count={list.length} style={{ ['--n' as string]: Math.max(1, list.length) }}>
      {list.map((o) => (
        <figure className="spec" key={o.id} data-out={o.place !== null} data-target={o.isTarget} data-targets-me={o.targetsMe} data-testid={`spec-${o.name}`}>
          <figcaption className="spec-head">
            <span className="opp-name" title={o.name}>{o.name}</span>
            <span className="opp-wins">{t('hud.wins', { n: o.wins })}</span>
            {o.aimsAt && o.place === null && <span className="spec-aim" data-testid="aim">→ {o.aimsAt}</span>}
          </figcaption>
          <div className="opp-frame">
            <ColourBoard cells={o.cells} />
            {o.pending > 0 && o.place === null && <span className="opp-pending">{o.pending}</span>}
            {o.place !== null && (
              <span className="opp-out">
                <span className="opp-out-label">KO</span>
                <span className="opp-out-place">{t('hud.place', { n: o.place })}</span>
              </span>
            )}
          </div>
        </figure>
      ))}
      {extra}
    </div>
  );
}

/** The opponents of the current round (everyone for a spectator), live first. */
export function useWall(): OpponentVM[] {
  const room = useStore((s) => s.room);
  const round = useStore((s) => s.round);
  const me = useStore((s) => s.me);
  const boards = useStore((s) => s.boards);
  const targets = useStore((s) => s.targets);
  const places = useStore((s) => s.places);
  return useMemo(() => watchOrder(opponents({ room, round, me, boards, targets, places })), [room, round, me, boards, targets, places]);
}

/**
 * What a spectator sees in the centre: every board (no own board). A seated player sitting this round out sees the
 * same, with a note on top: plays from the next round (joined mid-round), or watches this match (was not ready).
 */
export function SpectatorView() {
  const { t } = useI18n();
  const reason = useStore((s) => sitOutReason(s));
  const note = reason && (
    <p className="watch-note" role="status" data-testid="sit-out-note" data-reason={reason}>
      {t(reason === 'nextRound' ? 'hud.sitOutNextRound' : 'hud.sitOutMatch')}
    </p>
  );
  return <BoardWall list={useWall()} t={t} className="spectator-view" extra={note} />;
}
