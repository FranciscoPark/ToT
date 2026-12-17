import {
  type Action,
  type ActivePiece,
  COLS,
  cellsOf,
  EMPTY,
  type GameState,
  idx,
  nextRandom,
  ROWS,
  SHAPES,
  step,
  toSeed,
} from '../shared/index.ts';

/*
 * The bot's brain: a placement search over a game state, no I/O and no DOM. It tries every landing spot of the
 * current piece (and of the held / next piece through hold), scores the resulting board with the classic
 * height / holes / bumpiness / lines heuristic, and returns the key presses that get there. Skill is two
 * numbers: how many pieces per second the bot plays and how often it plays a random spot instead of the best one.
 */

export interface Skill {
  /** Display name (low, mid, high or custom). */
  name: string;
  /** Pieces per second at which the bot places. */
  pps: number;
  /** Probability 0..1 that a placement is random instead of the best. */
  mistakeRate: number;
  /** Look at the next piece before choosing (costs ~4x). */
  lookahead: boolean;
  /** Random +-fraction applied to each piece interval, so bots do not tick in lockstep. */
  jitter: number;
}

export const SKILLS: Record<string, Skill> = {
  low: { name: 'low', pps: 0.8, mistakeRate: 0.25, lookahead: false, jitter: 0.3 },
  mid: { name: 'mid', pps: 1.6, mistakeRate: 0.1, lookahead: false, jitter: 0.25 },
  high: { name: 'high', pps: 2.8, mistakeRate: 0.03, lookahead: true, jitter: 0.2 },
};

/** `low`, `mid`, `high`, or `pps:mistake` such as `2:0.05`. */
export function parseSkill(spec: string): Skill {
  if (SKILLS[spec]) return SKILLS[spec];
  const m = /^(\d+(?:\.\d+)?):(\d*(?:\.\d+)?)$/.exec(spec);
  if (!m) throw new Error(`bad skill "${spec}" (use low, mid, high or pps:mistake, e.g. 2:0.05)`);
  const pps = Number(m[1]);
  const mistakeRate = Number(m[2] || 0);
  if (!(pps > 0) || mistakeRate < 0 || mistakeRate > 1) throw new Error(`bad skill "${spec}"`);
  return { name: spec, pps, mistakeRate, lookahead: pps >= 2.5, jitter: 0.2 };
}

/** Heuristic weights (aggregate height, lines, holes, bumpiness). */
const W = { height: -0.51, lines: 0.76, holes: -0.36, bump: -0.18 };

export interface Placement {
  actions: Action[];
  piece: ActivePiece;
  score: number;
}

/** Score the matrix after `cells` lock (rows are cleared in the score). */
export function evaluate(matrix: readonly number[], cells: readonly (readonly [number, number])[]): number {
  const m = matrix.slice(0, COLS * 26);
  for (const [x, y] of cells) m[idx(x, y)] = 1;
  const rows = 26;
  let lines = 0;
  const heights = new Array<number>(COLS).fill(0);
  const filled: boolean[][] = [];
  for (let y = 0; y < rows; y++) {
    let n = 0;
    const row: boolean[] = [];
    for (let x = 0; x < COLS; x++) {
      const f = m[idx(x, y)] !== EMPTY;
      row.push(f);
      if (f) n++;
    }
    if (n === COLS) lines++;
    else filled.push(row);
  }
  let holes = 0;
  for (let x = 0; x < COLS; x++) {
    let seen = false;
    for (let y = filled.length - 1; y >= 0; y--) {
      if (filled[y][x]) {
        if (!seen) heights[x] = y + 1;
        seen = true;
      } else if (seen) holes++;
    }
  }
  let agg = 0;
  let bump = 0;
  for (let x = 0; x < COLS; x++) {
    agg += heights[x];
    if (x > 0) bump += Math.abs(heights[x] - heights[x - 1]);
  }
  // Tall stacks are penalised extra so a nearly dead board prefers clearing over tidiness.
  const max = Math.max(...heights);
  const danger = max > 14 ? (max - 14) * 2 : 0;
  return W.height * agg + W.lines * lines + W.holes * holes + W.bump * bump - danger;
}

