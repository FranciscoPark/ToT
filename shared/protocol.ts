/*
 * The wire protocol: every WebSocket message between a browser and the server, as JSON objects with a `t` tag.
 * docs/PLAN.md §4 explains when each one is sent. Change this file only through the base owner (every lane codes
 * against it); add a field as optional first so older clients keep working during a session.
 */

import type { PieceKind } from './pieces.ts';

export const PROTOCOL_VERSION = 1;

export type PlayerId = string;
export type RoomCode = string;

/** Room / match state machine (docs/PLAN.md §5). */
export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'roundEnd' | 'matchEnd';

/** How a player's attacks pick a target. With two players alive the server always targets the other one. */
export type TargetMode = 'random' | 'retaliate' | 'manual';
export const TARGET_MODES: readonly TargetMode[] = ['random', 'retaliate', 'manual'];

/** One handicap step: 1 = none, 0.75 = a quarter less, 0.5 = halved (docs/BALANCE.md 7.1: 50% alone overshoots). */
export type HandicapStep = 1 | 0.75 | 0.5;
export const HANDICAP_STEPS: readonly HandicapStep[] = [1, 0.75, 0.5];

/** Per-player handicap: multipliers on garbage this player sends / receives. */
export interface Handicap {
  send: HandicapStep;
  receive: HandicapStep;
}
export const NO_HANDICAP: Handicap = { send: 1, receive: 1 };

export interface RoomSettings {
  /** Round wins needed to win the match, 1-5 (default 3). */
  winsToMatch: number;
  /** Targeting modes players may choose; never empty. Default: all three. */
  allowedTargeting: TargetMode[];
  /** T-spins send the T-spin table (default off; the plain table stays the rule). */
  tspinBonus: boolean;
}

export interface PlayerView {
  id: PlayerId;
  name: string;
  /** Seat 0-5 in join order; opponents are laid out by seat. */
  seat: number;
  ready: boolean;
  connected: boolean;
  /** In the current round and not topped out. False in the lobby. */
  alive: boolean;
  /** Joined during a round: watches until the next one. */
  waiting: boolean;
  wins: number;
  handicap: Handicap;
  targetMode: TargetMode;
  /** Manual target (only used with targetMode 'manual'). */
  manualTarget: PlayerId | null;
}

export interface SpectatorView {
  id: PlayerId;
  name: string;
  connected: boolean;
}

/** The whole room as every member sees it; sent in full on every change (`room` message). */
export interface RoomView {
  code: RoomCode;
  phase: RoomPhase;
  hostId: PlayerId;
  settings: RoomSettings;
  players: PlayerView[];
  spectators: SpectatorView[];
  /** Current or last round number, 0 before the first. Counts on across matches: it identifies a round (start,
   * roundEnd, resume), so it is never reset. Show `matchRound` to players. */
  round: number;
  /** Which round of the current (or last) match this is, 1 = its first; 0 before the first. For display only.
   * Optional (added later): a view without it falls back to `round`. */
  matchRound?: number;
  /** Server clock (epoch ms) at which the current phase ends, when it has a fixed end (countdown, roundEnd). */
  phaseEndsAt: number | null;
}

