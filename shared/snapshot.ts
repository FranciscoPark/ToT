import { COLS, VISIBLE_ROWS } from './constants.ts';
import { EMPTY, GARBAGE, type Cell } from './pieces.ts';
import { idx, type Matrix } from './engine.ts';

/*
 * The compact board for the `board` message: the 200 visible cells, 4 bits each (0 empty, 1-7 piece, 8 garbage),
 * packed two per byte and written as base64: always 136 characters. Opponent boards are drawn monochrome, but the
 * kinds stay in so a spectator view can colour them.
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export const SNAPSHOT_LENGTH = 136;

function toBase64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

function fromBase64(s: string): number[] | null {
  if (s.length % 4 !== 0) return null;
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const q = [0, 1, 2, 3].map((j) => (s[i + j] === '=' ? 0 : B64.indexOf(s[i + j])));
    if (q.some((v) => v < 0)) return null;
    const n = (q[0] << 18) | (q[1] << 12) | (q[2] << 6) | q[3];
    out.push((n >> 16) & 255);
    if (s[i + 2] !== '=') out.push((n >> 8) & 255);
    if (s[i + 3] !== '=') out.push(n & 255);
  }
  return out;
}

/** Visible cells, row by row from the bottom (row 0) up; index y * COLS + x like the matrix. */
export type VisibleBoard = Cell[];

export function visibleCells(m: Matrix): VisibleBoard {
  return m.slice(0, COLS * VISIBLE_ROWS);
}

export function encodeBoard(m: Matrix | VisibleBoard): string {
  const bytes: number[] = [];
  for (let i = 0; i < COLS * VISIBLE_ROWS; i += 2) {
    const a = Math.min(m[i] ?? EMPTY, GARBAGE);
    const b = Math.min(m[i + 1] ?? EMPTY, GARBAGE);
    bytes.push((a << 4) | b);
  }
  return toBase64(bytes);
}

/** The 200 visible cells, or null for a malformed string. */
export function decodeBoard(s: string): VisibleBoard | null {
  if (typeof s !== 'string' || s.length !== SNAPSHOT_LENGTH) return null;
  const bytes = fromBase64(s);
  if (!bytes || bytes.length !== (COLS * VISIBLE_ROWS) / 2) return null;
  const out: VisibleBoard = [];
  for (const byte of bytes) {
    const a = byte >> 4;
    const b = byte & 15;
    if (a > GARBAGE || b > GARBAGE) return null;
    out.push(a, b);
  }
  return out;
}

/** Height of the stack in visible rows (0 = empty board); handy for bots and danger cues. */
export function stackHeight(b: VisibleBoard | Matrix): number {
  for (let y = VISIBLE_ROWS - 1; y >= 0; y--) {
    for (let x = 0; x < COLS; x++) if (b[idx(x, y)] !== EMPTY) return y + 1;
  }
  return 0;
}
