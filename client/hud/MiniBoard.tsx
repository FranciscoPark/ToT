import { COLS, VISIBLE_ROWS, type VisibleBoard } from '../../shared/index.ts';
import { filledCells, isGarbageCell } from './model.ts';

/** An opponent's board as one monochrome path (SVG scales with its container, so any rail width works). */
export function MiniBoard({ path, empty }: { path: string; empty: boolean }) {
  return (
    <svg className="hud-board" viewBox={`0 0 ${COLS} ${VISIBLE_ROWS}`} role="img" aria-hidden="true" data-empty={empty}>
      <rect className="hud-board-bg" width={COLS} height={VISIBLE_ROWS} />
      <path className="hud-board-fill" d={path} />
    </svg>
  );
}

const KIND_VARS = ['--piece-i', '--piece-o', '--piece-t', '--piece-s', '--piece-z', '--piece-j', '--piece-l'];

/** The spectator's larger board: pieces keep their colours (theme tokens), garbage uses the garbage token. */
export function ColourBoard({ cells }: { cells: VisibleBoard | null }) {
  return (
    <svg className="hud-board hud-board-colour" viewBox={`0 0 ${COLS} ${VISIBLE_ROWS}`} role="img" aria-hidden="true">
      <rect className="hud-board-bg" width={COLS} height={VISIBLE_ROWS} />
      {filledCells(cells).map(([x, y, c]) => (
        <rect key={`${x}.${y}`} x={x} y={y} width={1} height={1} className={isGarbageCell(c) ? 'cell-garbage' : 'cell-piece'} style={isGarbageCell(c) ? undefined : { fill: `var(${KIND_VARS[c - 1] ?? '--fg'}, currentColor)` }} />
      ))}
    </svg>
  );
}
