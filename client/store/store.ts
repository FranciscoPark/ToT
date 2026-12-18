import { useSyncExternalStore } from 'react';
import {
  decodeBoard,
  type PieceKind,
  type PlayerId,
  type RoomSettings,
  type RoomView,
  type ServerMsg,
  type ServerMsgOf,
  type VisibleBoard,
} from '../../shared/index.ts';
import { type ConnState, Connection } from '../net/connection.ts';

/*
 * The client store: one plain object that every screen reads with useStore(selector). Server messages change it
 * through reduce() (below, base-owned); the play lane writes only `local` through setLocal(). Garbage is an inbox,
 * not an event, so a remount never loses an attack: the play lane takes it with drainGarbage().
 */

export interface RoundInfo {
  round: number;
  seed: number;
  /** Server epoch ms of the start; local time = conn.toLocal(startAt). */
  startAt: number;
  players: PlayerId[];
  settings: RoomSettings;
  /** Resumed into a round already running (after a reconnect or reload). */
  resumed: boolean;
  /**
   * Nicknames of this round's players, kept from `start` until the next `start`: a player who leaves mid-round is
   * gone from the room view but keeps a place in this round's standings.
   */
  names?: Record<PlayerId, string>;
}

/** Names of `ids` known from this room view, added to `known` (a name already known is kept). */
function namesOf(ids: PlayerId[], room: RoomView | null, known: Record<PlayerId, string> = {}): Record<PlayerId, string> {
  const out = { ...known };
  for (const p of room?.players ?? []) if (ids.includes(p.id) && !(p.id in out)) out[p.id] = p.name;
  return out;
}

export interface OpponentBoard {
  cells: VisibleBoard;
  pending: number;
}

/** What the play lane publishes about its own board, for the HUD (garbage meter, top bar). */
export interface LocalPlay {
  /** Queued garbage lines on my board. */
  pending: number;
  /** Ms since round start, updated every frame while playing. */
  elapsedMs: number;
  /** Sudden death stage now (shared/timing.ts). */
  stage: number;
  /** My board topped out. */
  dead: boolean;
}

export interface ClientState {
  conn: ConnState;
  /** My player id and whether I only watch. */
  me: { id: PlayerId; spectator: boolean } | null;
  room: RoomView | null;
  lanUrls: string[];
  round: RoundInfo | null;
  /** Latest board of every other player this round. */
  boards: Record<PlayerId, OpponentBoard>;
  /** The server's copy of my own board, for rebuilding the game after a page reload (engine restoreGame). */
  ownBoard: { cells: string; pending: number; pieces: number; hold: PieceKind | null } | null;
  /** Garbage for me not yet taken by the play lane. */
  garbageInbox: ServerMsgOf<'garbage'>[];
  /** Who targets whom (outline + arrows). */
  targets: Record<PlayerId, PlayerId | null>;
  /** Final places of players out this round. */
  places: Record<PlayerId, number>;
  roundEnd: ServerMsgOf<'roundEnd'> | null;
  matchEnd: ServerMsgOf<'matchEnd'> | null;
  lastError: { code: string; at: number; detail?: string } | null;
  /**
   * The host badge moved to someone else while I was in the room (the host left or dropped). Lives here, not in a
   * screen, so it survives lobby -> game -> results. Never set by the first room view after joining or resuming.
   */
  hostChange: HostChange | null;
  /** When this tab took a held seat back by nickname (welcome.retaken), for a short notice; else null. */
  retakenAt: number | null;
  local: LocalPlay;
}

export interface HostChange {
  from: PlayerId;
  to: PlayerId;
  /** The new host's name, empty if the room view no longer lists them. */
  name: string;
  /** The new host is me. */
  self: boolean;
  at: number;
}

const EMPTY_LOCAL: LocalPlay = { pending: 0, elapsedMs: 0, stage: 0, dead: false };

export function initialState(): ClientState {
  return {
    conn: { status: 'idle', rttMs: 0, deadline: null },
    me: null,
    room: null,
    lanUrls: [],
    round: null,
    boards: {},
    ownBoard: null,
    garbageInbox: [],
    targets: {},
    places: {},
    roundEnd: null,
    matchEnd: null,
    lastError: null,
    hostChange: null,
    retakenAt: null,
    local: EMPTY_LOCAL,
  };
}

