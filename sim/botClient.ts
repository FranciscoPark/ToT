import { Connection } from '../client/net/connection.ts';
import {
  type Clock,
  createGame,
  encodeBoard,
  type GameEvent,
  type GameState,
  type Handicap,
  type PlayerId,
  pendingLines,
  type RoomSettings,
  type RoomView,
  type RoundStanding,
  receiveGarbage,
  restoreGame,
  type ServerMsgOf,
  step,
  type Transport,
} from '../shared/index.ts';
import { choose, makeRandom, type Chooser, type Skill } from './bot.ts';

/*
 * A headless player: the same Connection the browser uses (reliable channel, heartbeat, resume), the shared engine
 * for its own board, and the bot brain for the key presses. It speaks only the protocol, so it plays against the
 * real server over a WebSocket, the in-memory transport, or a stub. No DOM.
 */

/** Per-round bookkeeping the harness checks invariants against. */
export interface RoundLog {
  round: number;
  startedAt: number;
  /** Lines this bot put into `attack` messages. */
  attackSent: number;
  attacks: number;
  /** Lines of `garbage` messages received. */
  garbageReceived: number;
  garbageMsgs: number;
  /** Garbage ids seen twice (must stay 0). */
  duplicates: number;
  pieces: number;
  /** Engine numbers summed over this bot's locks: attack before cancelling, cancelled against its own queue, lines that rose. */
  gross: number;
  cancelled: number;
  garbageIn: number;
  diedAt: number | null;
  /** Filled by roundEnd. */
  standings: RoundStanding[] | null;
  winner: PlayerId | null | undefined;
}

export interface HostPlan {
  /** Start once this many players are seated and ready. */
  expected: number;
  settings?: Partial<RoomSettings>;
  /** By player name. */
  handicaps?: Record<string, Handicap>;
}

export interface BotOptions {
  name: string;
  skill: Skill;
  seed: number;
  clock: Clock;
  /** Socket factory for the Connection (memory link end or a real WebSocket). */
  connect: (url: string) => Transport;
  url?: string;
  /** Send `rematch` after every matchEnd and ready up again (filling seats for a human). */
  rematch?: boolean;
  /** How this bot's attacks pick a target (default: the room's default, random). `manual` picks a random opponent each round. */
  target?: 'random' | 'retaliate' | 'manual';
  /** Set on the bot that creates the room and starts matches. */
  host?: HostPlan;
  log?: (line: string) => void;
}

export class BotClient {
  readonly name: string;
  readonly skill: Skill;
  readonly conn: Connection;
  readonly rounds = new Map<number, RoundLog>();
  readonly errors: string[] = [];
  /** One line of context per server error, for violation reports. */
  readonly errorNotes: string[] = [];
  /** Recent room-phase changes and own start messages with ms since this bot was made, for error reports. */
  private readonly trail: string[] = [];
  private readonly born = Date.now();
  private startsSent = 0;
  private settingsSent = 0;
  me: PlayerId | null = null;
  room: RoomView | null = null;
  matchWinner: PlayerId | null = null;
  matchEnds = 0;
  wins: Record<PlayerId, number> = {};

  private readonly clock: Clock;
  private readonly rnd: Chooser;
  private readonly opts: BotOptions;
  private game: GameState | null = null;
  private cur: RoundLog | null = null;
  private startAt = 0;
  private seq = 0;
  private seen = new Set<number>();
  private timer: unknown = null;
  private startedLobby = false;
  private configured = false;
  private rematchSent = -1;

  constructor(opts: BotOptions) {
    this.opts = opts;
    this.name = opts.name;
    this.skill = opts.skill;
    this.clock = opts.clock;
    this.rnd = makeRandom(opts.seed);
    this.conn = new Connection({ url: opts.url ?? 'sim://', connect: opts.connect, clock: opts.clock, storage: null });
    const c = this.conn;
    c.on('welcome', (m) => this.onWelcome(m));
    c.on('room', (m) => this.onRoom(m.room));
    c.on('start', (m) => this.onStart(m));
    c.on('garbage', (m) => this.onGarbage(m));
    c.on('dead', (m) => {
      if (m.player === this.me) this.stop();
    });
    c.on('roundEnd', (m) => this.onRoundEnd(m));
    c.on('matchEnd', (m) => this.onMatchEnd(m));
    c.on('resume', (m) => this.onResume(m));
    c.on('error', (m) => {
      this.errors.push(m.code);
      this.errorNotes.push(`${m.code} while room phase ${this.room?.phase ?? '?'} (starts sent ${this.startsSent}, settings sent ${this.settingsSent}, status ${this.conn.state.status}) trail: ${this.trail.join(' ')}`);
    });
  }

