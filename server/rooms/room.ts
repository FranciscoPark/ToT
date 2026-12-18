import {
  COLS,
  COUNTDOWN_MS,
  type Clock,
  type Handicap,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  NO_HANDICAP,
  type PieceKind,
  type PlayerId,
  type PlayerView,
  LOBBY_SEAT_HOLD_MS,
  MAX_ABSENT_ROUNDS,
  RECONNECT_GRACE_MS,
  type RoomPhase,
  type RoomSettings,
  type RoomView,
  type RoundSnapshot,
  type RoundStanding,
  ROUND_RESULT_MS,
  scaleWithCarry,
  type ServerMsg,
  type ServerMsgOf,
  type TargetMode,
} from '../../shared/index.ts';
import type { RoomService, Session } from '../hub.ts';

/*
 * One room and its match state machine (docs/PLAN.md §5):
 *   lobby -> countdown (3 s, `start` sent with seed + startAt) -> playing -> roundEnd (5 s) -> countdown | matchEnd
 *   matchEnd -> countdown (everyone seated asked for a rematch, or the host starts) | lobby (after MATCH_END_MS)
 * Every timer the room owns lives in `timers` so dispose() clears them all (no leaks when a room is dropped).
 * The room never sees a socket: it talks to Sessions, whose reliable messages survive reconnects (server/hub.ts).
 */

/** After the second-to-last player tops out, wait this long for the survivor's own `dead` (simultaneous top-out). */
export const ROUND_SETTLE_MS = 250;
/** The final result stays this long before the room goes back to the lobby on its own. */
export const MATCH_END_MS = 15_000;
/** A room with nobody connected is removed after this long. */
export const EMPTY_ROOM_MS = 10_000;
/** Board relays per player per second; more are dropped (a flooding client must not multiply into the room). */
export const MAX_BOARDS_PER_SEC = 30;

/** Every phase length a room uses. Production uses the defaults; tests may shorten them (bounded work, not time). */
export interface RoomTimings {
  countdownMs: number;
  roundResultMs: number;
  graceMs: number;
  settleMs: number;
  matchEndMs: number;
  lobbyHoldMs: number;
  emptyRoomMs: number;
}

export const DEFAULT_TIMINGS: RoomTimings = {
  countdownMs: COUNTDOWN_MS,
  roundResultMs: ROUND_RESULT_MS,
  graceMs: RECONNECT_GRACE_MS,
  settleMs: ROUND_SETTLE_MS,
  matchEndMs: MATCH_END_MS,
  lobbyHoldMs: LOBBY_SEAT_HOLD_MS,
  emptyRoomMs: EMPTY_ROOM_MS,
};

export interface RoomEnv {
  /** Phase lengths (DEFAULT_TIMINGS unless a test shortens them). */
  timings?: RoomTimings;
  clock: Clock;
  /** Uniform 0..1 (seeded in tests). */
  random: () => number;
  log: (line: string) => void;
  /** The room asks to be dropped (empty): the service removes it and forgets its sessions. */
  close: (room: Room) => void;
  /** A member is gone for good: its token stops working. */
  forget: (s: Session) => void;
}

interface Member {
  s: Session;
  name: string;
  /** Join order (host migration picks the smallest). */
  order: number;
  /** Seat 0-5, or null for a spectator. */
  seat: number | null;
  ready: boolean;
  wins: number;
  handicap: Handicap;
  targetMode: TargetMode;
  manualTarget: PlayerId | null;
  /** Seated during a match it does not play yet: joins at the next round. */
  waiting: boolean;
  /** Plays in the current match. */
  inMatch: boolean;
  connected: boolean;
  /** Disconnected past the grace: the seat, name and wins are held, the player sits out rounds until back. */
  absent: boolean;
  /** Rounds in a row that ended with this player absent (released at MAX_ABSENT_ROUNDS). */
  absentRounds: number;
  rematch: boolean;
  sendCarry: number;
  recvCarry: number;
  boardWindow: number;
  boardCount: number;
}