/** Apply one server message (pure). */
export function reduce(s: ClientState, msg: ServerMsg, now = Date.now()): ClientState {
  switch (msg.t) {
    case 'welcome':
      return { ...s, me: { id: msg.you, spectator: msg.spectator }, room: msg.room, lanUrls: msg.lanUrls, lastError: null, hostChange: null, retakenAt: msg.retaken ? now : null };
    case 'room': {
      // Seat <-> spectators moves (spectate message, a seat freed) only show in the room view.
      const spectator = s.me ? !msg.room.players.some((p) => p.id === s.me!.id) : false;
      const me = s.me && s.me.spectator !== spectator ? { ...s.me, spectator } : s.me;
      let hostChange = s.hostChange;
      const was = s.room?.hostId;
      if (was && was !== msg.room.hostId) {
        const host = [...msg.room.players, ...msg.room.spectators].find((p) => p.id === msg.room.hostId);
        hostChange = { from: was, to: msg.room.hostId, name: host?.name ?? '', self: msg.room.hostId === s.me?.id, at: now };
      }
      // A round player whose name this client did not have yet (rare: resumed before the room view): learn it. The
      // round object only changes when a name is added, so nothing keyed on it restarts.
      const missing = s.round?.players.filter((id) => !s.round!.names?.[id]) ?? [];
      const round = s.round && missing.some((id) => msg.room.players.some((p) => p.id === id)) ? { ...s.round, names: namesOf(s.round.players, msg.room, s.round.names) } : s.round;
      const next = { ...s, room: msg.room, me, hostChange, round };
      // Back in the lobby: the last round's state is over.
      if (msg.room.phase === 'lobby' && s.room?.phase !== 'lobby') return { ...next, round: null, boards: {}, places: {}, garbageInbox: [], roundEnd: null, ownBoard: null };
      return next;
    }
    case 'start':
      return {
        ...s,
        round: { round: msg.round, seed: msg.seed, startAt: msg.startAt, players: msg.players, settings: msg.settings, resumed: false, names: namesOf(msg.players, s.room) },
        boards: {},
        ownBoard: null,
        garbageInbox: [],
        places: {},
        roundEnd: null,
        matchEnd: null,
        local: EMPTY_LOCAL,
      };
    case 'resume': {
      if (!msg.round) return s;
      const r = msg.round;
      const boards: Record<PlayerId, OpponentBoard> = {};
      for (const [id, b] of Object.entries(r.boards)) {
        if (id === s.me?.id) continue;
        const cells = decodeBoard(b.cells);
        if (cells) boards[id] = { cells, pending: b.pending };
      }
      return {
        ...s,
        // resumed = "restore my own board": only for a round I play in (a mid-round joiner still gets the GO beat).
        round: { round: r.round, seed: r.seed, startAt: r.startAt, players: r.players, settings: r.settings, resumed: !!s.me && r.players.includes(s.me.id), names: namesOf(r.players, s.room) },
        boards,
        ownBoard: (s.me && r.boards[s.me.id]) || null,
        targets: r.targets,
        places: r.places,
      };
    }
    case 'board': {
      const cells = decodeBoard(msg.cells);
      if (!cells) return s;
      return { ...s, boards: { ...s.boards, [msg.from]: { cells, pending: msg.pending } } };
    }
    case 'garbage':
      return { ...s, garbageInbox: [...s.garbageInbox, msg] };
    case 'targets':
      return { ...s, targets: msg.targets };
    case 'dead':
      return { ...s, places: { ...s.places, [msg.player]: msg.place } };
    case 'roundEnd':
      return { ...s, roundEnd: msg };
    case 'matchEnd':
      return { ...s, matchEnd: msg };
    case 'error':
      return { ...s, lastError: { code: msg.code, at: now, ...(msg.detail && { detail: msg.detail }) } };
    case 'pong':
      return s;
  }
}

export interface Store {
  get(): ClientState;
  subscribe(fn: () => void): () => void;
  /** The play lane's own-board summary (merged). */
  setLocal(patch: Partial<LocalPlay>): void;
  /** Take all queued garbage (the play lane calls this every frame and feeds engine receiveGarbage). */
  drainGarbage(): ServerMsgOf<'garbage'>[];
  /** Clear the error banner. */
  clearError(): void;
  /** Swap the whole state (dev shells and tests only: client/app/devShell.ts). */
  replace(next: ClientState): void;
  readonly conn: Connection;
}

export function createStore(conn: Connection): Store {
  let state = initialState();
  const subs = new Set<() => void>();
  const set = (next: ClientState) => {
    if (next === state) return;
    state = next;
    for (const fn of subs) fn();
  };
  conn.onAny((msg) => set(reduce(state, msg)));
  conn.onState((c) => {
    // Left for good (idle) or gave up (lost): the room is gone, the screens go back to home.
    const gone = (c.status === 'idle' || c.status === 'lost') && state.room !== null;
    set(gone ? { ...initialState(), conn: c, lastError: state.lastError } : { ...state, conn: c });
  });
  return {
    conn,
    get: () => state,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    setLocal(patch) {
      set({ ...state, local: { ...state.local, ...patch } });
    },
    drainGarbage() {
      const out = state.garbageInbox;
      if (out.length) set({ ...state, garbageInbox: [] });
      return out;
    },
    clearError() {
      set({ ...state, lastError: null });
    },
    replace(next) {
      set(next);
    },
  };
}

/** The app's one store (and connection). Tests build their own with createStore(new Connection({...})). */
export const store: Store = createStore(new Connection());

/** Read a slice of the store; re-renders when that slice changes (compare with ===, so select stable values). */
export function useStore<T>(select: (s: ClientState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}

/** Send a message to the server (shorthand for store.conn.send). */
export const send: Connection['send'] = (msg) => store.conn.send(msg);
