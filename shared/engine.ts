import { computeAttack, type ClearKind, type SpinKind } from './attack.ts';
import {
  COLS,
  DEFAULT_SDF,
  GARBAGE_CAP_PER_LOCK,
  LOCK_DELAY_MS,
  MAX_LOCK_RESETS,
  NEXT_COUNT,
  ROWS,
} from './constants.ts';
import { cellOf, EMPTY, GARBAGE, kicks, type Cell, type PieceKind, type Rotation, SHAPES, spawnPosition } from './pieces.ts';
import { type BagState, createBag, drawPiece } from './rng.ts';
import { gravityMsPerRow, suddenDeathStage } from './timing.ts';

/*
 * The board engine: pure functions over a plain, serialisable state. No DOM, no clocks; time comes in as
 * `nowMs`, the milliseconds since the round started (the play lane derives it from the server's start time).
 *
 *   let g = createGame({ seed });
 *   const r = step(g, [{ t: 'left' }, { t: 'hardDrop' }], nowMs);  // r.state, r.events
 *   g = receiveGarbage(r.state, { lines: 3, hole: 4, from: 'p2' });
 */

export type Matrix = Cell[]; // length COLS * ROWS, index y * COLS + x, y = 0 bottom

export interface ActivePiece {
  kind: PieceKind;
  rot: Rotation;
  /** Box top-left cell. */
  x: number;
  y: number;
}

/** One incoming attack waiting in the queue. */
export interface GarbageBatch {
  lines: number;
  /** Hole column 0..9; all lines of one attack share it. */
  hole: number;
  /** Who sent it (player id), for retaliation and the HUD. */
  from: string;
}

export interface GameOptions {
  seed: number;
  /** Room option: T-spins send the T-spin table instead of the plain table. Detection runs either way. */
  tspinBonus?: boolean;
  /** Soft drop speed factor (player setting). */
  softDropFactor?: number;
}

export interface GameState {
  matrix: Matrix;
  active: ActivePiece | null;
  hold: PieceKind | null;
  /** Hold was used for the current piece. */
  holdUsed: boolean;
  /** Upcoming pieces, always at least NEXT_COUNT. */
  queue: PieceKind[];
  bag: BagState;
  /** Incoming garbage, oldest first. */
  pending: GarbageBatch[];

  /** Consecutive clearing locks so far (0 = none; 1 = this lock cleared and the previous did not). */
  combo: number;
  /** The last line clear was a four-line clear (or a T-spin clear with the option on). */
  b2b: boolean;

  /** Time of the last step, ms since round start. */
  lastMs: number;
  /** Fraction of a row gravity has carried over between steps. */
  fall: number;
  softDrop: boolean;
  /** When the piece touched down (null while airborne). */
  lockAt: number | null;
  lockResets: number;
  /** Lowest row the active piece's box has reached (lock resets refill below it). */
  lowestY: number;
  /** The last successful action on the active piece was a rotation, and which kick test it used (0-4). */
  lastRotateKick: number | null;

  dead: boolean;
  options: Required<GameOptions>;
  stats: { pieces: number; lines: number; sent: number; received: number };
}

export type Action =
  | { t: 'left' }
  | { t: 'right' }
  /** Slide to the wall (ARR = 0). */
  | { t: 'leftWall' }
  | { t: 'rightWall' }
  | { t: 'cw' }
  | { t: 'ccw' }
  | { t: 'softDrop'; on: boolean }
  | { t: 'hardDrop' }
  | { t: 'hold' };

export interface LockInfo {
  kind: PieceKind;
  lines: number;
  spin: SpinKind;
  clear: ClearKind;
  combo: number;
  b2b: boolean;
  /** Attack before cancelling. */
  attack: number;
  /** Cancelled against own pending garbage. */
  cancelled: number;
  /** What leaves for the opponents (send `attack` message with this). */
  sent: number;
  /** Garbage lines that rose into the field on this lock. */
  garbageIn: number;
  perfectClear: boolean;
}

