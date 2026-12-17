import { describe, expect, it } from 'vitest';
import {
  isHandicap,
  type Action,
  type ActivePiece,
  cellsOf,
  clearLines,
  COLS,
  comboBonus,
  computeAttack,
  createBag,
  createGame,
  decodeBoard,
  detectSpin,
  drawPiece,
  EMPTY,
  emptyMatrix,
  encodeBoard,
  fits,
  GARBAGE,
  type GameEvent,
  type GameState,
  ghostOf,
  gravityMsPerRow,
  idx,
  insertGarbage,
  levelAt,
  LOCK_DELAY_MS,
  type LockInfo,
  MAX_LOCK_RESETS,
  NEXT_COUNT,
  parseClientMsg,
  parseServerMsg,
  PIECE_KINDS,
  pendingLines,
  receiveGarbage,
  ROWS,
  scaleWithCarry,
  sequence,
  SHAPES,
  SNAPSHOT_LENGTH,
  spawnPosition,
  stackHeight,
  step,
  suddenDeathStage,
  cleanCode,
  cleanName,
  nextRandom,
  restoreGame,
} from '../index.ts';

/** Fill rows 0..n-1 completely except the listed columns. */
function withRows(g: GameState, rows: { y: number; holes: number[] }[]): GameState {
  const m = g.matrix.slice();
  for (const { y, holes } of rows) for (let x = 0; x < COLS; x++) m[idx(x, y)] = holes.includes(x) ? EMPTY : GARBAGE;
  return { ...g, matrix: m };
}

function run(g: GameState, actions: Action[], now = g.lastMs): { state: GameState; events: GameEvent[] } {
  return step(g, actions, now);
}

/** Soft-drop the current piece until it touches down (no lock yet). */
function land(g: GameState): GameState {
  g = run(g, [{ t: 'softDrop', on: true }], g.lastMs).state;
  for (let t = g.lastMs + 10; g.lockAt === null; t += 10) g = run(g, [], t).state;
  return g;
}

function locks(events: GameEvent[]): LockInfo[] {
  return events.flatMap((e) => (e.t === 'lock' ? [e.info] : []));
}

/** A game whose current piece is `kind` (replaces the spawned one). */
function gameWith(kind: (typeof PIECE_KINDS)[number], opts: Partial<GameState['options']> = {}): GameState {
  const g = createGame({ seed: 1, ...opts });
  const pos = spawnPosition(kind);
  return { ...g, active: { kind, rot: 0, x: pos.x, y: pos.y }, lowestY: pos.y };
}

describe('rng and 7-bag', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(sequence(42, 30)).toEqual(sequence(42, 30));
    expect(sequence(42, 30)).not.toEqual(sequence(43, 30));
  });
  it('gives every kind exactly once per bag of seven', () => {
    const s = sequence(7, 7 * 50);
    for (let b = 0; b < 50; b++) expect([...s.slice(b * 7, b * 7 + 7)].sort()).toEqual([...PIECE_KINDS].sort());
  });
  it('has a stable first sequence (guards against accidental generator changes)', () => {
    expect(nextRandom(0).state).toBe(0x6d2b79f5);
    const bag = drawPiece(createBag(123)).bag;
    expect(bag.rest).toHaveLength(6);
    expect(sequence(123, 7).join('')).toMatchInlineSnapshot(`"SZLITOJ"`);
  });
});

describe('pieces', () => {
  it('every rotation state has 4 cells', () => {
    for (const k of PIECE_KINDS) for (const s of SHAPES[k]) expect(s).toHaveLength(4);
  });
  it('spawns in the hidden rows 20-21, columns 3-6', () => {
    for (const k of PIECE_KINDS) {
      const pos = spawnPosition(k);
      const cells = cellsOf({ kind: k, rot: 0, ...pos });
      for (const [x, y] of cells) {
        expect(x).toBeGreaterThanOrEqual(3);
        expect(x).toBeLessThanOrEqual(6);
        expect(y === 20 || y === 21).toBe(true);
      }
    }
  });
});

