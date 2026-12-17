import { type ActivePiece, cellsOf, COLS, GARBAGE, ghostOf, type GameState, idx, kindOfCell, PIECE_KINDS, type PieceKind, SHAPES, VISIBLE_ROWS } from '../../shared/index.ts';
import { token } from '../theme/theme.ts';

/*
 * Canvas drawing for the own board, hold and next slots. Colours come from the theme tokens (--piece-i ... --garbage,
 * --surface ...) with the night palette as fallback. Everything is drawn from
 * the engine state plus a short list of timed effects; no layout is baked in: the caller passes the cell size.
 */

/** Rows drawn: the 20 visible ones plus the top of the hidden buffer where pieces appear. */
export const HIDDEN_SHOWN = 2;
export const DRAWN_ROWS = VISIBLE_ROWS + HIDDEN_SHOWN;

export interface Palette {
  piece: Record<PieceKind, string>;
  garbage: string;
  surface: string;
  grid: string;
  fg: string;
}

/** Used only when a token is missing: the ToT night palette (client/theme/tokens.css). */
const FALLBACK: Record<string, string> = {
  '--piece-i': '#f1ebdf',
  '--piece-o': '#f97266',
  '--piece-t': '#e4bc52',
  '--piece-s': '#2e75cf',
  '--piece-z': '#d7aee0',
  '--piece-j': '#9d5b12',
  '--piece-l': '#85d49d',
  '--garbage': '#687280',
  '--surface': '#1a2130',
  '--line': '#2b3447',
  '--fg': '#e8ecf3',
};

function tok(name: string): string {
  return (typeof document !== 'undefined' && token(name)) || FALLBACK[name];
}

export function readPalette(): Palette {
  const piece = {} as Record<PieceKind, string>;
  for (const k of PIECE_KINDS) piece[k] = tok(`--piece-${k.toLowerCase()}`);
  return { piece, garbage: tok('--garbage'), surface: tok('--surface'), grid: tok('--line'), fg: tok('--fg') };
}

export interface Effect {
  kind: 'clear' | 'lock' | 'flash';
  at: number;
  ms: number;
  /** Matrix rows (clear) or cells (lock). */
  rows?: number[];
  cells?: [number, number][];
  strength?: number;
}

export function colorOfCell(c: number, pal: Palette): string {
  if (c === GARBAGE) return pal.garbage;
  const k = kindOfCell(c);
  return k && k !== 'garbage' ? pal.piece[k] : 'transparent';
}

function block(ctx: CanvasRenderingContext2D, px: number, py: number, s: number, color: string, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  const gap = Math.max(1, Math.round(s * 0.05));
  ctx.fillRect(px + gap, py + gap, s - gap * 2, s - gap * 2);
  // Soft highlight along the top edge.
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(px + gap, py + gap, s - gap * 2, Math.max(1, Math.round(s * 0.12)));
  ctx.globalAlpha = 1;
}

const yPx = (y: number, cell: number) => (DRAWN_ROWS - 1 - y) * cell;

