import {
  encodeBoard,
  type Handicap,
  NO_HANDICAP,
  type PlayerView,
  type RoomPhase,
  type RoomView,
  type ServerMsg,
  DEFAULT_SETTINGS,
  GARBAGE,
  COLS,
  VISIBLE_ROWS,
  PIECE_KINDS,
} from '../../shared/index.ts';
import { type ClientState, initialState, reduce, store } from '../store/store.ts';

/*
 * DEV only (App.tsx loads this when the URL has ?shell=): fills the store with a made-up room so the room, game
 * and results screens can be looked at and styled without a server. ?shell=room|game|results, optional
 * &players=2..6. The game shell starts a local round from a fixed seed, so the own board is playable.
 */

const NAMES = ['Mira', 'Jun', 'Sora', 'Ha', 'Doyun', 'Eun'];

/** A board with a ragged stack of `height` rows, so the opponent rails show something. */
function stackedBoard(height: number, seed: number): string {
  const cells: number[] = new Array(COLS * VISIBLE_ROWS).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < COLS; x++) {
      const h = (x * 7 + y * 13 + seed * 5) % 11;
      if (h !== 0) cells[y * COLS + x] = h > 8 ? GARBAGE : 1 + (h % PIECE_KINDS.length);
    }
  }
  return encodeBoard(cells);
}

function player(i: number, ready: boolean, phase: RoomPhase): PlayerView {
  const handicap: Handicap = i === 2 ? { send: 0.5, receive: 1 } : NO_HANDICAP;
  return {
    id: `p${i}`,
    name: NAMES[i],
    seat: i,
    ready,
    connected: i !== 3,
    alive: phase !== 'lobby' && i !== 4,
    waiting: false,
    wins: i === 0 ? 2 : i === 1 ? 1 : 0,
    handicap,
    targetMode: 'random',
    manualTarget: null,
  };
}

export function mockState(kind: string, count = 4, now = Date.now()): ClientState {
  const n = Math.min(6, Math.max(2, count));
  const phase: RoomPhase = kind === 'game' ? 'playing' : kind === 'results' ? 'matchEnd' : 'lobby';
  const room: RoomView = {
    code: 'K7QM',
    phase,
    hostId: 'p0',
    settings: { ...DEFAULT_SETTINGS },
    players: Array.from({ length: n }, (_, i) => player(i, phase === 'lobby' ? i < 2 : true, phase)),
    spectators: phase === 'lobby' ? [{ id: 's0', name: 'Guest', connected: true }] : [],
    round: phase === 'lobby' ? 0 : 3,
    phaseEndsAt: null,
  };
  const msgs: ServerMsg[] = [
    { t: 'welcome', you: 'p1', token: 'dev', spectator: false, room, serverNow: now, lanUrls: ['http://192.168.0.10:5173'], resumed: false, ack: 0 },
  ];
  if (phase === 'playing') {
    const ids = room.players.map((p) => p.id);
    msgs.push({ t: 'start', round: 3, seed: 12345, startAt: now + 3000, players: ids, settings: room.settings });
    for (let i = 0; i < n; i++) if (i !== 1) msgs.push({ t: 'board', from: `p${i}`, cells: stackedBoard(4 + ((i * 3) % 9), i), pending: i });
    msgs.push({ t: 'targets', targets: { p0: 'p1', p1: 'p2', p2: 'p1', ...(n > 3 ? { p3: 'p0' } : {}) } });
    if (n > 4) msgs.push({ t: 'dead', player: 'p4', place: n, at: 40_000 });
  }
  if (phase === 'matchEnd') {
    const wins = Object.fromEntries(room.players.map((p) => [p.id, p.wins]));
    msgs.push({ t: 'matchEnd', winner: 'p0', wins: { ...wins, p0: 3 } });
  }
  let s = initialState();
  for (const m of msgs) s = reduce(s, m, now);
  return { ...s, conn: { status: 'connected', rttMs: 34, deadline: null } };
}

export function applyShell(kind: string): void {
  const p = Number(new URLSearchParams(location.search).get('players')) || 4;
  store.replace(mockState(kind, p));
}