describe('movement and gravity', () => {
  it('starts with a piece and a full next queue', () => {
    const g = createGame({ seed: 5 });
    expect(g.active).not.toBeNull();
    expect(g.queue.length).toBeGreaterThanOrEqual(NEXT_COUNT);
    expect(g.active!.kind).toBe(sequence(5, 1)[0]);
    expect(g.queue.slice(0, 5)).toEqual(sequence(5, 6).slice(1));
  });
  it('moves left and right until the wall', () => {
    let g = gameWith('O');
    g = run(g, [{ t: 'leftWall' }]).state;
    expect(Math.min(...cellsOf(g.active!).map(([x]) => x))).toBe(0);
    g = run(g, [{ t: 'right' }]).state;
    expect(Math.min(...cellsOf(g.active!).map(([x]) => x))).toBe(1);
    g = run(g, [{ t: 'rightWall' }]).state;
    expect(Math.max(...cellsOf(g.active!).map(([x]) => x))).toBe(COLS - 1);
  });
  it('falls by elapsed time, not by calls', () => {
    const g = gameWith('T');
    const y0 = g.active!.y;
    // Level 1 = 1000 ms per row: one big step and many small steps end in the same place.
    const big = run(g, [], 3500).state;
    let small = g;
    for (let t = 100; t <= 3500; t += 100) small = run(small, [], t).state;
    expect(big.active!.y).toBe(y0 - 3);
    expect(small.active!.y).toBe(y0 - 3);
  });
  it('soft drop multiplies gravity', () => {
    const g = run(gameWith('T'), [{ t: 'softDrop', on: true }], 0).state;
    expect(run(g, [], 250).state.active!.y).toBe(g.active!.y - 5); // 1000 / 20 = 50 ms per row
  });
  it('hard drop locks at the ghost position and spawns the next piece', () => {
    const g = gameWith('I');
    const ghost = ghostOf(g)!;
    expect(ghost.y).toBe(1); // the I's bar is box row 1, so the box sits one above the floor
    const r = run(g, [{ t: 'hardDrop' }]);
    expect(locks(r.events)).toHaveLength(1);
    for (let x = 3; x <= 6; x++) expect(r.state.matrix[idx(x, 0)]).not.toBe(EMPTY);
    expect(r.state.active!.kind).toBe(g.queue[0]);
  });
});

describe('lock delay', () => {
  it('locks LOCK_DELAY_MS after touching down', () => {
    const g = land(gameWith('O'));
    expect(g.lockAt).not.toBeNull();
    const landed = g.lockAt!;
    expect(locks(run(g, [], landed + LOCK_DELAY_MS - 1).events)).toHaveLength(0);
    expect(locks(run(g, [], landed + LOCK_DELAY_MS).events)).toHaveLength(1);
  });
  it('moves on the ground reset the delay at most MAX_LOCK_RESETS times', () => {
    let g = land(gameWith('T'));
    let t = g.lastMs;
    let locked = false;
    for (let i = 0; i < MAX_LOCK_RESETS && !locked; i++) {
      t += LOCK_DELAY_MS - 50;
      const r = run(g, [{ t: i % 2 ? 'left' : 'right' }], t);
      locked = locks(r.events).length > 0;
      g = r.state;
    }
    expect(locked).toBe(false);
    expect(g.lockResets).toBe(MAX_LOCK_RESETS);
    expect(locks(run(g, [{ t: 'left' }], g.lockAt! + LOCK_DELAY_MS).events)).toHaveLength(1);
  });
});

describe('hold', () => {
  it('holds once per piece', () => {
    const g = createGame({ seed: 9 });
    const first = g.active!.kind;
    const r = run(g, [{ t: 'hold' }]);
    expect(r.state.hold).toBe(first);
    expect(r.state.active!.kind).toBe(g.queue[0]);
    const again = run(r.state, [{ t: 'hold' }]);
    expect(again.state.active!.kind).toBe(g.queue[0]);
    const afterLock = run(again.state, [{ t: 'hardDrop' }, { t: 'hold' }]).state;
    expect(afterLock.active!.kind).toBe(first);
  });
});