/** Allocation-free `fits` for a piece placed at (x, y): the search below calls it thousands of times per move. */
function fitsAt(m: readonly number[], p: ActivePiece, y: number): boolean {
  const shape = SHAPES[p.kind][p.rot];
  for (let i = 0; i < 4; i++) {
    const cx = p.x + shape[i][0];
    const cy = y + shape[i][1];
    if (cx < 0 || cx >= COLS || cy < 0 || cy >= ROWS || m[cy * COLS + cx] !== EMPTY) return false;
  }
  return true;
}

/** Order-free id of a piece's four cells, to drop duplicate landings (an O or I looks the same rotated). */
function cellKey(p: ActivePiece): number {
  const shape = SHAPES[p.kind][p.rot];
  const ids = [0, 1, 2, 3].map((i) => (p.y + shape[i][1]) * COLS + p.x + shape[i][0]).sort((a, b) => a - b);
  return ((ids[0] * 400 + ids[1]) * 400 + ids[2]) * 400 + ids[3];
}

const ROT_PRESSES: Action[][] = [[], [{ t: 'cw' }], [{ t: 'cw' }, { t: 'cw' }], [{ t: 'ccw' }]];

/** Every distinct landing of the active piece (and, if allowed, of the piece hold would bring), best first. */
export function placements(g: GameState, withHold = true): Placement[] {
  const out: Placement[] = [];
  const seen = new Set<number>();
  for (const useHold of withHold && !g.holdUsed ? [false, true] : [false]) {
    const pre: Action[] = useHold ? [{ t: 'hold' }] : [];
    const s0 = useHold ? step(g, pre, g.lastMs).state : g;
    if (!s0.active || s0.dead) continue;
    for (let r = 0; r < 4; r++) {
      const rotated = r === 0 ? s0 : step(s0, ROT_PRESSES[r], s0.lastMs).state;
      const start = rotated.active;
      if (!start || (r > 0 && start.rot === s0.active.rot && start.x === s0.active.x && start.y === s0.active.y)) continue;
      // Slide along the spawn row both ways.
      for (const dir of [-1, 1] as const) {
        let p = start;
        for (let n = dir === -1 ? 0 : 1; ; n++) {
          if (n > 0) {
            const q = { ...p, x: p.x + dir };
            if (!fitsAt(rotated.matrix, q, q.y)) break;
            p = q;
          }
          let y = p.y;
          while (fitsAt(rotated.matrix, p, y - 1)) y--;
          const d = { ...p, y };
          const key = cellKey(d) * 2 + (useHold ? 1 : 0);
          if (!seen.has(key)) {
            seen.add(key);
            const cells = cellsOf(d);
            const dx = p.x - start.x;
            const shift: Action[] = Array.from({ length: Math.abs(dx) }, () => ({ t: dx < 0 ? 'left' : 'right' }) as Action);
            out.push({ actions: [...pre, ...ROT_PRESSES[r], ...shift, { t: 'hardDrop' }], piece: d, score: evaluate(rotated.matrix, cells) });
          }
        }
      }
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export interface Chooser {
  /** Next number in 0..1; the bot's own seeded stream, so a run is reproducible. */
  random(): number;
}

export function makeRandom(seed: number): Chooser {
  let s = toSeed(seed);
  return {
    random() {
      const r = nextRandom(s);
      s = r.state;
      return r.value;
    },
  };
}

/** Pick the actions for the current piece; null when nothing fits (the piece is stuck, let gravity decide). */
export function choose(g: GameState, skill: Skill, rnd: Chooser): Placement | null {
  const all = placements(g);
  if (all.length === 0) return null;
  if (rnd.random() < skill.mistakeRate) return all[Math.floor(rnd.random() * all.length)];
  if (!skill.lookahead) return all[0];
  // Two ply: for the best few, play them out and add the best follow-up score.
  let best = all[0];
  let bestScore = -Infinity;
  for (const cand of all.slice(0, 4)) {
    const next = step(g, cand.actions, g.lastMs).state;
    if (next.dead || !next.active) continue;
    const follow = placements(next, true)[0];
    const total = cand.score * 0.4 + (follow ? follow.score : -100);
    if (total > bestScore) {
      bestScore = total;
      best = cand;
    }
  }
  return best;
}

/** Highest filled row + 1 of a matrix (the bot uses it to decide it should stop stacking and dig). */
export function height(matrix: readonly number[]): number {
  for (let y = ROWS - 1; y >= 0; y--) for (let x = 0; x < COLS; x++) if (matrix[idx(x, y)] !== EMPTY) return y + 1;
  return 0;
}