export type GameEvent =
  | { t: 'move' }
  | { t: 'rotate'; spin: boolean }
  | { t: 'hold' }
  | { t: 'land' }
  | { t: 'lock'; info: LockInfo }
  | { t: 'spawn'; kind: PieceKind }
  | { t: 'topOut' };

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

export const idx = (x: number, y: number) => y * COLS + x;

export function emptyMatrix(): Matrix {
  return new Array(COLS * ROWS).fill(EMPTY);
}

export function cellsOf(p: ActivePiece): [number, number][] {
  return SHAPES[p.kind][p.rot].map(([dx, dy]) => [p.x + dx, p.y + dy]);
}

export function fits(m: Matrix, p: ActivePiece): boolean {
  for (const [x, y] of cellsOf(p)) {
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return false;
    if (m[idx(x, y)] !== EMPTY) return false;
  }
  return true;
}

export function createGame(opts: GameOptions): GameState {
  const options: Required<GameOptions> = { tspinBonus: false, softDropFactor: DEFAULT_SDF, ...opts };
  let bag = createBag(opts.seed);
  const queue: PieceKind[] = [];
  while (queue.length < NEXT_COUNT + 1) {
    const d = drawPiece(bag);
    queue.push(d.piece);
    bag = d.bag;
  }
  const g: GameState = {
    matrix: emptyMatrix(),
    active: null,
    hold: null,
    holdUsed: false,
    queue,
    bag,
    pending: [],
    combo: 0,
    b2b: false,
    lastMs: 0,
    fall: 0,
    softDrop: false,
    lockAt: null,
    lockResets: 0,
    lowestY: 0,
    lastRotateKick: null,
    dead: false,
    options,
    stats: { pieces: 0, lines: 0, sent: 0, received: 0 },
  };
  const events: GameEvent[] = [];
  spawnNext(g, events);
  return g;
}

/** Where the active piece would land (the ghost), or null. */
export function ghostOf(g: GameState): ActivePiece | null {
  if (!g.active) return null;
  let p = g.active;
  while (fits(g.matrix, { ...p, y: p.y - 1 })) p = { ...p, y: p.y - 1 };
  return p;
}

/** Total queued garbage lines (the meter). */
export function pendingLines(g: GameState): number {
  return g.pending.reduce((s, b) => s + b.lines, 0);
}

/** Queue an incoming attack (from the server's `garbage` message). Pure. */
export function receiveGarbage(g: GameState, batch: GarbageBatch): GameState {
  if (batch.lines <= 0 || g.dead) return g;
  return { ...g, pending: [...g.pending, { ...batch }], stats: { ...g.stats, received: g.stats.received + batch.lines } };
}

/**
 * Push `lines` garbage rows with a hole at `hole` in under the stack. Returns the new matrix and whether
 * a filled cell was pushed off the top of the 40-row matrix (top out).
 */
export function insertGarbage(m: Matrix, lines: number, hole: number): { matrix: Matrix; overflow: boolean } {
  if (lines <= 0) return { matrix: m, overflow: false };
  let overflow = false;
  for (let y = ROWS - lines; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) if (m[idx(x, y)] !== EMPTY) overflow = true;
  }
  const out = emptyMatrix();
  for (let y = 0; y < ROWS - lines; y++) {
    for (let x = 0; x < COLS; x++) out[idx(x, y + lines)] = m[idx(x, y)];
  }
  for (let y = 0; y < lines; y++) {
    for (let x = 0; x < COLS; x++) out[idx(x, y)] = x === hole ? EMPTY : GARBAGE;
  }
  return { matrix: out, overflow };
}