export interface RoundStanding {
  player: PlayerId;
  /** 1 = winner. */
  place: number;
  /** Garbage lines this player sent this round. */
  sent: number;
  /** Survival time in ms (the winner: round length). */
  survivedMs: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Client -> server

export type ClientMsg =
  /** Create a room and become its host. */
  | { t: 'create'; name: string; v: number }
  /** Join by code. With `token` (from an earlier welcome) the server resumes that player instead. */
  /** `ack`: with a token, the highest reliable sequence number this client received (reliable.ts). */
  /** `fresh`: a reloaded page with no stream memory (the server restarts the stream). `reload`: a reloaded page that
   * restored its stream from sessionStorage. Either way the server re-sends what a reload loses (garbage after the
   * last board's `gid`, the last round/match result). */
  | { t: 'join'; code: RoomCode; name: string; v: number; token?: string; ack?: number; spectate?: boolean; fresh?: boolean; reload?: boolean }
  | { t: 'leave' }
  | { t: 'ready'; ready: boolean }
  /** Host only: partial settings. */
  | { t: 'settings'; settings: Partial<RoomSettings> }
  /** Host only. */
  | { t: 'handicap'; player: PlayerId; handicap: Handicap }
  /** Host only: lobby -> countdown, needs MIN_PLAYERS_TO_START ready players. */
  | { t: 'start' }
  /** Own targeting choice; `player` with mode 'manual' (keys 1-5 pick by opponent order). */
  | { t: 'target'; mode: TargetMode; player?: PlayerId | null }
  /** After every lock: the visible board (snapshot.ts), queued garbage, and enough to rebuild the game after a
   * page reload (restoreGame): pieces locked so far and the held piece. Unreliable, latest wins. */
  /** `gid`: the highest garbage id this client had taken in when it sent the board (so a reloaded page can be sent
   * the garbage after it again). */
  | { t: 'board'; cells: string; pending: number; pieces: number; hold: PieceKind | null; gid?: number }
  /** Garbage left after cancelling; the server picks the target. `seq` counts the sender's attacks this round. */
  | { t: 'attack'; lines: number; seq: number }
  /** Topped out; `at` = ms since round start. */
  | { t: 'dead'; at: number }
  /** After matchEnd: "다시 하기". When every seated player asked, the server starts a new match. */
  | { t: 'rematch' }
  /** Move between a seat and the spectators (lobby only; a seat only when one is free). */
  | { t: 'spectate'; on: boolean }
  /** Heartbeat and clock sync; answered with pong. */
  | { t: 'ping'; n: number };

// ---------------------------------------------------------------------------------------------------------------
// Server -> client

export type ErrorCode =
  | 'badMessage'
  | 'badVersion'
  | 'roomNotFound'
  | 'nameTaken'
  | 'nameInvalid'
  | 'notHost'
  | 'notEnoughPlayers'
  | 'wrongPhase'
  | 'badToken'
  | 'roomFull'
  | 'rateLimited'
  /** Another socket resumed this session; this one is closed. */
  | 'replaced';

export type ServerMsg =
  /** Answer to create/join: who you are. Keep `token` (sessionStorage) to resume within RECONNECT_GRACE_MS. */
  | {
      t: 'welcome';
      you: PlayerId;
      token: string;
      spectator: boolean;
      room: RoomView;
      serverNow: number;
      /** Base URLs friends on the same network can open (http://192.168.x.y:port); invite links use the first one
       * when this page was opened on localhost. Empty when the host has no LAN address. */
      lanUrls: string[];
      /** True when this answered a join with a valid token (same seat, same id), or a takeover (`retaken`). */
      resumed: boolean;
      /** A join without a token took over this nickname's held seat (decision #33): same seat and id, a new token, a
       * new stream (start the reliable channel over), and the game restores from the resume snapshot like a reload. */
      retaken?: boolean;
      /** Highest reliable sequence number the server received from this session (prunes the client's outbox). */
      ack: number;
    }
  /** Full room state after any change. */
  | { t: 'room'; room: RoomView }
  | { t: 'error'; code: ErrorCode; detail?: string }
  /** A round begins: everyone builds the same pieces from `seed` and starts at `startAt` (server epoch ms). */
  | { t: 'start'; round: number; seed: number; startAt: number; players: PlayerId[]; settings: RoomSettings }
  /** Someone's board after a lock (never echoed to its sender). Unreliable, latest wins. */
  | { t: 'board'; from: PlayerId; cells: string; pending: number }
  /** After a resume (join with a token): the round in progress, so the client can rejoin it. Sent after welcome. */
  | { t: 'resume'; round: RoundSnapshot | null }
  /** Garbage for you: queue it (engine receiveGarbage). `id` is unique in the round. */
  | { t: 'garbage'; id: number; lines: number; hole: number; from: PlayerId }
  /** Who targets whom right now (arrows and outlines); sent when it changes. */
  | { t: 'targets'; targets: Record<PlayerId, PlayerId | null> }
  /** Someone topped out (or timed out); `place` is their final place this round. */
  | { t: 'dead'; player: PlayerId; place: number; at: number }
  | { t: 'roundEnd'; round: number; winner: PlayerId | null; standings: RoundStanding[]; wins: Record<PlayerId, number>; matchOver: boolean; nextAt: number | null }
  | { t: 'matchEnd'; winner: PlayerId; wins: Record<PlayerId, number> }
  | { t: 'pong'; n: number; serverNow: number };

/** Everything a client needs to rejoin a round in progress (resume message). */
export interface RoundSnapshot {
  round: number;
  seed: number;
  /** Server epoch ms of the round start. */
  startAt: number;
  players: PlayerId[];
  settings: RoomSettings;
  alive: PlayerId[];
  /** The server's last copy of every board, including your own (for a page reload). */
  boards: Record<PlayerId, { cells: string; pending: number; pieces: number; hold: PieceKind | null; gid?: number }>;
  targets: Record<PlayerId, PlayerId | null>;
  /** Places of players already out, by id. */
  places: Record<PlayerId, number>;
}

export type ClientMsgType = ClientMsg['t'];
export type ServerMsgType = ServerMsg['t'];
export type ClientMsgOf<T extends ClientMsgType> = Extract<ClientMsg, { t: T }>;
export type ServerMsgOf<T extends ServerMsgType> = Extract<ServerMsg, { t: T }>;

export const DEFAULT_SETTINGS: RoomSettings = {
  winsToMatch: 3,
  allowedTargeting: ['random', 'retaliate', 'manual'],
  tspinBonus: false,
};

/** WebSocket path on the server. */
export const WS_PATH = '/ws';

/*
 * Delivery classes (docs/PLAN.md §6). Reliable messages are numbered, acked, resent until acked (also across a
 * reconnect) and delivered exactly once, in order. Latest-wins messages are never queued or resent: if the link is
 * down they are dropped, and the next one replaces them.
 */
const LATEST_WINS = new Set<string>(['board', 'ping', 'pong', 'room', 'targets']);
/** Handshake messages travel outside the stream (before a session exists, or to re-bind one). */
const HANDSHAKE = new Set<string>(['create', 'join', 'welcome']);

/** True when a message of this type goes over the reliable stream. */
export function isReliable(t: ClientMsgType | ServerMsgType | string): boolean {
  return !LATEST_WINS.has(t) && !HANDSHAKE.has(t);
}