  create(): void {
    this.conn.create(this.name);
  }

  join(code: string, spectate = false): void {
    this.conn.join(code, this.name, spectate);
  }

  leave(): void {
    this.stop();
    this.conn.leave();
  }

  get alive(): boolean {
    return !!this.game && !this.game.dead;
  }

  get playing(): boolean {
    return this.game !== null;
  }

  get lastRound(): RoundLog | null {
    return this.cur;
  }

  // -----------------------------------------------------------------------------------------------------------

  private onWelcome(m: ServerMsgOf<'welcome'>) {
    this.me = m.you;
    this.note(`welcome${m.resumed ? '(resumed)' : ''}:${m.room.phase}`);
    this.room = m.room;
    this.afterRoom();
  }

  private note(what: string) {
    this.trail.push(`${what}@${Date.now() - this.born}`);
    if (this.trail.length > 12) this.trail.shift();
  }

  private onRoom(room: RoomView) {
    if (room.phase !== this.room?.phase) this.note(`room:${room.phase}`);
    this.room = room;
    this.afterRoom();
  }

  /** Ready up, and (host) configure and start. */
  private afterRoom() {
    const room = this.room;
    if (!room || !this.me) return;
    const mine = room.players.find((p) => p.id === this.me);
    if (room.phase !== 'lobby') {
      this.startedLobby = false;
      return;
    }
    // One match per run unless asked to keep going (`rematch`, used to fill seats for a human).
    if (this.matchEnds > 0 && !this.opts.rematch) return;
    if (mine && !mine.ready) this.conn.send({ t: 'ready', ready: true });
    const host = this.opts.host;
    if (!host || room.hostId !== this.me) return;
    if (!this.configured && room.players.length >= host.expected) {
      this.configured = true;
      if (host.settings) {
        this.settingsSent++;
        this.conn.send({ t: 'settings', settings: host.settings });
      }
      for (const p of room.players) {
        const h = host.handicaps?.[p.name];
        if (h) this.conn.send({ t: 'handicap', player: p.id, handicap: h });
      }
    }
    if (this.configured && !this.startedLobby && room.players.length >= host.expected && room.players.every((p) => p.ready && p.connected)) {
      this.startedLobby = true;
      this.startsSent++;
      this.note(`start-sent#${this.startsSent}(view ${room.phase}, ${room.players.length}p/${room.players.filter((p) => p.ready).length}rdy/${room.players.filter((p) => p.connected).length}conn)`);
      this.conn.send({ t: 'start' });
    }
  }

  private onStart(m: ServerMsgOf<'start'>) {
    this.stop();
    this.game = null;
    this.pickTarget(m.players);
    const log: RoundLog = { round: m.round, startedAt: m.startAt, attackSent: 0, attacks: 0, garbageReceived: 0, garbageMsgs: 0, duplicates: 0, pieces: 0, gross: 0, cancelled: 0, garbageIn: 0, diedAt: null, standings: null, winner: undefined };
    this.rounds.set(m.round, log);
    this.cur = log;
    if (!this.me || !m.players.includes(this.me)) return;
    this.startAt = m.startAt;
    this.seq = 0;
    this.seen = new Set();
    this.game = createGame({ seed: m.seed, tspinBonus: m.settings.tspinBonus });
    this.schedule(Math.max(0, this.conn.toLocal(m.startAt) - this.clock.now()) + 50);
  }

  private pickTarget(players: PlayerId[]) {
    const mode = this.opts.target;
    if (!mode || !this.me) return;
    if (mode === 'manual') {
      const others = players.filter((p) => p !== this.me);
      if (others.length) this.conn.send({ t: 'target', mode, player: others[Math.floor(this.rnd.random() * others.length)] });
    } else this.conn.send({ t: 'target', mode });
  }

  private onGarbage(m: ServerMsgOf<'garbage'>) {
    const log = this.cur;
    if (log) {
      if (this.seen.has(m.id)) log.duplicates++;
      this.seen.add(m.id);
      log.garbageReceived += m.lines;
      log.garbageMsgs++;
    }
    if (this.game && !this.game.dead) this.game = receiveGarbage(this.game, { lines: m.lines, hole: m.hole, from: m.from });
  }