/** Remove full rows; returns the new matrix and how many were cleared. */
export function clearLines(m: Matrix): { matrix: Matrix; lines: number } {
  const keep: Cell[][] = [];
  for (let y = 0; y < ROWS; y++) {
    const row = m.slice(y * COLS, (y + 1) * COLS);
    if (row.some((c) => c === EMPTY)) keep.push(row);
  }
  const lines = ROWS - keep.length;
  if (lines === 0) return { matrix: m, lines: 0 };
  const out = emptyMatrix();
  keep.forEach((row, y) => row.forEach((c, x) => (out[idx(x, y)] = c)));
  return { matrix: out, lines };
}

/**
 * T-spin check (3-corner rule) for a T that is about to lock. Full when both front corners are filled
 * (or the last rotation used the 5th kick test), mini otherwise. Only counts if the last action was a rotation.
 */
export function detectSpin(m: Matrix, p: ActivePiece, lastRotateKick: number | null): SpinKind {
  if (p.kind !== 'T' || lastRotateKick === null) return 'none';
  const cx = p.x + 1;
  const cy = p.y - 1;
  const filled = (x: number, y: number) => x < 0 || x >= COLS || y < 0 || (y < ROWS && m[idx(x, y)] !== EMPTY);
  // Corners in rotation order: front-left, front-right, back-right, back-left for rotation 0 (pointing up).
  const corners: [number, number][] = [
    [cx - 1, cy + 1],
    [cx + 1, cy + 1],
    [cx + 1, cy - 1],
    [cx - 1, cy - 1],
  ];
  const front = [corners[p.rot % 4], corners[(p.rot + 1) % 4]];
  const count = corners.filter(([x, y]) => filled(x, y)).length;
  if (count < 3) return 'none';
  const frontCount = front.filter(([x, y]) => filled(x, y)).length;
  if (frontCount === 2 || lastRotateKick === 4) return 'full';
  return 'mini';
}

// ---------------------------------------------------------------------------------------------------------------
// Mutating helpers on a private copy (step() clones first, so callers only ever see pure behaviour).

function clone(g: GameState): GameState {
  return {
    ...g,
    matrix: g.matrix.slice(),
    queue: g.queue.slice(),
    pending: g.pending.map((b) => ({ ...b })),
    stats: { ...g.stats },
    active: g.active && { ...g.active },
  };
}

function refillQueue(g: GameState) {
  while (g.queue.length < NEXT_COUNT + 1) {
    const d = drawPiece(g.bag);
    g.queue.push(d.piece);
    g.bag = d.bag;
  }
}

function resetPieceTimers(g: GameState) {
  g.fall = 0;
  g.lockAt = null;
  g.lockResets = 0;
  g.lastRotateKick = null;
  g.lowestY = g.active ? g.active.y : 0;
}

function spawn(g: GameState, kind: PieceKind, events: GameEvent[]) {
  const pos = spawnPosition(kind);
  const p: ActivePiece = { kind, rot: 0, x: pos.x, y: pos.y };
  g.active = p;
  resetPieceTimers(g);
  if (!fits(g.matrix, p)) {
    g.dead = true;
    g.active = null;
    events.push({ t: 'topOut' });
    return;
  }
  events.push({ t: 'spawn', kind });
}

function spawnNext(g: GameState, events: GameEvent[]) {
  const kind = g.queue.shift()!;
  refillQueue(g);
  spawn(g, kind, events);
}

function grounded(g: GameState): boolean {
  return !!g.active && !fits(g.matrix, { ...g.active, y: g.active.y - 1 });
}

/** After a successful move/rotation: restart the lock delay while resets remain. */
function onManipulate(g: GameState, now: number) {
  if (g.lockAt !== null && g.lockResets < MAX_LOCK_RESETS) {
    g.lockResets++;
    g.lockAt = grounded(g) ? now : null;
  }
}

function tryShift(g: GameState, dx: number, now: number): boolean {
  const p = g.active!;
  const q = { ...p, x: p.x + dx };
  if (!fits(g.matrix, q)) return false;
  g.active = q;
  g.lastRotateKick = null;
  onManipulate(g, now);
  return true;
}