describe('rotation (SRS)', () => {
  it('rotates in place in open space and back', () => {
    const g = gameWith('T');
    const r = run(g, [{ t: 'cw' }]).state;
    expect(r.active!.rot).toBe(1);
    expect(run(r, [{ t: 'ccw' }]).state.active).toEqual(g.active);
  });
  it('kicks off the wall', () => {
    let g = gameWith('I');
    g = run(g, [{ t: 'cw' }, { t: 'leftWall' }]).state; // vertical I at the left wall
    const r = run(g, [{ t: 'ccw' }]).state;
    expect(r.active!.rot).toBe(0);
    expect(fits(r.matrix, r.active!)).toBe(true);
    expect(Math.min(...cellsOf(r.active!).map(([x]) => x))).toBe(0);
  });
  it('O never moves when rotating', () => {
    const g = gameWith('O');
    const r = run(g, [{ t: 'cw' }]).state;
    expect(cellsOf(r.active!).sort()).toEqual(cellsOf(g.active!).sort());
  });
  it('T-spin double: T into a slot with an overhang', () => {
    // Row 0: full except x=4,5? Build the classic TSD shape: rows 0 and 1, slot at column 1.
    let g = gameWith('T', { tspinBonus: true });
    g = withRows(g, [
      { y: 0, holes: [1] },
      { y: 1, holes: [0, 1, 2] },
    ]);
    const m = g.matrix.slice();
    m[idx(0, 2)] = GARBAGE; // overhang over the slot's left corner
    g = { ...g, matrix: m };
    // Place a T pointing down (rot 2) above the slot so a rotation finishes it: put it at rot 1 next to the slot.
    const t: ActivePiece = { kind: 'T', rot: 2, x: 0, y: 2 };
    expect(fits(g.matrix, t)).toBe(true);
    const spin = detectSpin(g.matrix, t, 0);
    expect(spin).toBe('full');
    // Lock it after a rotation: the engine detects the same and scores the T-spin table.
    g = { ...g, active: { kind: 'T', rot: 1, x: 0, y: 2 } };
    expect(fits(g.matrix, g.active!)).toBe(true);
    const r = run(g, [{ t: 'cw' }]);
    expect(r.state.active).toEqual(t);
    const lock = locks(run(r.state, [{ t: 'hardDrop' }]).events)[0];
    expect(lock.lines).toBe(2);
    expect(lock.spin).toBe('full');
    expect(lock.attack).toBe(4);
  });
  it('without the option a T-spin double sends the plain double', () => {
    const r = computeAttack({ lines: 2, spin: 'full', combo: 1, b2b: false, tspinBonus: false, suddenDeathStage: 0 });
    expect(r.attack).toBe(1);
    expect(r.clear).toBe('double');
  });
});

