import type { PlayerId, RoundStanding, ServerMsgOf } from '../../shared/index.ts';
import type { Connection } from '../net/connection.ts';
import { store } from '../store/store.ts';

/*
 * Lines each player sent over the match so far, summed from the roundEnd messages (the server only reports one
 * round at a time). Kept outside React so it survives screen changes; a reload mid-match loses the earlier rounds
 * (the results screen then shows what it has).
 */

export interface Tally {
  sent: Record<PlayerId, number>;
  /** Each player's place in every round they played, in order. */
  places: Record<PlayerId, number[]>;
  rounds: number;
}

export function addRound(t: Tally, standings: RoundStanding[]): Tally {
  const sent = { ...t.sent };
  const places = { ...t.places };
  for (const s of standings) {
    sent[s.player] = (sent[s.player] ?? 0) + s.sent;
    places[s.player] = [...(places[s.player] ?? []), s.place];
  }
  return { sent, places, rounds: t.rounds + 1 };
}

const EMPTY: Tally = { sent: {}, places: {}, rounds: 0 };
let tally: Tally = EMPTY;
/** The match is over: the next `start` begins a new match, so the old tally goes. */
let closed = false;
const seen = new Set<number>();

function onRoundEnd(m: ServerMsgOf<'roundEnd'>) {
  // The room-wide round id (never reset, not the per-match number): a resent result counts once.
  const key = m.round;
  if (seen.has(key)) return;
  seen.add(key);
  tally = addRound(tally, m.standings);
}

export function getTally(): Tally {
  return tally;
}

export function resetTally(): void {
  tally = EMPTY;
  closed = false;
  seen.clear();
}

/** Keep the tally from one connection's messages (the app's, or a test's). */
export function tallyOn(conn: Pick<Connection, 'on'>): void {
  conn.on('roundEnd', onRoundEnd);
  conn.on('matchEnd', () => {
    closed = true;
  });
  // A rematch goes from matchEnd straight to the next start, never through the lobby: the start resets.
  conn.on('start', () => {
    if (closed) resetTally();
  });
  conn.on('room', (m) => {
    if (m.room.phase === 'lobby') resetTally();
  });
}

let wired = false;
/** Listen on the app's connection (idempotent). */
export function wireTally(): void {
  if (wired) return;
  wired = true;
  tallyOn(store.conn);
}
wireTally();