function tryRotate(g: GameState, dir: 1 | -1, now: number): boolean {
  const p = g.active!;
  const to = ((p.rot + dir + 4) % 4) as Rotation;
  const tests = kicks(p.kind, p.rot, to);
  for (let i = 0; i < tests.length; i++) {
    const [kx, ky] = tests[i];
    const q = { ...p, rot: to, x: p.x + kx, y: p.y + ky };
    if (fits(g.matrix, q)) {
      g.active = q;
      g.lastRotateKick = i;
      onManipulate(g, now);
      return true;
    }
  }
  return false;
}

function moveDown(g: GameState): boolean {
  const p = g.active!;
  const q = { ...p, y: p.y - 1 };
  if (!fits(g.matrix, q)) return false;
  g.active = q;
  g.lastRotateKick = null;
  if (q.y < g.lowestY) {
    g.lowestY = q.y;
    g.lockResets = 0;
  }
  return true;
}

function lock(g: GameState, now: number, events: GameEvent[]) {
  const p = g.active!;
  const spin = detectSpin(g.matrix, p, g.lastRotateKick);
  for (const [x, y] of cellsOf(p)) g.matrix[idx(x, y)] = cellOf(p.kind);
  const cleared = clearLines(g.matrix);
  g.matrix = cleared.matrix;
  const lines = cleared.lines;
  g.combo = lines > 0 ? g.combo + 1 : 0;
  const result = computeAttack({
    lines,
    spin,
    combo: g.combo,
    b2b: g.b2b,
    tspinBonus: g.options.tspinBonus,
    suddenDeathStage: suddenDeathStage(now),
  });
  if (lines > 0) g.b2b = result.b2bNext;

  // Cancel against own queue first; only the rest is sent.
  let attack = result.attack;
  let cancelled = 0;
  while (attack > 0 && g.pending.length > 0) {
    const head = g.pending[0];
    const n = Math.min(attack, head.lines);
    head.lines -= n;
    attack -= n;
    cancelled += n;
    if (head.lines === 0) g.pending.shift();
  }

  // No clear: queued garbage rises, at most GARBAGE_CAP_PER_LOCK lines.
  let garbageIn = 0;
  if (lines === 0) {
    while (g.pending.length > 0 && garbageIn < GARBAGE_CAP_PER_LOCK) {
      const head = g.pending[0];
      const n = Math.min(head.lines, GARBAGE_CAP_PER_LOCK - garbageIn);
      const ins = insertGarbage(g.matrix, n, head.hole);
      g.matrix = ins.matrix;
      garbageIn += n;
      head.lines -= n;
      if (head.lines === 0) g.pending.shift();
      if (ins.overflow) g.dead = true;
    }
  }

  g.stats.pieces++;
  g.stats.lines += lines;
  g.stats.sent += attack;
  g.active = null;
  g.holdUsed = false;
  events.push({
    t: 'lock',
    info: {
      kind: p.kind,
      lines,
      spin,
      clear: result.clear,
      combo: g.combo,
      b2b: lines > 0 && result.b2bBonus > 0,
      attack: result.attack,
      cancelled,
      sent: attack,
      garbageIn,
      perfectClear: lines > 0 && g.matrix.every((c) => c === EMPTY),
    },
  });
  if (g.dead) {
    events.push({ t: 'topOut' });
    return;
  }
  spawnNext(g, events);
}

function applyAction(g: GameState, a: Action, now: number, events: GameEvent[]) {
  if (!g.active) return;
  switch (a.t) {
    case 'left':
    case 'right':
      if (tryShift(g, a.t === 'left' ? -1 : 1, now)) events.push({ t: 'move' });
      break;
    case 'leftWall':
    case 'rightWall': {
      let moved = false;
      while (tryShift(g, a.t === 'leftWall' ? -1 : 1, now)) moved = true;
      if (moved) events.push({ t: 'move' });
      break;
    }
    case 'cw':
    case 'ccw':
      if (tryRotate(g, a.t === 'cw' ? 1 : -1, now)) {
        events.push({ t: 'rotate', spin: detectSpin(g.matrix, g.active, g.lastRotateKick) !== 'none' && grounded(g) });
      }
      break;
    case 'softDrop':
      g.softDrop = a.on;
      break;
    case 'hardDrop':
      while (moveDown(g));
      lock(g, now, events);
      break;
    case 'hold': {
      if (g.holdUsed) break;
      const cur = g.active.kind;
      if (g.hold) {
        const held = g.hold;
        g.hold = cur;
        spawn(g, held, events);
      } else {
        g.hold = cur;
        spawnNext(g, events);
      }
      g.holdUsed = true;
      events.push({ t: 'hold' });
      break;
    }
  }
}