describe('line clears and attack', () => {
  it('clears full rows and drops the rest', () => {
    const m = emptyMatrix();
    for (let x = 0; x < COLS; x++) m[idx(x, 0)] = GARBAGE;
    m[idx(3, 1)] = 1;
    const r = clearLines(m);
    expect(r.lines).toBe(1);
    expect(r.matrix[idx(3, 0)]).toBe(1);
  });
  it('follows the plan table', () => {
    const at = (lines: number) => computeAttack({ lines, spin: 'none', combo: 1, b2b: false, tspinBonus: false, suddenDeathStage: 0 }).attack;
    expect([1, 2, 3, 4].map(at)).toEqual([0, 1, 2, 4]);
  });
  it('combo bonus 2-3 +1, 4-5 +2, 6+ +3', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(comboBonus)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
  it('back-to-back four-line clears get +1 from the second on', () => {
    const r = computeAttack({ lines: 4, spin: 'none', combo: 1, b2b: true, tspinBonus: false, suddenDeathStage: 0 });
    expect(r.attack).toBe(5);
    expect(computeAttack({ lines: 2, spin: 'none', combo: 1, b2b: true, tspinBonus: false, suddenDeathStage: 0 }).b2bNext).toBe(false);
  });
  it('sudden death adds its stage to every attack that sends something', () => {
    expect(computeAttack({ lines: 2, spin: 'none', combo: 1, b2b: false, tspinBonus: false, suddenDeathStage: 2 }).attack).toBe(3);
    expect(computeAttack({ lines: 1, spin: 'none', combo: 1, b2b: false, tspinBonus: false, suddenDeathStage: 2 }).attack).toBe(0);
  });
  it('a four-line clear in the engine sends 4 and sets b2b', () => {
    let g = gameWith('I');
    g = withRows(g, [0, 1, 2, 3].map((y) => ({ y, holes: [9] })));
    const r = run(g, [{ t: 'cw' }, { t: 'rightWall' }, { t: 'hardDrop' }]);
    const lock = locks(r.events)[0];
    expect(lock.lines).toBe(4);
    expect(lock.sent).toBe(4);
    expect(lock.perfectClear).toBe(true);
    expect(r.state.b2b).toBe(true);
  });
});

describe('garbage', () => {
  it('inserts lines with one hole column and pushes the stack up', () => {
    const m = emptyMatrix();
    m[idx(2, 0)] = 3;
    const r = insertGarbage(m, 2, 7);
    expect(r.overflow).toBe(false);
    expect(r.matrix[idx(2, 2)]).toBe(3);
    for (let y = 0; y < 2; y++) for (let x = 0; x < COLS; x++) expect(r.matrix[idx(x, y)]).toBe(x === 7 ? EMPTY : GARBAGE);
  });
  it('reports overflow when cells leave the top of the matrix', () => {
    const m = emptyMatrix();
    m[idx(0, ROWS - 1)] = 1;
    expect(insertGarbage(m, 1, 0).overflow).toBe(true);
  });
  it('queues, cancels against own attack first, then sends the rest', () => {
    let g = gameWith('I');
    g = receiveGarbage(g, { lines: 3, hole: 0, from: 'p2' });
    expect(pendingLines(g)).toBe(3);
    g = withRows(g, [0, 1, 2, 3].map((y) => ({ y, holes: [9] })));
    const lock = locks(run(g, [{ t: 'cw' }, { t: 'rightWall' }, { t: 'hardDrop' }]).events)[0];
    expect(lock.attack).toBe(4);
    expect(lock.cancelled).toBe(3);
    expect(lock.sent).toBe(1);
  });
  it('rises on a lock without a clear, at most 8 lines per lock', () => {
    let g = gameWith('O');
    g = receiveGarbage(g, { lines: 5, hole: 1, from: 'a' });
    g = receiveGarbage(g, { lines: 6, hole: 8, from: 'b' });
    const r = run(g, [{ t: 'hardDrop' }]);
    const lock = locks(r.events)[0];
    expect(lock.garbageIn).toBe(8);
    expect(pendingLines(r.state)).toBe(3);
    expect(r.state.pending).toEqual([{ lines: 3, hole: 8, from: 'b' }]);
    // Batches rise in arrival order, each pushed in under the last: the older one ends up on top.
    expect(r.state.matrix[idx(8, 0)]).toBe(EMPTY);
    expect(r.state.matrix[idx(1, 0)]).toBe(GARBAGE);
    expect(r.state.matrix[idx(1, 3)]).toBe(EMPTY);
    expect(stackHeight(r.state.matrix)).toBe(10); // 8 garbage + the O on top
  });
  it('tops out when the spawn is blocked', () => {
    let g = gameWith('O');
    g = receiveGarbage(g, { lines: 8, hole: 0, from: 'a' });
    g = receiveGarbage(g, { lines: 8, hole: 0, from: 'a' });
    g = receiveGarbage(g, { lines: 8, hole: 0, from: 'a' });
    let dead = false;
    for (let i = 0; i < 20 && !dead; i++) {
      const r = run(g, [{ t: 'hardDrop' }]);
      g = r.state;
      dead = r.events.some((e) => e.t === 'topOut');
    }
    expect(dead).toBe(true);
    expect(g.dead).toBe(true);
    expect(run(g, [{ t: 'left' }], 99999).state).toBe(g);
  });
});

describe('timing', () => {
  it('sudden death every 30 s from 2:00', () => {
    expect([0, 119_999, 120_000, 149_999, 150_000, 210_000].map(suddenDeathStage)).toEqual([0, 0, 1, 1, 2, 4]);
    expect(levelAt(0)).toBe(1);
    expect(levelAt(150_000)).toBe(3);
    expect(gravityMsPerRow(0)).toBe(1000);
    expect(gravityMsPerRow(150_000)).toBeLessThan(gravityMsPerRow(120_000));
  });
});

describe('handicap', () => {
  it('carries fractions so halves add up', () => {
    let carry = 0;
    const out: number[] = [];
    for (const lines of [1, 1, 1, 1]) {
      const r = scaleWithCarry(lines, 0.5, carry);
      carry = r.carry;
      out.push(r.lines);
    }
    expect(out).toEqual([0, 1, 0, 1]);
    expect(scaleWithCarry(4, 1, 0)).toEqual({ lines: 4, carry: 0 });
  });
  it('carries fractions at 75%: four 1-line attacks send 3, never more than the exact share', () => {
    let carry = 0;
    const out: number[] = [];
    for (const lines of [1, 1, 1, 1]) {
      const r = scaleWithCarry(lines, 0.75, carry);
      carry = r.carry;
      out.push(r.lines);
    }
    expect(out).toEqual([0, 1, 1, 1]);
    expect(carry).toBe(0);
  });
  it('75% over a long run stays within one line of the exact amount, for any attack size', () => {
    for (const size of [1, 2, 3, 4, 5, 7]) {
      let carry = 0;
      let sent = 0;
      for (let i = 1; i <= 200; i++) {
        const r = scaleWithCarry(size, 0.75, carry);
        carry = r.carry;
        sent += r.lines;
        expect(Math.abs(sent - i * size * 0.75)).toBeLessThan(1);
      }
    }
  });
  it('send 75% then receive 75% multiply (0.5625) with a carry per direction', () => {
    let c1 = 0;
    let c2 = 0;
    let got = 0;
    for (let i = 0; i < 16; i++) {
      const a = scaleWithCarry(4, 0.75, c1);
      c1 = a.carry;
      const b = scaleWithCarry(a.lines, 0.75, c2);
      c2 = b.carry;
      got += b.lines;
    }
    expect(got).toBe(36); // 16 x 4 x 0.5625
  });
});

describe('snapshot', () => {
  it('round-trips the visible board in 136 characters', () => {
    let g = createGame({ seed: 3 });
    for (let i = 0; i < 12; i++) g = run(g, [{ t: i % 2 ? 'leftWall' : 'rightWall' }, { t: 'hardDrop' }]).state;
    g = receiveGarbage(g, { lines: 2, hole: 4, from: 'x' });
    g = run(g, [{ t: 'hardDrop' }]).state;
    const s = encodeBoard(g.matrix);
    expect(s).toHaveLength(SNAPSHOT_LENGTH);
    expect(decodeBoard(s)).toEqual(g.matrix.slice(0, 200));
  });
  it('rejects malformed input', () => {
    expect(decodeBoard('abc')).toBeNull();
    expect(decodeBoard('!'.repeat(SNAPSHOT_LENGTH))).toBeNull();
  });
});

describe('handicap validation', () => {
  it('accepts the three steps for send and receive, nothing else', () => {
    for (const send of [1, 0.75, 0.5]) for (const receive of [1, 0.75, 0.5]) expect(isHandicap({ send, receive })).toBe(true);
    for (const bad of [0.6, 0.25, 0, 2, '0.5', null, undefined]) {
      expect(isHandicap({ send: bad, receive: 1 })).toBe(false);
      expect(isHandicap({ send: 1, receive: bad })).toBe(false);
    }
    expect(isHandicap({ send: 0.75 })).toBe(false);
  });
});

describe('protocol validation', () => {
  it('accepts well-formed client messages', () => {
    const cells = encodeBoard(emptyMatrix());
    for (const m of [
      { t: 'create', name: 'a', v: 1 },
      { t: 'join', code: 'ABCD', name: 'b', v: 1, token: 'x' },
      { t: 'ready', ready: true },
      { t: 'settings', settings: { winsToMatch: 5, tspinBonus: true } },
      { t: 'target', mode: 'manual', player: 'p2' },
      { t: 'board', cells, pending: 3, pieces: 10, hold: 'T' },
      { t: 'attack', lines: 4, seq: 0 },
      { t: 'dead', at: 1234 },
      { t: 'ping', n: 1 },
    ]) expect(parseClientMsg(JSON.stringify(m))).toEqual(m);
  });
  it('rejects malformed client messages', () => {
    for (const raw of ['nope', '[]', '{"t":"hack"}', '{"t":"ready"}', '{"t":"settings","settings":{"winsToMatch":9}}', '{"t":"attack","lines":0,"seq":0}', '{"t":"board","cells":"x","pending":0}', 'x'.repeat(5000)])
      expect(parseClientMsg(raw)).toBeNull();
  });
  it('checks server messages lightly', () => {
    expect(parseServerMsg('{"t":"pong","n":1,"serverNow":2}')).not.toBeNull();
    expect(parseServerMsg('{"t":"garbage","lines":0,"hole":1}')).toBeNull();
  });
  it('cleans names and codes', () => {
    expect(cleanName('  두  부 ')).toBe('두 부');
    expect(cleanName('')).toBeNull();
    expect(cleanName('x'.repeat(13))).toBeNull();
    expect(cleanCode('ab2c')).toBe('AB2C');
    expect(cleanCode('AB0C')).toBeNull();
  });
});

describe('restoreGame', () => {
  it('rebuilds the board, hold and the piece sequence from a snapshot', () => {
    let g = createGame({ seed: 77 });
    g = run(g, [{ t: 'hold' }]).state;
    for (let i = 0; i < 9; i++) g = run(g, [{ t: i % 2 ? 'leftWall' : 'rightWall' }, { t: 'hardDrop' }]).state;
    const cells = decodeBoard(encodeBoard(g.matrix))!;
    const r = restoreGame({ seed: 77, cells, pieces: g.stats.pieces, hold: g.hold, nowMs: 5000 });
    expect(r.active!.kind).toBe(g.active!.kind);
    expect(r.queue.slice(0, NEXT_COUNT)).toEqual(g.queue.slice(0, NEXT_COUNT));
    expect(r.hold).toBe(g.hold);
    expect(r.matrix.slice(0, 200)).toEqual(g.matrix.slice(0, 200));
    expect(r.lastMs).toBe(5000);
  });
});
