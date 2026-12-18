import { DEFAULT_SETTINGS, encodeBoard, COLS, VISIBLE_ROWS, NO_HANDICAP, type PlayerView, type RoomPhase, type RoomView, type ServerMsg, type TargetMode } from '../../../shared/index.ts';
import type { ConnState } from '../../net/connection.ts';
import type { LocalPlay, Store } from '../../store/store.ts';

/*
 * Fake client states for the HUD tests and the preview page: a scenario is a list of server messages (run through the
 * real store reducer), plus an optional connection state and own-board summary. Time-dependent parts take `now`.
 */

export interface Scenario {
  msgs: ServerMsg[];
  conn?: ConnState;
  local?: Partial<LocalPlay>;
}

export interface ScenarioOptions {
  /** Players in the round (2-6); seat i is `p<i+1>`. */
  players: number;
  /** I am a spectator watching this round (my id is `spec`). */
  spectator?: boolean;
  phase?: RoomPhase;
  /** Room-wide round id (default 3). */
  round?: number;
  /** Which round of the match this is; left out, the room view has none (old servers). */
  matchRound?: number;
  now?: number;
  /** Elapsed ms of the round when phase is playing. */
  elapsedMs?: number;
  /** Players already out: id -> place. */
  out?: Record<string, number>;
  /** Who aims at whom (default: everyone aims at p1, p1 aims at p2). */
  targets?: Record<string, string | null>;
  myMode?: TargetMode;
  pending?: number;
  disconnected?: string[];
  conn?: ConnState;
  allowed?: TargetMode[];
  seed?: number;
  /** 12-character nicknames (the longest allowed). */
  longNames?: boolean;
  /** I hold a seat but am not in the round (one more seat after the players, `p<players+1>`): 'late' = joined
   * mid-round (waiting for the next round), 'match' = was not ready when the match started. */
  sitOut?: 'late' | 'match';
}

export const NAMES = ['나', '민준', '서연', '하준', '지우', '도윤'];

/** A believable stack: `height` rows with a gap column that moves per row. */
export function stackBoard(height: number, seed = 0): string {
  const cells = new Array<number>(COLS * VISIBLE_ROWS).fill(0);
  for (let y = 0; y < Math.min(height, VISIBLE_ROWS); y++) for (let x = 0; x < COLS; x++) if (x !== (y * 3 + seed) % COLS) cells[y * COLS + x] = ((x + y + seed) % 7) + 1;
  if (height > 2) cells[0] = 8;
  return encodeBoard(cells);
}

export function playerViews(n: number, opts: Pick<ScenarioOptions, 'out' | 'myMode' | 'disconnected' | 'longNames' | 'sitOut'> = {}): PlayerView[] {
  const views = Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: opts.longNames ? `${NAMES[i]}가나다라마바사아자차카${i}`.slice(0, 12) : NAMES[i],
    seat: i,
    ready: true,
    connected: !opts.disconnected?.includes(`p${i + 1}`),
    alive: !(opts.out && `p${i + 1}` in opts.out),
    waiting: false,
    wins: i % 3,
    handicap: NO_HANDICAP,
    targetMode: (i === 0 ? opts.myMode ?? 'random' : 'random') as TargetMode,
    manualTarget: null,
  }));
  if (opts.sitOut) views.push({ ...views[0], id: `p${n + 1}`, name: NAMES[n], seat: n, ready: false, alive: false, waiting: opts.sitOut === 'late', wins: 0, targetMode: 'random' });
  return views;
}

export function scenario(o: ScenarioOptions): Scenario {
  const now = o.now ?? Date.now();
  const phase = o.phase ?? 'playing';
  const roundNo = o.round ?? 3;
  const ids = Array.from({ length: o.players }, (_, i) => `p${i + 1}`);
  const meId = o.spectator ? 'spec' : o.sitOut ? `p${o.players + 1}` : 'p1';
  const startAt = phase === 'countdown' ? now + 2500 : now - (o.elapsedMs ?? 40_000);
  const settings = { ...DEFAULT_SETTINGS, allowedTargeting: o.allowed ?? DEFAULT_SETTINGS.allowedTargeting };
  const room = (p: RoomPhase): RoomView => ({
    code: 'K7M2',
    phase: p,
    hostId: 'p1',
    settings,
    players: playerViews(o.players, o),
    spectators: o.spectator ? [{ id: 'spec', name: '관전', connected: true }] : [],
    round: roundNo,
    matchRound: o.matchRound,
    phaseEndsAt: phase === 'roundEnd' ? now + 4000 : phase === 'countdown' ? startAt : null,
  });
  const msgs: ServerMsg[] = [
    { t: 'welcome', you: meId, token: 'tok', spectator: !!o.spectator, room: room('lobby'), serverNow: now, lanUrls: [], resumed: false, ack: 0 },
    { t: 'room', room: room('lobby') },
    { t: 'start', round: roundNo, seed: o.seed ?? 1, startAt, players: ids, settings },
    { t: 'room', room: room(phase) },
  ];
  ids.forEach((id, i) => {
    if (id !== meId) msgs.push({ t: 'board', from: id, cells: stackBoard(3 + i * 2, i), pending: i % 3 });
  });
  const targets: Record<string, string | null> = o.targets ?? Object.fromEntries(ids.map((id) => [id, id === 'p1' ? 'p2' : 'p1']));
  msgs.push({ t: 'targets', targets });
  for (const [id, place] of Object.entries(o.out ?? {})) msgs.push({ t: 'dead', player: id, place, at: now });
  if (phase === 'roundEnd') {
    msgs.push({
      t: 'roundEnd',
      round: roundNo,
      winner: 'p2',
      standings: ids.map((id, i) => ({ player: id, place: id === 'p2' ? 1 : i + 2 - (i > 1 ? 1 : 0), sent: 10 - i, survivedMs: 90_000 - i * 5000 })),
      wins: Object.fromEntries(ids.map((id, i) => [id, i === 1 ? 2 : i % 2])),
      matchOver: false,
      nextAt: now + 4000,
    });
  }
  return { msgs, conn: o.conn, local: { pending: o.pending ?? 0, dead: !!o.out?.p1 } };
}

/** Feed a scenario through the real store (the connection's message handlers, so the real reducer runs). */
export function applyScenario(store: Store, sc: Scenario): void {
  const conn = store.conn as unknown as { handlers: Map<string, Set<(m: ServerMsg) => void>>; setState(s: ConnState): void };
  for (const m of sc.msgs) for (const fn of conn.handlers.get('*') ?? []) fn(m);
  conn.setState(sc.conn ?? { status: 'connected', rttMs: 42, deadline: null });
  store.setLocal({ pending: 0, dead: false, ...sc.local });
}

export function emitTo(store: Store, m: ServerMsg): void {
  const conn = store.conn as unknown as { handlers: Map<string, Set<(m: ServerMsg) => void>> };
  // Like Connection.dispatch: handlers of the message's own type first (on('garbage', ...)), then the catch-all reducer.
  for (const fn of conn.handlers.get(m.t) ?? []) fn(m);
  for (const fn of conn.handlers.get('*') ?? []) fn(m);
}
