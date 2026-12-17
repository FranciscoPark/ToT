import { describe, expect, it } from 'vitest';
import { rankPlayers } from '../rank.ts';

const P = (id: string, wins: number, places: number[], sent: number) => ({ id, wins, places, sent });

describe('rankPlayers', () => {
  it('five players with no wins are no longer all rank 2: placements, then lines sent break the tie', () => {
    const r = rankPlayers([
      P('a', 3, [1, 1, 1], 20),
      P('b', 0, [2, 3, 2], 5),
      P('c', 0, [3, 2, 3], 9),
      P('d', 0, [4, 4, 4], 9),
      P('e', 0, [5, 5, 5], 1),
      P('f', 0, [6, 6, 6], 0),
    ]);
    expect(r.map((x) => [x.id, x.rank])).toEqual([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5], ['f', 6]]);
  });
  it('wins come first, even over a better average placement', () => {
    const r = rankPlayers([P('x', 1, [6, 6, 1], 0), P('y', 0, [2, 2, 2], 99)]);
    expect(r.map((x) => x.id)).toEqual(['x', 'y']);
  });
  it('same placements, more lines sent wins', () => {
    const r = rankPlayers([P('x', 0, [2, 3], 4), P('y', 0, [2, 3], 7)]);
    expect(r.map((x) => [x.id, x.rank])).toEqual([['y', 1], ['x', 2]]);
  });
  it('only truly equal players share a rank, and the next rank skips', () => {
    const r = rankPlayers([P('x', 1, [1, 2], 3), P('y', 1, [1, 2], 3), P('z', 0, [3, 3], 0)]);
    expect(r.map((x) => x.rank)).toEqual([1, 1, 3]);
  });
  it('a player with no recorded rounds ranks below equals with rounds, and nobody crashes on empty', () => {
    expect(rankPlayers([P('x', 0, [], 0), P('y', 0, [4], 0)]).map((x) => x.id)).toEqual(['y', 'x']);
    expect(rankPlayers([])).toEqual([]);
  });
});