interface Round {
  n: number;
  seed: number;
  startAt: number;
  players: PlayerId[];
  alive: Set<PlayerId>;
  places: Map<PlayerId, number>;
  /** ms since round start when each player went out. */
  outAt: Map<PlayerId, number>;
  boards: Map<PlayerId, { cells: string; pending: number; pieces: number; hold: PieceKind | null; gid?: number }>;
  /** Every garbage message sent this round, by target (a reloaded page gets the ones after its last board again). */
  garbageLog: Map<PlayerId, ServerMsgOf<'garbage'>[]>;
  targets: Record<PlayerId, PlayerId | null>;
  /** Pre-rolled random target per player, so the arrows show who the next attack hits. */
  rolled: Map<PlayerId, PlayerId>;
  lastAttacker: Map<PlayerId, PlayerId>;
  sent: Map<PlayerId, number>;
  garbageId: number;
  ended: boolean;
}

/** Garbage accounting, for tests and logs: lines the server routed, before and after handicaps. */
export interface RoomStats {
  attacks: number;
  attackLines: number;
  garbageMsgs: number;
  garbageLines: number;
  rounds: number;
  matches: number;
}

export class Room {
  readonly code: string;
  phase: RoomPhase = 'lobby';
  hostId: PlayerId;
  settings: RoomSettings;
  readonly members = new Map<PlayerId, Member>();
  readonly stats: RoomStats = { attacks: 0, attackLines: 0, garbageMsgs: 0, garbageLines: 0, rounds: 0, matches: 0 };
  private round: Round | null = null;
  private lastResult: ServerMsgOf<'roundEnd'> | null = null;
  private lastMatch: ServerMsgOf<'matchEnd'> | null = null;
  /** Round id, room-wide and never reset (start/roundEnd/resume/garbage key on it). */
  private roundNo = 0;
  /** Round of the current match, for display (RoomView.matchRound): 1 again at every new match. */
  private matchRound = 0;
  private phaseEndsAt: number | null = null;
  private nextOrder = 0;
  private phaseTimer: unknown = null;
  private settleTimer: unknown = null;
  private emptyTimer: unknown = null;
  private readonly graceTimers = new Map<PlayerId, unknown>();
  /** Lobby release timers for held seats. */
  private readonly holdTimers = new Map<PlayerId, unknown>();
  private disposed = false;
  private readonly env: RoomEnv;
  private readonly t: RoomTimings;

  constructor(code: string, host: Session, name: string, settings: RoomSettings, env: RoomEnv) {
    this.code = code;
    this.env = env;
    this.t = env.timings ?? DEFAULT_TIMINGS;
    this.settings = settings;
    this.hostId = host.id;
    this.addMember(host, name, false);
  }

  // ---------------------------------------------------------------------------------------------------------
  // Views

  view(): RoomView {
    const ms = [...this.members.values()];
    const players: PlayerView[] = ms
      .filter((m) => m.seat !== null)
      .sort((a, b) => a.seat! - b.seat!)
      .map((m) => ({
        id: m.s.id,
        name: m.name,
        seat: m.seat!,
        ready: m.ready,
        connected: m.connected,
        alive: !!this.round && !this.round.ended && this.round.alive.has(m.s.id),
        waiting: m.waiting,
        wins: m.wins,
        handicap: m.handicap,
        targetMode: m.targetMode,
        manualTarget: m.manualTarget,
      }));
    const spectators = ms.filter((m) => m.seat === null).sort((a, b) => a.order - b.order).map((m) => ({ id: m.s.id, name: m.name, connected: m.connected }));
    return { code: this.code, phase: this.phase, hostId: this.hostId, settings: this.settings, players, spectators, round: this.roundNo, matchRound: this.matchRound, phaseEndsAt: this.phaseEndsAt };
  }

