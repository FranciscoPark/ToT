import type { ReactNode } from 'react';
import { useI18n } from '../i18n/index.ts';

export interface PlayFieldProps {
  /** 'versus' plays the round in the store (seed, start time, garbage inbox); 'practice' runs a local solo game. */
  mode: 'versus' | 'practice';
  /** The garbage meter (versus-hud lane), drawn on the board's left edge. */
  meter?: ReactNode;
}

/**
 * PLAY LANE: own board. Hold (left), board canvas with ghost (centre), next 5 (right). Runs the engine (shared/engine.ts)
 * every animation frame with nowMs = local time - conn.toLocal(round.startAt); takes garbage from
 * store.drainGarbage(); sends board/attack/dead; publishes store.setLocal({pending, elapsedMs, stage, dead}).
 * This placeholder only draws the frame.
 */
export function PlayField({ meter }: PlayFieldProps) {
  const { t } = useI18n();
  return (
    <div className="playfield" data-testid="playfield">
      <aside className="playfield-side playfield-hold">
        <h2 className="label">{t('play.hold')}</h2>
        <div className="piece-slot" />
      </aside>
      <div className="playfield-board">
        {meter}
        <canvas className="board-canvas" width={10} height={20} aria-label="board" />
      </div>
      <aside className="playfield-side playfield-next">
        <h2 className="label">{t('play.next')}</h2>
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="piece-slot" key={i} />
        ))}
      </aside>
    </div>
  );
}