  private onRoundEnd(m: ServerMsgOf<'roundEnd'>) {
    this.stop();
    const log = this.rounds.get(m.round);
    if (log) {
      log.standings = m.standings;
      log.winner = m.winner;
    }
    this.wins = m.wins;
  }

  private onMatchEnd(m: ServerMsgOf<'matchEnd'>) {
    this.stop();
    this.matchEnds++;
    this.matchWinner = m.winner;
    this.wins = m.wins;
    if (this.opts.rematch && this.rematchSent !== this.matchEnds) {
      this.rematchSent = this.matchEnds;
      this.conn.send({ t: 'rematch' });
    }
  }

  /** A resume after a reconnect: carry on with the board in memory; rebuild it from the server copy if lost. */
  private onResume(m: ServerMsgOf<'resume'>) {
    const snap = m.round;
    if (!snap || !this.me || !snap.alive.includes(this.me)) return;
    if (this.game && this.cur?.round === snap.round) return;
    const board = snap.boards[this.me];
    if (!board || !this.me) return;
    const cells = decodeCells(board.cells);
    if (!cells) return;
    if (this.cur?.round !== snap.round) {
      this.cur = { round: snap.round, startedAt: snap.startAt, attackSent: 0, attacks: 0, garbageReceived: 0, garbageMsgs: 0, duplicates: 0, pieces: board.pieces, gross: 0, cancelled: 0, garbageIn: 0, diedAt: null, standings: null, winner: undefined };
      this.rounds.set(snap.round, this.cur);
    }
    this.startAt = snap.startAt;
    const nowMs = Math.max(0, this.conn.serverNow() - snap.startAt);
    this.game = restoreGame({ seed: snap.seed, tspinBonus: snap.settings.tspinBonus, cells, pieces: board.pieces, hold: board.hold, nowMs });
    this.schedule(50);
  }

  // -----------------------------------------------------------------------------------------------------------

  private stop() {
    this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.game = this.game && this.game.dead ? this.game : null;
  }

  private schedule(ms: number) {
    this.clock.clearTimeout(this.timer);
    this.timer = this.clock.setTimeout(() => this.tick(), ms);
  }

  private nowMs(): number {
    return this.clock.now() - this.conn.toLocal(this.startAt);
  }

  private tick() {
    this.timer = null;
    const g0 = this.game;
    if (!g0 || g0.dead) return;
    const t = this.nowMs();
    if (t < 0) return this.schedule(-t + 5);
    // Gravity, lock delay and queued garbage catch up to now.
    let r = step(g0, [], t);
    this.game = r.state;
    this.handle(r.events, t);
    if (this.game && !this.game.dead && this.game.active) {
      const plan = choose(this.game, this.skill, this.rnd);
      r = plan ? step(this.game, plan.actions, t) : { state: this.game, events: [] };
      this.game = r.state;
      this.handle(r.events, t);
    }
    if (this.game && !this.game.dead) {
      const base = 1000 / this.skill.pps;
      this.schedule(Math.max(20, base * (1 + (this.rnd.random() * 2 - 1) * this.skill.jitter)));
    }
  }

  private handle(events: GameEvent[], t: number) {
    const g = this.game;
    const log = this.cur;
    if (!g || !log) return;
    for (const e of events) {
      if (e.t === 'lock') {
        log.pieces++;
        log.gross += e.info.attack;
        log.cancelled += e.info.cancelled;
        log.garbageIn += e.info.garbageIn;
        const sent = e.info.sent;
        if (sent > 0) {
          this.conn.send({ t: 'attack', lines: sent, seq: ++this.seq });
          log.attackSent += sent;
          log.attacks++;
        }
        this.conn.send({ t: 'board', cells: encodeBoard(g.matrix), pending: pendingLines(g), pieces: g.stats.pieces, hold: g.hold });
      } else if (e.t === 'topOut') {
        log.diedAt = t;
        this.conn.send({ t: 'dead', at: Math.max(0, Math.round(t)) });
      }
    }
  }
}

function decodeCells(s: string): number[] | null {
  // The board message carries the 200 visible cells; the engine matrix is 400 long.
  const out: number[] = [];
  const buf = Buffer.from(s, 'base64');
  if (buf.length !== 100) return null;
  for (const b of buf) out.push(b >> 4, b & 15);
  return out;
}