  snapshot(): RoundSnapshot | null {
    const r = this.round;
    if (!r || r.ended) return null;
    return {
      round: r.n,
      seed: r.seed,
      startAt: r.startAt,
      players: [...r.players],
      settings: this.settings,
      alive: [...r.alive],
      boards: Object.fromEntries(r.boards),
      targets: { ...r.targets },
      places: Object.fromEntries(r.places),
    };
  }

  isSpectator(id: PlayerId): boolean {
    return this.members.get(id)?.seat === null;
  }

  /** The member with this nickname (case-insensitive), if any: the one comparison for "same name". */
  private byName(name: string): Member | undefined {
    const key = name.toLocaleLowerCase();
    for (const m of this.members.values()) if (m.name.toLocaleLowerCase() === key) return m;
    return undefined;
  }

  nameTaken(name: string): boolean {
    return this.byName(name) !== undefined;
  }

  /**
   * The session holding this nickname's seat while its player is disconnected, if any. Disconnected means the
   * server saw the socket close (a closed tab, or the heartbeat timeout closing a silent one): `connected` false
   * from `disconnected()` until a resume or takeover. A socket that is silent but not timed out yet is still
   * connected, so its name stays plainly taken. Decision #33: a join with this name takes the seat over.
   */
  heldSession(name: string): Session | undefined {
    const m = this.byName(name);
    return m && !m.connected ? m.s : undefined;
  }

