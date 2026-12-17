import { describe, expect, it } from 'vitest';
import { COLS, createGame, EMPTY, type GameState, idx, step } from '../../shared/index.ts';
import { choose, evaluate, makeRandom, parseSkill, placements, SKILLS } from '../bot.ts';

/** Play a solo board with no garbage for `pieces` pieces; returns the final state. */
function solo(skill: (typeof SKILLS)[string], seed: number, pieces: number): GameState {
  let g = createGame({ seed });
  const rnd = makeRandom(seed);
  for (let i = 0; i < pieces && !g.dead; i++) {
    const plan = choose(g, skill, rnd);
    if (!plan) break;
    g = step(g, plan.actions, g.lastMs).state;
  }
  return g;
}

describe('placements', () => {
  it('finds legal landings that really are where the piece ends up', () => {
    const g = createGame({ seed: 3 });
    const all = placements(g);
    expect(all.length).toBeGreaterThan(10);
    for (const p of all.slice(0, 8)) {
      const after = step(g, p.actions, g.lastMs);
      const lock = after.events.find((e) => e.t === 'lock');
      expect(lock).toBeTruthy();
      // The cells of the planned landing are now filled.
      const filled = after.state.matrix.filter((c) => c !== EMPTY).length;
      expect(filled).toBe(4);
    }
  });

  it('does not offer the same landing twice', () => {
    const g = createGame({ seed: 5 });
    const keys = placements(g, false).map((p) => JSON.stringify([p.piece.kind, p.piece.x, p.piece.y, p.piece.rot]));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('evaluate', () => {
  it('prefers a flat board and punishes holes', () => {
    const flat = new Array(COLS * 40).fill(EMPTY);
    const holey = flat.slice();
    holey[idx(0, 1)] = 1; // a block floating over an empty cell
    const clean: [number, number][] = [[0, 0], [1, 0], [2, 0], [3, 0]];
    expect(evaluate(flat, clean)).toBeGreaterThan(evaluate(holey, clean));
  });

  it('rewards clearing a line', () => {
    const m = new Array(COLS * 40).fill(EMPTY);
    for (let x = 0; x < COLS - 1; x++) m[idx(x, 0)] = 1;
    expect(evaluate(m, [[COLS - 1, 0]])).toBeGreaterThan(evaluate(m, [[0, 1]]));
  });
});

describe('the bot plays', () => {
  it('stays alive and clears lines on its own for 150 pieces', () => {
    const g = solo({ ...SKILLS.high, mistakeRate: 0 }, 11, 150);
    expect(g.dead).toBe(false);
    expect(g.stats.pieces).toBeGreaterThanOrEqual(150);
    expect(g.stats.lines).toBeGreaterThan(40);
  });

  it('is much worse with a high mistake rate', () => {
    const good = solo({ ...SKILLS.mid, mistakeRate: 0 }, 21, 80);
    const bad = solo({ ...SKILLS.mid, mistakeRate: 0.9 }, 21, 80);
    expect(good.stats.lines).toBeGreaterThan(bad.stats.lines);
  });

  it('is reproducible for a seed', () => {
    const a = solo(SKILLS.mid, 4, 60);
    const b = solo(SKILLS.mid, 4, 60);
    expect(a.matrix).toEqual(b.matrix);
  });
});

describe('parseSkill', () => {
  it('knows the presets and custom pps:mistake', () => {
    expect(parseSkill('mid').pps).toBe(SKILLS.mid.pps);
    expect(parseSkill('2:0.05')).toMatchObject({ pps: 2, mistakeRate: 0.05 });
    expect(() => parseSkill('banana')).toThrow();
    expect(() => parseSkill('0:0.1')).toThrow();
  });
});