/** Draw the whole own board. `now` is performance.now() for effect ageing. */
export function drawBoard(ctx: CanvasRenderingContext2D, g: GameState, cell: number, pal: Palette, effects: Effect[], now: number, showActive = true): void {
  const w = COLS * cell;
  const h = DRAWN_ROWS * cell;
  ctx.clearRect(0, 0, w, h);
  // Playfield background and grid; the hidden strip is dimmer.
  ctx.fillStyle = pal.surface;
  ctx.fillRect(0, HIDDEN_SHOWN * cell, w, VISIBLE_ROWS * cell);
  ctx.globalAlpha = 0.45;
  ctx.fillRect(0, 0, w, HIDDEN_SHOWN * cell);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < COLS; x++) {
    ctx.moveTo(x * cell + 0.5, HIDDEN_SHOWN * cell);
    ctx.lineTo(x * cell + 0.5, h);
  }
  for (let y = 0; y <= VISIBLE_ROWS; y++) {
    ctx.moveTo(0, HIDDEN_SHOWN * cell + y * cell + 0.5);
    ctx.lineTo(w, HIDDEN_SHOWN * cell + y * cell + 0.5);
  }
  ctx.stroke();

  for (let y = 0; y < DRAWN_ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const c = g.matrix[idx(x, y)];
      if (c) block(ctx, x * cell, yPx(y, cell), cell, colorOfCell(c, pal));
    }
  }

  const a = showActive ? g.active : null;
  if (a && !g.dead) {
    const gh = ghostOf(g);
    if (gh) for (const [x, y] of cellsOf(gh)) ghostCell(ctx, x * cell, yPx(y, cell), cell, pal.piece[a.kind]);
    for (const [x, y] of cellsOf(a)) if (y < DRAWN_ROWS) block(ctx, x * cell, yPx(y, cell), cell, pal.piece[a.kind]);
  }

  for (const e of effects) {
    const t = (now - e.at) / e.ms;
    if (t < 0 || t >= 1) continue;
    if (e.kind === 'clear' && e.rows) {
      ctx.fillStyle = pal.fg;
      for (const r of e.rows) {
        ctx.globalAlpha = (1 - t) * 0.9;
        // A bright bar that narrows toward the middle as it fades.
        const inset = t * w * 0.5;
        ctx.fillRect(inset, yPx(r, cell), w - inset * 2, cell);
      }
      ctx.globalAlpha = 1;
    } else if (e.kind === 'lock' && e.cells) {
      ctx.fillStyle = pal.fg;
      ctx.globalAlpha = (1 - t) * 0.55;
      for (const [x, y] of e.cells) ctx.fillRect(x * cell, yPx(y, cell), cell, cell);
      ctx.globalAlpha = 1;
    } else if (e.kind === 'flash') {
      ctx.fillStyle = pal.fg;
      ctx.globalAlpha = (1 - t) * (e.strength ?? 0.15);
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }
}

function ghostCell(ctx: CanvasRenderingContext2D, px: number, py: number, s: number, color: string) {
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(1.5, s * 0.07);
  ctx.strokeRect(px + s * 0.12, py + s * 0.12, s * 0.76, s * 0.76);
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = color;
  ctx.fillRect(px + s * 0.12, py + s * 0.12, s * 0.76, s * 0.76);
  ctx.globalAlpha = 1;
}

/** One piece centred in a slot of `cols x rows` cells (hold and next). `dim` greys it (hold already used). */
export function drawSlot(ctx: CanvasRenderingContext2D, kind: PieceKind | null, cell: number, cols: number, rows: number, pal: Palette, dim = false): void {
  ctx.clearRect(0, 0, cols * cell, rows * cell);
  if (!kind) return;
  const offs = SHAPES[kind][0];
  const xs = offs.map(([dx]) => dx);
  const ys = offs.map(([, dy]) => -dy);
  const wCells = Math.max(...xs) - Math.min(...xs) + 1;
  const hCells = Math.max(...ys) - Math.min(...ys) + 1;
  const ox = (cols - wCells) / 2 - Math.min(...xs);
  const oy = (rows - hCells) / 2 - Math.min(...ys);
  for (const [dx, dy] of offs) block(ctx, (ox + dx) * cell, (oy - dy) * cell, cell, dim ? pal.garbage : pal.piece[kind], dim ? 0.5 : 1);
}

/** Matrix rows that the piece's ghost position will complete (used to place the line-clear effect). */
export function rowsCompletedBy(matrix: readonly number[], piece: ActivePiece): number[] {
  const filled = new Set<number>();
  const cnt = new Map<number, number>();
  for (const [x, y] of cellsOf(piece)) {
    filled.add(y * COLS + x);
    cnt.set(y, (cnt.get(y) ?? 0) + 1);
  }
  const rows: number[] = [];
  for (const y of cnt.keys()) {
    let full = true;
    for (let x = 0; x < COLS && full; x++) if (!matrix[idx(x, y)] && !filled.has(y * COLS + x)) full = false;
    if (full) rows.push(y);
  }
  return rows;
}
