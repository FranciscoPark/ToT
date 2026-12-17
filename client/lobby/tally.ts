import type { PlayerId, RoundStanding, ServerMsgOf } from '../../shared/index.ts';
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

let wired = false;
/** Listen on the app's connection (idempotent). */
export function wireTally(): void {
  if (wired) return;
  wired = true;
  store.conn.on('roundEnd', onRoundEnd);
  store.conn.on('matchEnd', () => {
    closed = true;
  });
  store.conn.on('start', () => {
    if (closed) resetTally();
  });
  store.conn.on('room', (m) => {
    if (m.room.phase === 'lobby') resetTally();
  });
}
wireTally();
