import { Connection } from '../../client/net/connection.ts';
import {
  type ClientMsg,
  type Clock,
  createMemoryLink,
  encodeBoard,
  type LinkFaults,
  type MemoryLink,
  type PlayerId,
  type RoomView,
  type ServerMsg,
  type ServerMsgOf,
  type Transport,
} from '../../shared/index.ts';
import { Hub, type RoomService, type Session } from '../hub.ts';
import { createRoomService, type RoomRegistry } from '../rooms/index.ts';
import type { RoomTimings } from '../rooms/room.ts';

/*
 * Test harness for the room service: a fast fake clock (binary heap), a Hub + real room service on it, and
 * scripted players that use the real client Connection over fault-injecting memory links. A wiretap on the room
 * service records every reliable message the server accepted, so tests can check "sent == received, exactly once".
 */

export type FakeClock = Clock & { advance(ms: number): void; readonly pending: number; readonly fired: number };

export function fakeClock(start = 1_000_000): FakeClock {
  let now = start;
  let nextId = 1;
  let fired = 0;
  // Min-heap of [at, id]; cancelled ids are skipped lazily.
  const heap: [number, number][] = [];
  const fns = new Map<number, () => void>();
  const less = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (e: [number, number]) => {
    heap.push(e);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++;
      fns.set(id, fn);
      push([now + Math.max(0, ms || 0), id]);
      return id;
    },
    clearTimeout(h) {
      fns.delete(h as number);
    },
    advance(ms) {
      const end = now + ms;
      while (heap.length > 0 && heap[0][0] <= end) {
        const [at, id] = pop();
        const fn = fns.get(id);
        if (!fn) continue;
        fns.delete(id);
        now = at;
        fired++;
        fn();
      }
      now = end;
    },
    get pending() {
      return fns.size;
    },
    get fired() {
      return fired;
    },
  };
}

/** Deterministic 0..1 (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Wiretap {
  /** Every attack the room service was handed, by session id: seqs in arrival order. */
  attacks: Map<string, number[]>;
  deads: Map<string, number>;
  /** Garbage lines the server sent to each session. */
  garbageTo: Map<string, number>;
  /** Garbage lines sent again to reloaded pages (not new garbage). */
  redelivered: number;
  handled: number;
  threw: number;
  /** Server clock when the room service last saw each session's socket close (where its grace starts). */
  closedAt: Map<string, number>;
  /** Server clock when each session lapsed (grace over: out of the round). */
  lapsedAt: Map<string, number>;
}

export function server(opts: { seed?: number; clock?: FakeClock; timings?: Partial<RoomTimings> } = {}) {
  const clock = opts.clock ?? fakeClock();
  const logs: string[] = [];
  let hub!: Hub;
  const tap: Wiretap = { attacks: new Map(), deads: new Map(), garbageTo: new Map(), redelivered: 0, handled: 0, threw: 0, closedAt: new Map(), lapsedAt: new Map() };
  const roomLog = (l: string) => {
    const lapsed = /: (\S+) lapsed$/.exec(l);
    if (lapsed) tap.lapsedAt.set(lapsed[1], clock.now());
    logs.push(l);
  };
  const registry: RoomRegistry = createRoomService(() => hub, roomLog, { clock, random: seeded(opts.seed ?? 7), timings: opts.timings });
  const watch = (s: Session) => {
    const send = s.send.bind(s);
    // Garbage counts once per (round, id): a reloaded page is sent some again on purpose (redelivery).
    let round = 0;
    const seen = new Set<string>();
    s.send = (m) => {
      if (m.t === 'start') round = m.round;
      if (m.t === 'garbage') {
        const key = `${round}:${m.id}`;
        if (seen.has(key)) tap.redelivered += m.lines;
        else {
          seen.add(key);
          tap.garbageTo.set(s.id, (tap.garbageTo.get(s.id) ?? 0) + m.lines);
        }
      }
      send(m);
    };
  };
  const rooms: RoomService = {
    ...registry,
    create(s, msg) {
      watch(s);
      registry.create(s, msg);
    },
    join(s, msg) {
      watch(s);
      registry.join(s, msg);
    },
    handle(s, msg) {
      tap.handled++;
      if (msg.t === 'attack') {
        let l = tap.attacks.get(s.id);
        if (!l) tap.attacks.set(s.id, (l = []));
        l.push(msg.seq);
      }
      if (msg.t === 'dead') tap.deads.set(s.id, (tap.deads.get(s.id) ?? 0) + 1);
      registry.handle(s, msg);
    },
    disconnected(s) {
      tap.closedAt.set(s.id, clock.now());
      registry.disconnected(s);
    },
  };
  hub = new Hub({ rooms, clock, log: (l) => logs.push(l) });
  return { clock, hub, registry, tap, logs };
}