  get connectedCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.connected) n++;
    return n;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Membership

  /** Add a member: a seat when one is free (and not asked to watch), else a spectator. Returns spectator?. */
  addMember(s: Session, name: string, spectate: boolean): boolean {
    const seat = spectate ? null : this.freeSeat();
    const inGame = this.phase !== 'lobby';
    const m: Member = {
      s,
      name,
      order: this.nextOrder++,
      seat,
      ready: false,
      wins: 0,
      handicap: { ...NO_HANDICAP },
      targetMode: this.settings.allowedTargeting[0],
      manualTarget: null,
      waiting: seat !== null && inGame,
      inMatch: false,
      connected: true,
      absent: false,
      absentRounds: 0,
      rematch: false,
      sendCarry: 0,
      recvCarry: 0,
      boardWindow: 0,
      boardCount: 0,
    };
    this.members.set(s.id, m);
    s.name = name;
    s.roomCode = this.code;
    this.cancelEmpty();
    this.reclaimHost();
    return seat === null;
  }

  /** The member is gone for good (leave message, or a held seat released). */
  removeMember(id: PlayerId): void {
    const m = this.members.get(id);
    if (!m) return;
    this.clearGrace(id);
    this.clearHold(id);
    this.members.delete(id);
    if (this.round && !this.round.ended && this.round.alive.has(id)) this.eliminate(id, this.elapsed());
    this.env.forget(m.s);
    if (this.members.size === 0) {
      this.env.close(this);
      return;
    }
    if (this.hostId === id) this.migrateHost();
    // A match with fewer than two players left cannot go on.
    if (this.phase !== 'lobby' && this.matchPlayers().length < MIN_PLAYERS_TO_START && !(this.round && !this.round.ended)) this.toLobby();
    this.checkRematch();
    this.checkEmpty();
    this.broadcastRoom();
  }

  disconnected(id: PlayerId): void {
    const m = this.members.get(id);
    if (!m) return;
    m.connected = false;
    this.clearGrace(id);
    this.graceTimers.set(
      id,
      this.env.clock.setTimeout(() => {
        this.graceTimers.delete(id);
        this.lapse(id);
      }, this.t.graceMs),
    );
    this.checkEmpty();
    this.broadcastRoom();
  }

  /**
   * The member's socket is back: welcome resumed, then the round in progress. `retaken`: it came back by nickname
   * (decision #33), on a fresh stream; the rest is the same as a token resume after a page reload.
   */
  resumed(s: Session, retaken = false): void {
    const m = this.members.get(s.id);
    if (!m) {
      s.error('roomNotFound');
      return;
    }
    m.s = s;
    m.connected = true;
    m.absent = false;
    m.absentRounds = 0;
    this.clearGrace(s.id);
    this.clearHold(s.id);
    this.cancelEmpty();
    s.welcome(this.view(), { spectator: m.seat === null, resumed: true, ...(retaken && { retaken }) });
    s.send({ t: 'resume', round: this.snapshot() });
    if (s.reloaded) this.redeliver(s);
    // After the welcome: the room broadcast then shows the change, so the new host gets the "you are host" notice.
    this.reclaimHost();
    this.broadcastRoom();
  }

  /**
   * A reloaded page only has the resume snapshot: its own board as of its last `board` message (with `gid`, the last
   * garbage it had taken in). Send it the garbage after that again, except what the stream replays anyway (still
   * unacked), so every garbage message reaches the game exactly once. Also the result it may have missed.
   */
  private redeliver(s: Session) {
    const r = this.round;
    if (r && !r.ended && r.players.includes(s.id)) {
      const gid = r.boards.get(s.id)?.gid ?? 0;
      const replayed = new Set((s.unacked?.() ?? []).flatMap((m) => (m.t === 'garbage' ? [m.id] : [])));
      for (const g of r.garbageLog.get(s.id) ?? []) if (g.id > gid && !replayed.has(g.id)) s.send(g);
    }
    if (this.phase === 'roundEnd' && this.lastResult) s.send(this.lastResult);
    if (this.phase === 'matchEnd' && this.lastMatch) s.send(this.lastMatch);
  }

  /**
   * Disconnected past the grace (decision #25): out of the current round, but the seat, nickname and wins are held
   * for the rest of the match (in the lobby for LOBBY_SEAT_HOLD_MS). The host role moves on now. Coming back with
   * the token resumes the same seat: watching the current round, playing from the next one.
   */
  private lapse(id: PlayerId) {
    const m = this.members.get(id);
    if (!m || m.connected) return;
    this.env.log(`room ${this.code}: ${id} lapsed`);
    m.absent = true;
    m.ready = false;
    if (this.round && !this.round.ended && this.round.alive.has(id)) this.eliminate(id, this.elapsed());
    if (this.hostId === id) this.migrateHost();
    if (this.phase === 'lobby') this.hold(id);
    this.checkRematch();
    this.broadcastRoom();
  }

  /** In the lobby a held seat is released after LOBBY_SEAT_HOLD_MS. */
  private hold(id: PlayerId) {
    if (this.holdTimers.has(id)) return;
    this.holdTimers.set(
      id,
      this.env.clock.setTimeout(() => {
        this.holdTimers.delete(id);
        const m = this.members.get(id);
        if (m && !m.connected) {
          this.env.log(`room ${this.code}: ${id} seat released`);
          this.removeMember(id);
        }
      }, this.t.lobbyHoldMs),
    );
  }

  private clearHold(id: PlayerId) {
    const h = this.holdTimers.get(id);
    if (h === undefined) return;
    this.env.clock.clearTimeout(h);
    this.holdTimers.delete(id);
  }

  private freeSeat(): number | null {
    const used = new Set<number>();
    for (const m of this.members.values()) if (m.seat !== null) used.add(m.seat);
    for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i;
    return null;
  }

  /**
   * The host lapsed while nobody else was connected (one Wi-Fi blip takes every player at once), so the role had
   * nowhere to go and stayed with the absent host. The first player back (or a new one) takes it. A host who is only
   * inside the grace keeps it.
   */
  private reclaimHost() {
    const h = this.members.get(this.hostId);
    if (!h || (!h.connected && h.absent)) this.migrateHost();
  }

  /** Host = earliest joiner still here: connected seated players first, then connected spectators, then anyone. */
  private migrateHost() {
    const ms = [...this.members.values()].sort((a, b) => a.order - b.order);
    const pick = ms.find((m) => m.connected && m.seat !== null) ?? ms.find((m) => m.connected) ?? ms[0];
    if (pick && pick.s.id !== this.hostId) {
      this.env.log(`room ${this.code}: host ${this.hostId} -> ${pick.s.id}`);
      this.hostId = pick.s.id;
    }
  }

  private checkEmpty() {
    if (this.connectedCount > 0 || this.emptyTimer !== null || this.disposed) return;
    this.emptyTimer = this.env.clock.setTimeout(() => {
      this.emptyTimer = null;
      if (this.connectedCount === 0) this.env.close(this);
    }, this.t.emptyRoomMs);
  }

  private cancelEmpty() {
    if (this.emptyTimer === null) return;
    this.env.clock.clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
  }

  private clearGrace(id: PlayerId) {
    const h = this.graceTimers.get(id);
    if (h === undefined) return;
    this.env.clock.clearTimeout(h);
    this.graceTimers.delete(id);
  }

  /** Clear every timer; the room is gone. */
  dispose(): void {
    this.disposed = true;
    const c = this.env.clock;
    c.clearTimeout(this.phaseTimer);
    c.clearTimeout(this.settleTimer);
    c.clearTimeout(this.emptyTimer);
    for (const h of this.graceTimers.values()) c.clearTimeout(h);
    this.graceTimers.clear();
    for (const h of this.holdTimers.values()) c.clearTimeout(h);
    this.holdTimers.clear();
    this.phaseTimer = this.settleTimer = this.emptyTimer = null;
    this.round = null;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Messages

  handle(s: Session, msg: Parameters<RoomService['handle']>[1]): void {
    const m = this.members.get(s.id);
    if (!m) return;
    switch (msg.t) {
      case 'leave':
        this.removeMember(s.id);
        return;
      case 'ready':
        if (m.seat === null || this.phase !== 'lobby') return;
        m.ready = msg.ready;
        this.broadcastRoom();
        return;
      case 'settings': {
        if (this.hostId !== s.id) return s.error('notHost');
        if (this.phase !== 'lobby' && this.phase !== 'matchEnd') return s.error('wrongPhase');
        const next = { ...this.settings, ...msg.settings };
        if (msg.settings.allowedTargeting) next.allowedTargeting = [...new Set(msg.settings.allowedTargeting)];
        this.settings = next;
        for (const x of this.members.values()) if (!next.allowedTargeting.includes(x.targetMode)) x.targetMode = next.allowedTargeting[0];
        this.broadcastRoom();
        return;
      }
      case 'handicap': {
        if (this.hostId !== s.id) return s.error('notHost');
        const t = this.members.get(msg.player);
        if (!t || t.seat === null) return s.error('badMessage');
        t.handicap = { send: msg.handicap.send, receive: msg.handicap.receive };
        t.sendCarry = t.recvCarry = 0;
        this.broadcastRoom();
        return;
      }
      case 'start':
        return this.start(s);
      case 'target': {
        if (!this.settings.allowedTargeting.includes(msg.mode)) return s.error('badMessage');
        if (msg.mode === 'manual') {
          const t = msg.player ? this.members.get(msg.player) : undefined;
          m.manualTarget = t && t.seat !== null && msg.player !== s.id ? msg.player! : null;
        }
        m.targetMode = msg.mode;
        this.updateTargets();
        this.broadcastRoom();
        return;
      }
      case 'board': {
        const r = this.round;
        if (!r || r.ended || !r.players.includes(s.id)) return;
        const sec = Math.floor(this.env.clock.now() / 1000);
        if (m.boardWindow !== sec) {
          m.boardWindow = sec;
          m.boardCount = 0;
        }
        if (++m.boardCount > MAX_BOARDS_PER_SEC) return;
        r.boards.set(s.id, { cells: msg.cells, pending: msg.pending, pieces: msg.pieces, hold: msg.hold, ...(msg.gid !== undefined && { gid: msg.gid }) });
        const out: ServerMsg = { t: 'board', from: s.id, cells: msg.cells, pending: msg.pending };
        for (const x of this.members.values()) if (x.s.id !== s.id) x.s.send(out);
        return;
      }
      case 'attack':
        return this.attack(s.id, msg.lines);
      case 'dead': {
        const r = this.round;
        if (!r || r.ended || !r.alive.has(s.id)) return;
        this.eliminate(s.id, Math.max(0, Math.min(msg.at, this.elapsed())));
        return;
      }
      case 'rematch':
        if (this.phase !== 'matchEnd' || m.seat === null) return;
        m.rematch = true;
        m.ready = true;
        this.checkRematch();
        this.broadcastRoom();
        return;
      case 'spectate': {
        if (this.phase !== 'lobby') return s.error('wrongPhase');
        if (msg.on && m.seat !== null) {
          m.seat = null;
          m.ready = false;
        } else if (!msg.on && m.seat === null) {
          const seat = this.freeSeat();
          if (seat === null) return s.error('roomFull');
          m.seat = seat;
        }
        this.broadcastRoom();
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------------------------------------
  // Match flow

  /** Members who play the current match (or would, for a new one). */
  private matchPlayers(): Member[] {
    return [...this.members.values()].filter((m) => m.seat !== null && m.inMatch);
  }

  private start(s: Session) {
    if (this.hostId !== s.id) return s.error('notHost');
    if (this.phase !== 'lobby' && this.phase !== 'matchEnd') return s.error('wrongPhase');
    const ready = [...this.members.values()].filter((m) => m.seat !== null && m.ready && m.connected);
    if (ready.length < MIN_PLAYERS_TO_START) return s.error('notEnoughPlayers');
    this.newMatch(ready);
  }

  private newMatch(players: Member[]) {
    this.stats.matches++;
    this.matchRound = 0;
    for (const m of this.members.values()) {
      m.wins = 0;
      m.rematch = false;
      m.inMatch = players.includes(m);
      m.waiting = false;
      m.sendCarry = m.recvCarry = 0;
    }
    this.countdown();
  }

  private countdown() {
    // Held seats whose player stayed away MAX_ABSENT_ROUNDS whole rounds in a row are released.
    for (const m of [...this.members.values()]) {
      if (m.absent && !m.connected && m.absentRounds >= MAX_ABSENT_ROUNDS && this.members.has(m.s.id)) {
        this.env.log(`room ${this.code}: ${m.s.id} seat released after ${m.absentRounds} absent rounds`);
        this.removeMember(m.s.id);
        if (this.disposed || this.phase === 'lobby') return;
      }
    }
    // Mid-match joiners take their seat now.
    for (const m of this.members.values()) {
      if (m.waiting && m.seat !== null) {
        m.waiting = false;
        m.inMatch = true;
      }
    }
    const players = this.matchPlayers().sort((a, b) => a.seat! - b.seat!);
    if (players.length < MIN_PLAYERS_TO_START) {
      this.toLobby();
      this.broadcastRoom();
      return;
    }
    const now = this.env.clock.now();
    this.roundNo++;
    this.matchRound++;
    this.stats.rounds++;
    const ids = players.map((m) => m.s.id);
    this.round = {
      n: this.roundNo,
      seed: Math.floor(this.env.random() * 0x1_0000_0000) >>> 0,
      startAt: now + this.t.countdownMs,
      players: ids,
      alive: new Set(ids),
      places: new Map(),
      outAt: new Map(),
      boards: new Map(),
      targets: {},
      rolled: new Map(),
      lastAttacker: new Map(),
      sent: new Map(ids.map((id) => [id, 0])),
      garbageId: 0,
      garbageLog: new Map(),
      ended: false,
    };
    this.setPhase('countdown', this.round.startAt, () => {
      this.setPhase('playing', null);
      // The round never waits on a held seat whose player is away: out at once (they lose the round).
      for (const id of ids) {
        const m = this.members.get(id);
        if (m && m.absent && !m.connected) this.eliminate(id, 0);
      }
      this.broadcastRoom();
    });
    this.broadcast({ t: 'start', round: this.roundNo, seed: this.round.seed, startAt: this.round.startAt, players: ids, settings: this.settings });
    this.updateTargets(true);
    this.broadcastRoom();
  }

  private elapsed(): number {
    return this.round ? Math.max(0, this.env.clock.now() - this.round.startAt) : 0;
  }

  private eliminate(id: PlayerId, at: number) {
    const r = this.round;
    if (!r || r.ended || !r.alive.has(id)) return;
    // The last one standing topping out too (inside the settle window) is second: no winner (decision #18).
    const place = Math.max(2, r.alive.size);
    r.alive.delete(id);
    r.places.set(id, place);
    r.outAt.set(id, at);
    this.broadcast({ t: 'dead', player: id, place, at });
    this.updateTargets();
    if (r.alive.size === 0) {
      // The survivor topped out inside the settle window: a draw (decision_needed.md #18).
      this.endRound();
    } else if (r.alive.size === 1 && this.settleTimer === null) {
      this.settleTimer = this.env.clock.setTimeout(() => {
        this.settleTimer = null;
        this.endRound();
      }, this.t.settleMs);
    }
    this.broadcastRoom();
  }

  private endRound() {
    const r = this.round;
    if (!r || r.ended) return;
    this.env.clock.clearTimeout(this.settleTimer);
    this.settleTimer = null;
    r.ended = true;
    const now = this.env.clock.now();
    const length = Math.max(0, now - r.startAt);
    const winner = r.alive.size === 1 ? [...r.alive][0] : null;
    if (winner) {
      r.places.set(winner, 1);
      r.outAt.set(winner, length);
      const w = this.members.get(winner);
      if (w) w.wins++;
    }
    for (const id of r.players) {
      const m = this.members.get(id);
      if (m && m.absent && !m.connected) m.absentRounds++;
    }
    const standings: RoundStanding[] = r.players
      .filter((id) => r.places.has(id))
      .map((id) => ({ player: id, place: r.places.get(id)!, sent: r.sent.get(id) ?? 0, survivedMs: r.outAt.get(id) ?? length }))
      .sort((a, b) => a.place - b.place || b.survivedMs - a.survivedMs);
    const wins = this.winsRecord();
    const champion = [...this.members.values()].find((m) => m.inMatch && m.wins >= this.settings.winsToMatch);
    const nextAt = now + this.t.roundResultMs;
    this.lastResult = { t: 'roundEnd', round: r.n, winner, standings, wins, matchOver: !!champion, nextAt: champion ? null : nextAt };
    this.broadcast(this.lastResult);
    this.setPhase('roundEnd', nextAt, () => (champion && this.members.has(champion.s.id) ? this.matchEnd(champion) : this.countdown()));
    this.broadcastRoom();
  }

  private matchEnd(champion: Member) {
    this.round = null;
    for (const m of this.members.values()) {
      m.ready = false;
      m.rematch = false;
    }
    this.lastMatch = { t: 'matchEnd', winner: champion.s.id, wins: this.winsRecord() };
    this.broadcast(this.lastMatch);
    this.setPhase('matchEnd', this.env.clock.now() + this.t.matchEndMs, () => {
      this.toLobby();
      this.broadcastRoom();
    });
    this.broadcastRoom();
  }

  private checkRematch() {
    if (this.phase !== 'matchEnd') return;
    const seated = [...this.members.values()].filter((m) => m.seat !== null && m.connected);
    if (seated.length >= MIN_PLAYERS_TO_START && seated.every((m) => m.rematch)) this.newMatch(seated);
  }

  private toLobby() {
    this.env.clock.clearTimeout(this.settleTimer);
    this.settleTimer = null;
    this.round = null;
    this.setPhase('lobby', null);
    for (const m of [...this.members.values()]) {
      m.waiting = false;
      m.inMatch = false;
      if (!m.rematch) m.ready = false;
      m.rematch = false;
      // Held through the match; in the lobby only for LOBBY_SEAT_HOLD_MS more.
      if (m.absent && !m.connected) this.hold(m.s.id);
    }
  }

  private setPhase(phase: RoomPhase, endsAt: number | null, then?: () => void) {
    this.env.clock.clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    this.phase = phase;
    this.phaseEndsAt = endsAt;
    if (then && endsAt !== null) {
      this.phaseTimer = this.env.clock.setTimeout(
        () => {
          this.phaseTimer = null;
          if (!this.disposed) then();
        },
        Math.max(0, endsAt - this.env.clock.now()),
      );
    }
  }

  private winsRecord(): Record<PlayerId, number> {
    const out: Record<PlayerId, number> = {};
    for (const m of this.members.values()) if (m.inMatch || m.wins > 0) out[m.s.id] = m.wins;
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Attacks

  private attack(from: PlayerId, lines: number) {
    const r = this.round;
    if (!r || r.ended || !r.alive.has(from) || this.phase !== 'playing') return;
    const sender = this.members.get(from);
    if (!sender) return;
    this.stats.attacks++;
    this.stats.attackLines += lines;
    r.sent.set(from, (r.sent.get(from) ?? 0) + lines);
    const to = r.targets[from];
    const target = to ? this.members.get(to) : undefined;
    if (!to || !target || !r.alive.has(to)) return;
    const a = scaleWithCarry(lines, sender.handicap.send, sender.sendCarry);
    sender.sendCarry = a.carry;
    const b = scaleWithCarry(a.lines, target.handicap.receive, target.recvCarry);
    target.recvCarry = b.carry;
    r.lastAttacker.set(to, from);
    // The random pick is used up: roll the next one.
    r.rolled.delete(from);
    if (b.lines > 0) {
      this.stats.garbageMsgs++;
      this.stats.garbageLines += b.lines;
      const g: ServerMsgOf<'garbage'> = { t: 'garbage', id: ++r.garbageId, lines: b.lines, hole: Math.floor(this.env.random() * COLS), from };
      let log = r.garbageLog.get(to);
      if (!log) r.garbageLog.set(to, (log = []));
      log.push(g);
      target.s.send(g);
    }
    this.updateTargets();
  }

  /** Recompute who targets whom; broadcast `targets` when it changed (or `force`). */
  private updateTargets(force = false) {
    const r = this.round;
    if (!r || r.ended) return;
    const alive = r.players.filter((id) => r.alive.has(id));
    const next: Record<PlayerId, PlayerId | null> = {};
    for (const id of r.players) {
      if (!r.alive.has(id)) {
        next[id] = null;
        continue;
      }
      const others = alive.filter((x) => x !== id);
      if (others.length === 0) next[id] = null;
      else if (others.length === 1) next[id] = others[0];
      else {
        const m = this.members.get(id);
        const mode = m?.targetMode ?? 'random';
        let pick: PlayerId | undefined;
        if (mode === 'retaliate') pick = r.lastAttacker.get(id);
        else if (mode === 'manual') pick = m?.manualTarget ?? undefined;
        if (!pick || !r.alive.has(pick) || pick === id) {
          let rolled = r.rolled.get(id);
          if (!rolled || !r.alive.has(rolled)) {
            rolled = others[Math.floor(this.env.random() * others.length)];
            r.rolled.set(id, rolled);
          }
          pick = rolled;
        }
        next[id] = pick;
      }
    }
    const changed = force || r.players.some((id) => next[id] !== r.targets[id]);
    r.targets = next;
    if (changed) this.broadcast({ t: 'targets', targets: next });
  }

  // ---------------------------------------------------------------------------------------------------------

  broadcast(msg: ServerMsg): void {
    for (const m of this.members.values()) m.s.send(msg);
  }

  broadcastRoom(): void {
    if (this.disposed) return;
    const room = this.view();
    for (const m of this.members.values()) m.s.send({ t: 'room', room });
  }
}