/** Gravity and lock delay from g.lastMs to now. */
function advance(g: GameState, now: number, events: GameEvent[]) {
  const from = Math.max(g.lastMs, 0);
  if (now <= from || !g.active) return;
  const ms = now - from;
  const msPerRow = gravityMsPerRow(now) / (g.softDrop ? g.options.softDropFactor : 1);
  g.fall += ms / msPerRow;
  const wasGrounded = grounded(g);
  while (g.fall >= 1) {
    g.fall -= 1;
    if (!moveDown(g)) {
      g.fall = 0;
      break;
    }
  }
  if (grounded(g)) {
    if (g.lockAt === null) {
      g.lockAt = now;
      if (!wasGrounded) events.push({ t: 'land' });
    }
    if (now - g.lockAt >= LOCK_DELAY_MS) lock(g, now, events);
  } else {
    g.lockAt = null;
  }
}

/**
 * Advance the game to `nowMs` (ms since round start): apply `actions` in order at that moment, then gravity and
 * lock delay for the time since the previous step. Pure: returns a new state. Call it every animation frame
 * with whatever input arrived since; skipped frames only change smoothness, never the rules.
 */
export function step(state: GameState, actions: readonly Action[], nowMs: number): StepResult {
  const events: GameEvent[] = [];
  if (state.dead) return { state, events };
  const g = clone(state);
  const now = Math.max(nowMs, g.lastMs);
  for (const a of actions) {
    if (g.dead) break;
    applyAction(g, a, now, events);
    // A piece touching down by a move still needs its lock timer.
    if (g.active && grounded(g) && g.lockAt === null) g.lockAt = now;
  }
  if (!g.dead) advance(g, now, events);
  g.lastMs = now;
  return { state: g, events };
}

/**
 * Rebuild a game from the server's copy of a board (after a page reload in the middle of a round): the visible
 * cells, how many pieces were locked and the held piece put the bag at the right place. Combo, back-to-back and
 * the hidden rows are not in the snapshot and start fresh.
 */
export function restoreGame(opts: GameOptions & { cells: readonly Cell[]; pieces: number; hold: PieceKind | null; pending?: GarbageBatch[]; nowMs: number }): GameState {
  const options: Required<GameOptions> = { tspinBonus: false, softDropFactor: DEFAULT_SDF, seed: opts.seed, ...(opts.tspinBonus !== undefined && { tspinBonus: opts.tspinBonus }), ...(opts.softDropFactor !== undefined && { softDropFactor: opts.softDropFactor }) };
  let bag = createBag(opts.seed);
  // Every locked piece, and the held one, came out of the sequence already.
  const drawn = opts.pieces + (opts.hold ? 1 : 0);
  for (let i = 0; i < drawn; i++) bag = drawPiece(bag).bag;
  const g = createGame({ ...options, seed: opts.seed });
  const matrix = emptyMatrix();
  opts.cells.forEach((c, i) => (matrix[i] = c));
  const fresh: GameState = { ...g, matrix, bag, queue: [], hold: opts.hold, pending: (opts.pending ?? []).map((b) => ({ ...b })), lastMs: opts.nowMs, active: null };
  fresh.stats = { ...fresh.stats, pieces: opts.pieces };
  refillQueue(fresh);
  spawnNext(fresh, []);
  return fresh;
}
