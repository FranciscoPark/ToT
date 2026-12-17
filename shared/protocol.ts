/*
 * The wire protocol: every WebSocket message between a browser and the server, as JSON objects with a `t` tag.
 * docs/PLAN.md §4 explains when each one is sent. Change this file only through the base owner (every lane codes
 * against it); add a field as optional first so older clients keep working during a session.
 */

export const PROTOCOL_VERSION = 1;

export type PlayerId = string;
export type RoomCode = string;

/** Room / match state machine (docs/PLAN.md §5). */
export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'roundEnd' | 'matchEnd';

/** How a player's attacks pick a target. With two players alive the server always targets the other one. */
export type TargetMode = 'random' | 'retaliate' | 'manual';
export const TARGET_MODES: readonly TargetMode[] = ['random', 'retaliate', 'manual'];

/** Per-player handicap: multipliers on garbage this player sends / receives. 1 = none, 0.5 = halved. */
export interface Handicap {
  send: 1 | 0.5;
  receive: 1 | 0.5;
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
  /** Current or last round number, 0 before the first. */
  round: number;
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
  | { t: 'join'; code: RoomCode; name: string; v: number; token?: string; spectate?: boolean }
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
  /** After every lock: the visible board (snapshot.ts) and the queued garbage. */
  | { t: 'board'; cells: string; pending: number }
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
  | 'rateLimited';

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
    }
  /** Full room state after any change. */
  | { t: 'room'; room: RoomView }
  | { t: 'error'; code: ErrorCode; detail?: string }
  /** A round begins: everyone builds the same pieces from `seed` and starts at `startAt` (server epoch ms). */
  | { t: 'start'; round: number; seed: number; startAt: number; players: PlayerId[]; settings: RoomSettings }
  /** Someone's board after a lock (never echoed to its sender). */
  | { t: 'board'; from: PlayerId; cells: string; pending: number }
  /** Garbage for you: queue it (engine receiveGarbage). `id` is unique in the round. */
  | { t: 'garbage'; id: number; lines: number; hole: number; from: PlayerId }
  /** Who targets whom right now (arrows and outlines); sent when it changes. */
  | { t: 'targets'; targets: Record<PlayerId, PlayerId | null> }
  /** Someone topped out (or timed out); `place` is their final place this round. */
  | { t: 'dead'; player: PlayerId; place: number; at: number }
  | { t: 'roundEnd'; round: number; winner: PlayerId | null; standings: RoundStanding[]; wins: Record<PlayerId, number>; matchOver: boolean; nextAt: number | null }
  | { t: 'matchEnd'; winner: PlayerId; wins: Record<PlayerId, number> }
  | { t: 'pong'; n: number; serverNow: number };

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