export interface BotOptions {
  faults?: LinkFaults;
  /** Mean ms between attacks while alive. */
  attackEveryMs?: number;
  /** Stop attacking (but stay alive) after this many attacks per round: bounded work for real-time tests. */
  attackBudget?: number;
  /** Tops out this long after the round start (random in range). */
  dieAfterMs?: [number, number];
  /** Rematch automatically at matchEnd. */
  rematch?: boolean;
  /** Ready automatically in the lobby. */
  autoReady?: boolean;
  random?: () => number;
  /** Real sockets (e2e): open a transport yourself instead of a memory link to the hub. */
  connect?: () => Transport;
  /** Faults only after the first welcome (a lost handshake frame would just look like a slow server). */
  cleanHandshake?: boolean;
  /** Keep received messages in `got` (off for long soaks). Default true. */
  record?: boolean;
  /** Join again as a new player when the seat is given up (grace over). Default true. */
  rejoin?: boolean;
}

export interface Identity {
  id: PlayerId;
  sentSeqs: number[];
  garbageLines: number;
}

/**
 * A scripted player over the real client Connection. It attacks at random while alive, sends a board after every
 * "lock", tops out at a scripted time, and records everything it receives so tests can check the books.
 */
export class Bot {
  readonly conn: Connection;
  name: string;
  id: PlayerId = '';
  room: RoomView | null = null;
  round = 0;
  alive = false;
  /** Server messages by type. */
  readonly got: ServerMsg[] = [];
  /** Garbage ids per round, to catch duplicates. */
  readonly garbageIds = new Map<number, Set<number>>();
  dupGarbage = 0;
  garbageLines = 0;
  /** Attack seqs this bot sent (each one exactly once on its side), over every identity. */
  readonly sentSeqs: number[] = [];
  /** One entry per seat this bot held (a new one after the grace ran out and it joined again). */
  readonly identities: Identity[] = [];
  /** Identities whose seat was given up past the grace (their unsent/undelivered messages are gone by design). */
  readonly lapsedIds = new Set<string>();
  attackLines = 0;
  links: MemoryLink[] = [];
  sockets: Transport[] = [];
  offline = false;
  halted = false;
  roundEnds = 0;
  matchEnds = 0;
  private seq = 0;
  private ident: Identity | null = null;
  private timers: unknown[] = [];
  private readonly clock: Clock;
  private readonly opts: Required<Omit<BotOptions, 'faults' | 'connect'>> & { faults: LinkFaults; connect?: () => Transport };

