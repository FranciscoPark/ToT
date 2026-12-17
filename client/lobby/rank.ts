import type { PlayerId } from '../../shared/index.ts';

/*
 * Match ranking, shared by the results screen and the match overlay. Order: round wins, then the better average
 * round placement (best placements over the match), then lines sent. Players equal on all three share a rank;
 * the next rank skips (1, 2, 2, 4), so ranks are 1..N and a tie only happens when the numbers really are equal.
 */

export interface RankInput {
  id: PlayerId;
  wins: number;
  /** Place in each round this player was in (1 = round winner). */
  places: readonly number[];
  sent: number;
}

const avg = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Infinity);

/** Better first. Returns 0 when the two are truly equal. */
export function compareRank(a: RankInput, b: RankInput): number {
  if (a.wins !== b.wins) return b.wins - a.wins;
  const pa = avg(a.places);
  const pb = avg(b.places);
  if (pa !== pb) return pa < pb ? -1 : 1;
  return b.sent - a.sent;
}

/** The input sorted best first (stable for ties), each with its rank. */
export function rankPlayers<T extends RankInput>(rows: readonly T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort(compareRank);
  const out: (T & { rank: number })[] = [];
  sorted.forEach((r, i) => out.push({ ...r, rank: i > 0 && compareRank(sorted[i - 1], r) === 0 ? out[i - 1].rank : i + 1 }));
  return out;
}
