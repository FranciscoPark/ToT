import { describe, expect, it } from 'vitest';
import { createGame, decodeBoard, LOCK_DELAY_MS, step, type GarbageBatch } from '../../../shared/index.ts';
import { InputHandler } from '../input.ts';
import { CATCHUP_MS, PlayLoop, type SinkMsg } from '../loop.ts';

const mk = (extra: Partial<ConstructorParameters<typeof PlayLoop>[0]> = {}) => {
  const sent: SinkMsg[] = [];
  const input = new InputHandler();
  const loop = new PlayLoop({ game: { seed: 7 }, input, send: (m) => sent.push(m), ...extra });
  return { loop, input, sent };
};


/** A board where a hard drop of the first piece (an O, pushed to the left wall) clears two rows. */
function clearingSetup(pending: GarbageBatch[]) {
  let seed = 1;
  for (; seed < 500; seed++) if (createGame({ seed }).active?.kind === 'O') break;
  const sent: SinkMsg[] = [];
  const input = new InputHandler();
  const loop = new PlayLoop({ game: { seed }, input, send: (m) => sent.push(m) });
  const m = loop.state.matrix.slice();
  for (let y = 0; y < 2; y++) for (let x = 2; x < 10; x++) m[y * 10 + x] = 8;
  loop.state = step({ ...loop.state, matrix: m, pending }, [{ t: 'leftWall' }], 0).state;
  return { loop, input, sent };
}

describe('PlayLoop catch-up', () => {
  it('a single late tick equals stepping in slices (background tab catches up)', () => {
    const a = mk();
    const b = mk();
    a.loop.tick(90_000);
    for (let t = 0; t <= 90_000; t += 16) b.loop.tick(t);
    b.loop.tick(90_000);
    expect(a.loop.state.stats.pieces).toBeGreaterThan(2);
    // Same gravity/lock rules by time: both stacked the same number of pieces and are in the same place.
    expect(a.loop.state.stats.pieces).toBe(b.loop.state.stats.pieces);
    expect(a.loop.state.dead).toBe(b.loop.state.dead);
    expect(a.loop.state.matrix).toEqual(b.loop.state.matrix);
  });

  it('time passing without frames still drops and locks pieces (not frozen)', () => {
    const { loop } = mk();
    loop.tick(45_000);
    expect(loop.state.stats.pieces).toBeGreaterThan(0);
  });

  it('long idle ends in top-out and sends dead exactly once', () => {
    const { loop, sent } = mk();
    loop.tick(10 * 60_000);
    loop.tick(10 * 60_000 + 5000);
    expect(loop.dead).toBe(true);
    expect(sent.filter((m) => m.t === 'dead')).toHaveLength(1);
  });

  it('does nothing before the round starts and discards early input', () => {
    const { loop, input } = mk();
    const before = loop.state;
    input.keyDown('Space', -500);
    loop.tick(-500);
    expect(loop.state).toBe(before);
    loop.tick(0);
    expect(loop.state.stats.pieces).toBe(0);
  });
});

describe('PlayLoop messages', () => {
  it('sends a board snapshot on lock, not on moves', () => {
    const { loop, input, sent } = mk();
    input.keyDown('ArrowLeft', 0);
    loop.tick(0);
    expect(sent).toEqual([]);
    input.keyDown('Space', 10);
    loop.tick(10);
    const board = sent.find((m) => m.t === 'board');
    expect(board).toBeTruthy();
    if (board?.t === 'board') {
      expect(decodeBoard(board.cells)).toHaveLength(200);
      expect(board.pieces).toBe(1);
      expect(board.pending).toBe(0);
    }
  });

  it('cancels an attack against queued garbage first: nothing is sent when it is all absorbed', () => {
    const { loop, input, sent } = clearingSetup([{ lines: 1, hole: 3, from: 'p2' }]);
    input.keyDown('Space', 0);
    loop.tick(0);
    expect(loop.state.stats.lines).toBe(2); // 2 lines = attack 1, absorbed by the 1 queued line
    expect(sent.filter((x) => x.t === 'attack')).toHaveLength(0);
    expect(loop.pending).toBe(0);
  });

  it('sends only the remainder: 1 attack minus 0 queued = 1 line', () => {
    const { loop, input, sent } = clearingSetup([]);
    input.keyDown('Space', 0);
    loop.tick(0);
    expect(sent.filter((x) => x.t === 'attack')).toEqual([{ t: 'attack', lines: 1, seq: 1 }]);
  });

  it('feeds incoming garbage into the pending queue and reports it in the snapshot', () => {
    let queue: GarbageBatch[] = [{ lines: 3, hole: 4, from: 'p9' }];
    const { loop, input, sent } = mk({ takeGarbage: () => queue.splice(0) });
    loop.tick(5);
    expect(loop.pending).toBe(3);
    input.keyDown('Space', 10);
    loop.tick(10); // no clear: the 3 lines rise
    expect(loop.pending).toBe(0);
    const board = sent.find((m) => m.t === 'board');
    expect(board && board.t === 'board' && board.pending).toBe(0);
    queue = [];
  });

  it('sends nothing without a sink (practice)', () => {
    const input = new InputHandler();
    const loop = new PlayLoop({ game: { seed: 3 }, input });
    input.keyDown('Space', 0);
    loop.tick(0);
    expect(loop.state.stats.pieces).toBe(1);
  });
});