  constructor(hub: Hub | null, clock: Clock, name: string, opts: BotOptions = {}) {
    this.name = name;
    this.clock = clock;
    this.opts = { attackEveryMs: 800, dieAfterMs: [3000, 15000], rematch: true, autoReady: true, random: Math.random, faults: {}, cleanHandshake: true, record: true, rejoin: true, attackBudget: Infinity, ...opts };
    this.conn = new Connection({
      clock,
      storage: null,
      connect: (): Transport => {
        if (this.opts.connect) {
          const t = this.opts.connect();
          this.sockets.push(t);
          if (this.sockets.length > 4) this.sockets.shift();
          if (this.offline) t.close();
          return t;
        }
        const clean = this.opts.cleanHandshake && !this.id;
        const f = clean ? { latencyMs: this.opts.faults.latencyMs } : this.opts.faults;
        // Fresh random seed per link: consecutive seeds give correlated first draws (the handshake frame).
        const link = createMemoryLink({ ...f, seed: Math.floor(this.opts.random() * 2 ** 31) + 1 }, clock);
        this.links.push(link);
        if (this.links.length > 4) this.links.shift();
        if (this.offline) link.cut();
        else hub!.connect(link.b);
        return link.a;
      },
    });
    this.conn.onAny((m) => this.onMsg(m));
    // Like a player pressing "join again" on the lost-seat notice.
    // Retried until it gets in (a join attempt while still offline fails the same way).
    this.conn.onState((st) => {
      if (st.status !== 'lost' || !this.opts.rejoin) return;
      if (this.ident) this.lapsedIds.add(this.ident.id);
      this.stop();
      const code = this.conn.lostRoom?.code ?? this.room?.code;
      if (code) clock.setTimeout(() => !this.halted && this.conn.state.status === 'lost' && this.conn.join(code, this.name), 1000);
    });
  }

  of<T extends ServerMsg['t']>(t: T): ServerMsgOf<T>[] {
    return this.got.filter((m): m is ServerMsgOf<T> => m.t === t);
  }

  send(m: Exclude<ClientMsg, { t: 'create' | 'join' }>) {
    this.conn.send(m);
  }

  /** Cut the current link (the client reconnects by itself unless offline). */
  cut() {
    if (this.opts.connect) this.sockets.at(-1)?.close();
    else this.links.at(-1)?.cut();
  }

  /** Go offline (every reconnect attempt fails) until online(). */
  goOffline() {
    this.offline = true;
    this.cut();
  }

  /** Attacks sent in the current round. */
  get roundAttacks(): number {
    return this.seq;
  }

  /** In a round and done with its attack budget (or out of the round). */
  get budgetDone(): boolean {
    return this.round > 0 && (!this.alive || this.seq >= this.opts.attackBudget);
  }

  /** Stop playing for good (tests settle the books with no attack in flight). */
  halt() {
    this.halted = true;
    this.stop();
  }

  goOnline() {
    this.offline = false;
  }

  get me() {
    return this.room?.players.find((p) => p.id === this.id);
  }

  private onMsg(m: ServerMsg) {
    // Pongs and boards would make `got` huge over a soak; keep what tests read.
    if (this.opts.record && m.t !== 'pong' && m.t !== 'board' && m.t !== 'room') this.got.push(m);
    if (m.t === 'roundEnd') this.roundEnds++;
    if (m.t === 'matchEnd') this.matchEnds++;
    switch (m.t) {
      case 'welcome':
        if (!m.resumed || !this.ident) {
          this.ident = { id: m.you, sentSeqs: [], garbageLines: 0 };
          this.identities.push(this.ident);
        }
        this.id = m.you;
        this.room = m.room;
        break;
      case 'room':
        this.room = m.room;
        if (this.opts.autoReady && m.room.phase === 'lobby' && this.me && !this.me.ready && this.conn.state.status === 'connected') this.send({ t: 'ready', ready: true });
        break;
      case 'start':
        if (m.players.includes(this.id)) this.play(m.round, m.startAt);
        break;
      case 'resume':
        // Back in a round we were playing: carry on (a real client continues its own board).
        if (m.round && m.round.alive.includes(this.id) && m.round.round !== this.round) this.play(m.round.round, m.round.startAt);
        break;
      case 'garbage': {
        let ids = this.garbageIds.get(this.round);
        if (!ids) this.garbageIds.set(this.round, (ids = new Set()));
        if (ids.has(m.id)) this.dupGarbage++;
        ids.add(m.id);
        this.garbageLines += m.lines;
        if (this.ident) this.ident.garbageLines += m.lines;
        break;
      }
      case 'dead':
        if (m.player === this.id) this.stop();
        break;
      case 'roundEnd':
        this.stop();
        break;
      case 'matchEnd':
        if (this.opts.rematch) this.send({ t: 'rematch' });
        break;
    }
  }

  private play(round: number, startAt: number) {
    this.stop();
    if (this.halted) return;
    this.round = round;
    this.alive = true;
    this.seq = 0;
    const r = this.opts.random;
    const [lo, hi] = this.opts.dieAfterMs;
    const dieAt = startAt + lo + r() * (hi - lo);
    const tick = () => {
      if (!this.alive) return;
      const now = this.clock.now();
      if (now >= dieAt) {
        this.alive = false;
        this.send({ t: 'dead', at: now - startAt });
        return;
      }
      if (this.seq >= this.opts.attackBudget) return;
      const lines = 1 + Math.floor(r() * 4);
      this.seq++;
      this.sentSeqs.push(this.seq);
      this.ident?.sentSeqs.push(this.seq);
      this.attackLines += lines;
      this.send({ t: 'attack', lines, seq: this.seq });
      this.send({ t: 'board', cells: encodeBoard(emptyRows()), pending: 0, pieces: this.seq, hold: null });
      this.timers.push(this.clock.setTimeout(tick, Math.min(dieAt - now, 50 + r() * 2 * this.opts.attackEveryMs)));
    };
    const first = Math.min(dieAt - startAt, 50 + r() * 2 * this.opts.attackEveryMs);
    this.timers.push(this.clock.setTimeout(tick, Math.max(0, startAt - this.clock.now()) + first));
  }

  private stop() {
    this.alive = false;
    for (const t of this.timers) this.clock.clearTimeout(t);
    this.timers = [];
  }
}

let emptyCache: number[] | null = null;
function emptyRows(): number[] {
  return (emptyCache ??= Array.from({ length: 200 }, () => 0));
}

/**
 * Balance the books after a run (throws on the first discrepancy):
 *   - per seat: the room service saw that seat's attacks exactly once, in order; a seat given up past the grace may
 *     miss its last ones (the client drops its queue when it gives up), never have extras or a gap
 *   - per seat: garbage lines received == lines the server sent it (a given-up seat: at most that), no duplicate ids
 *   - garbage the server sent == garbage the rooms routed
 */
export function checkBooks(tap: Wiretap, routedLines: number, bots: Bot[]) {
  const fail = (msg: string) => {
    throw new Error(`books: ${msg}`);
  };
  let sentToAll = 0;
  for (const n of tap.garbageTo.values()) sentToAll += n;
  if (sentToAll !== routedLines) fail(`garbage sent to sessions ${sentToAll} != routed ${routedLines}`);
  let received = 0;
  let lapsedSeats = 0;
  let attacks = 0;
  for (const b of bots) {
    if (b.dupGarbage) fail(`${b.name}: ${b.dupGarbage} duplicate garbage ids`);
    for (const id of b.identities) {
      const lapsed = b.lapsedIds.has(id.id);
      if (lapsed) lapsedSeats++;
      const seen = tap.attacks.get(id.id) ?? [];
      const want = lapsed ? id.sentSeqs.slice(0, seen.length) : id.sentSeqs;
      if (JSON.stringify(seen) !== JSON.stringify(want)) fail(`${b.name} (${id.id}${lapsed ? ', lapsed' : ''}): server saw attacks ${JSON.stringify(seen)}, client sent ${JSON.stringify(id.sentSeqs)}`);
      const to = tap.garbageTo.get(id.id) ?? 0;
      if (lapsed ? id.garbageLines > to : id.garbageLines !== to) fail(`${b.name} (${id.id}): received ${id.garbageLines} garbage lines, server sent ${to}`);
      received += id.garbageLines;
      attacks += seen.length;
    }
  }
  return { routedLines, receivedLines: received, attacksSeen: attacks, lapsedSeats };
}
