import {
  type Clock,
  createMemoryLink,
  type Handicap,
  type MemoryLink,
  NO_HANDICAP,
  RECONNECT_GRACE_MS,
  type RoomSettings,
  type RoundStanding,
  type ServerMsg,
  type Transport,
} from '../shared/index.ts';
import { Hub, type RoomService, type Session } from '../server/hub.ts';
import { type Skill } from './bot.ts';
import { BotClient, type RoundLog } from './botClient.ts';
import { type FaultPlan, linkFaults, makeRng, nextDisconnectGap, NO_FAULTS, outageLength, withFaults } from './faults.ts';
import { checkInvariants, type DeliveryTap } from './invariants.ts';
import { createMockRoomService } from './mockRooms.ts';
import { VirtualClock } from './vclock.ts';
import { wsClientTransport } from './wsClient.ts';

/*
 * The simulation harness. `runMatch` plays one full match of N bots:
 *   - in process (default): Hub + room service + bots on the in-memory transport and a virtual clock, so a 15-minute
 *     match takes about a second. Faults (latency, jitter, loss, reordering, outages) come from the FaultPlan.
 *   - against a running server (`url`): the same bots over real WebSockets in real time.
 * Both return a MatchResult (what the balance report reads) with the invariant violations found.
 */

export interface PlayerSpec {
  name: string;
  skill: Skill;
  handicap?: Handicap;
  /** How this player aims (default: the room's default, random). */
  target?: 'random' | 'retaliate' | 'manual';
}

export interface MatchConfig {
  seed: number;
  players: PlayerSpec[];
  settings?: Partial<RoomSettings>;
  faults?: FaultPlan;
  /** In process: which room service to host. Default 'real' (server/rooms) when it supports a Clock, else 'mock'. */
  server?: 'real' | 'mock';
  /** In process: supply the room service yourself (tests that break the server on purpose). */
  service?: (hub: () => Hub, clock: Clock) => RoomService;
  /** Give up after this much (virtual or real) time. Default 40 minutes. */
  maxMatchMs?: number;
  /** Real server: ws:// URL. Omit for in-process. */
  url?: string;
}

export interface RoundRecord {
  round: number;
  lengthMs: number;
  /** Player name, or null for a draw. */
  winner: string | null;
  /** By place. */
  standings: { name: string; place: number; sent: number; survivedMs: number }[];
}

export interface PlayerRecord {
  name: string;
  skill: string;
  pps: number;
  halfSend: boolean;
  halfReceive: boolean;
  /** The multipliers themselves (1, 0.5, or a what-if value such as 0.75). */
  sendMult: number;
  recvMult: number;
  seat: number;
  roundWins: number;
  matchWinner: boolean;
  /** Lines this player sent (server standings). */
  sent: number;
  survivedMs: number;
  garbageReceived: number;
  attackSent: number;
  /** Attack before cancelling, lines cancelled against the own queue, lines that rose into the field. */
  gross: number;
  cancelled: number;
  garbageIn: number;
  target: string;
}

export interface MatchResult {
  seed: number;
  players: PlayerRecord[];
  rounds: RoundRecord[];
  /** Virtual (in process) or real ms from first start to matchEnd. */
  matchMs: number;
  ended: boolean;
  violations: string[];
  /** Which room service answered: the server lane's (`real`), the sim's stand-in (`mock`), a WebSocket server (`remote`) or a test's own (`custom`). */
  server: 'real' | 'mock' | 'remote' | 'custom';
  faults: { disconnects: number; resumes: number; framesDelivered: number; resent: number };
  wallMs: number;
}

interface Env {
  server: MatchResult['server'];
  clock: Clock;
  /** Wait until cond() or maxMs; false on timeout. */
  until(cond: () => boolean, maxMs: number): Promise<boolean>;
  connectFor(i: number): (url: string) => Transport;
  onWelcome?(i: number): void;
  /** Cut bot i's link and keep it unreachable for `ms`. */
  outage(i: number, ms: number): void;
  tap: DeliveryTap | null;
  stats(): { framesDelivered: number };
  close(): void;
}

export const DEFAULT_MAX_MATCH_MS = 40 * 60_000;

export async function runMatch(cfg: MatchConfig): Promise<MatchResult> {
  const wall0 = Date.now();
  const plan = cfg.faults ?? NO_FAULTS;
  const env = cfg.url ? await realEnv(cfg, plan) : await virtualEnv(cfg);
  const clock = env.clock;
  const n = cfg.players.length;
  const rnd = makeRng(cfg.seed * 7919 + 13);
  const handicaps: Record<string, Handicap> = {};
  for (const p of cfg.players) if (p.handicap) handicaps[p.name] = p.handicap;

  const bots = cfg.players.map(
    (p, i) =>
      new BotClient({
        name: p.name,
        skill: p.skill,
        seed: cfg.seed * 1000 + i,
        clock,
        connect: env.connectFor(i),
        target: p.target,
        host: i === 0 ? { expected: n, settings: cfg.settings, handicaps } : undefined,
      }),
  );
  let disconnects = 0;
  let resumes = 0;
  bots.forEach((b, i) =>
    b.conn.on('welcome', (m) => {
      env.onWelcome?.(i);
      if (m.resumed) resumes++;
    }),
  );

  bots[0].create();
  const joined = await env.until(() => !!bots[0].room, cfg.url ? 20_000 : 5000);
  if (!joined) return fail(cfg, bots, env, wall0, 'host never got a room');
  const code = bots[0].room!.code;
  for (let i = 1; i < n; i++) bots[i].join(code);

  // Outages, per bot, from its first welcome until the match is over.
  let over = false;
  if (plan.disconnectMeanMs) {
    bots.forEach((b, i) => {
      const loop = () => {
        const gap = nextDisconnectGap(plan, rnd);
        if (!Number.isFinite(gap)) return;
        clock.setTimeout(function fire() {
          if (over) return;
          // Never stack an outage on a bot that is still reconnecting: that, not one cut, is what exhausts the grace.
          if (b.conn.state.status !== 'connected') return void clock.setTimeout(fire, 500);
          disconnects++;
          env.outage(i, outageLength(plan, rnd));
          loop();
        }, gap);
      };
      const off = b.conn.on('welcome', () => {
        off();
        loop();
      });
    });
  }

  const t0 = clock.now();
  const maxMs = cfg.maxMatchMs ?? DEFAULT_MAX_MATCH_MS;
  const ended = await env.until(() => bots.every((b) => b.matchEnds >= 1 || b.conn.state.status === 'lost'), maxMs);
  const matchMs = clock.now() - t0;
  over = true;
  // Let unacked reliable messages land, so counts can be compared exactly.
  await env.until(() => false, 6000);

  const result = collect(cfg, bots, env, { ended, matchMs, disconnects, resumes, wall0 });
  env.close();
  for (const b of bots) b.conn.leave();
  return result;
}

function fail(cfg: MatchConfig, bots: BotClient[], env: Env, wall0: number, why: string): MatchResult {
  env.close();
  return {
    seed: cfg.seed,
    players: [],
    rounds: [],
    matchMs: 0,
    ended: false,
    violations: [why],
    server: 'mock',
    faults: { disconnects: 0, resumes: 0, framesDelivered: 0, resent: 0 },
    wallMs: Date.now() - wall0,
  };
}

function collect(cfg: MatchConfig, bots: BotClient[], env: Env, x: { ended: boolean; matchMs: number; disconnects: number; resumes: number; wall0: number }): MatchResult {
  const host = bots[0];
  const room = host.room;
  const idOf = new Map<string, string>();
  for (const p of room?.players ?? []) idOf.set(p.id, p.name);
  const nameOf = (id: string | null | undefined) => (id ? (idOf.get(id) ?? id) : null);

  const roundNums = new Set<number>();
  for (const b of bots) for (const r of b.rounds.keys()) roundNums.add(r);
  const rounds: RoundRecord[] = [];
  for (const num of [...roundNums].sort((a, b) => a - b)) {
    const logs = bots.map((b) => b.rounds.get(num)).filter((l): l is RoundLog => !!l && !!l.standings);
    const first = logs[0];
    if (!first?.standings) continue;
    const st: RoundStanding[] = first.standings;
    rounds.push({
      round: num,
      lengthMs: Math.max(...st.map((s) => s.survivedMs)),
      winner: nameOf(first.winner),
      standings: st.map((s) => ({ name: nameOf(s.player) ?? s.player, place: s.place, sent: s.sent, survivedMs: s.survivedMs })),
    });
  }

  const finalWins = host.wins;
  const players: PlayerRecord[] = cfg.players.map((p, i) => {
    const b = bots[i];
    const id = b.me ?? '';
    let sent = 0;
    let survived = 0;
    for (const r of rounds) {
      const s = r.standings.find((q) => q.name === p.name);
      if (s) {
        sent += s.sent;
        survived += s.survivedMs;
      }
    }
    const h = p.handicap ?? NO_HANDICAP;
    return {
      name: p.name,
      skill: p.skill.name,
      pps: p.skill.pps,
      halfSend: h.send === 0.5,
      halfReceive: h.receive === 0.5,
      sendMult: h.send,
      recvMult: h.receive,
      seat: i,
      roundWins: finalWins[id] ?? 0,
      matchWinner: !!id && id === host.matchWinner,
      sent,
      survivedMs: survived,
      garbageReceived: [...b.rounds.values()].reduce((a, r) => a + r.garbageReceived, 0),
      attackSent: [...b.rounds.values()].reduce((a, r) => a + r.attackSent, 0),
      gross: [...b.rounds.values()].reduce((a, r) => a + r.gross, 0),
      cancelled: [...b.rounds.values()].reduce((a, r) => a + r.cancelled, 0),
      garbageIn: [...b.rounds.values()].reduce((a, r) => a + r.garbageIn, 0),
      target: p.target ?? 'random',
    };
  });

  let resent = 0;
  for (const b of bots) resent += (b.conn as unknown as { channel: { stats: { resent: number } } }).channel.stats.resent;
  const result: MatchResult = {
    seed: cfg.seed,
    players,
    rounds,
    matchMs: x.matchMs,
    ended: x.ended,
    violations: [],
    server: env.server,
    faults: { disconnects: x.disconnects, resumes: x.resumes, framesDelivered: env.stats().framesDelivered, resent },
    wallMs: Date.now() - x.wall0,
  };
  result.violations = checkInvariants({ cfg, bots, result, tap: env.tap, graceMs: RECONNECT_GRACE_MS, nameOf });
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// In-process environment: virtual clock, memory links, hub and room service.

async function virtualEnv(cfg: MatchConfig): Promise<Env> {
  const clock = new VirtualClock();
  const plan = cfg.faults ?? NO_FAULTS;
  const tap: DeliveryTap = { attacksHandled: new Map(), garbageSent: new Map() };
  let hub!: Hub;
  const made = await makeService(cfg, () => hub, clock);
  const service = tapService(made.service, tap);
  hub = new Hub({ rooms: service, clock, log: () => {} });
  const links: (MemoryLink | null)[] = cfg.players.map(() => null);
  const blockedUntil = cfg.players.map(() => 0);
  let linkSeed = cfg.seed * 31 + 1;
  let delivered = 0;
  const dropRnd = makeRng(cfg.seed * 6151 + 3);
  // A real WebSocket never loses a frame without closing, so loss only starts on a link whose handshake is done
  // (the join/create/welcome frames are plain frames outside the reliable stream).
  const settled = cfg.players.map(() => false);
  return {
    server: made.kind,
    clock,
    tap,
    onWelcome(i) {
      settled[i] = true;
    },
    async until(cond, maxMs) {
      return clock.runWhile(cond, maxMs, 50);
    },
    connectFor(i) {
      return () => {
        const link = createMemoryLink(linkFaults({ ...plan, dropRate: 0 }, linkSeed++), clock);
        links[i] = link;
        settled[i] = false;
        if (clock.now() < blockedUntil[i]) {
          link.cut();
          return link.a;
        }
        hub.connect(link.b);
        return plan.dropRate ? lossy(link.a, () => (settled[i] ? plan.dropRate! : 0), dropRnd) : link.a;
      };
    },
    outage(i, ms) {
      blockedUntil[i] = clock.now() + ms;
      const l = links[i];
      if (l) delivered += l.delivered;
      l?.cut();
    },
    stats() {
      return { framesDelivered: delivered + links.reduce((a, l) => a + (l?.delivered ?? 0), 0) };
    },
    close() {
      hub.stop();
    },
  };
}

/** Loses frames in both directions at the current rate (the memory link's own loss is fixed at creation). */
function lossy(inner: Transport, rate: () => number, rnd: () => number): Transport {
  return {
    get isOpen() {
      return inner.isOpen;
    },
    send(d) {
      if (rnd() >= rate()) inner.send(d);
    },
    close: () => inner.close(),
    onMessage(cb) {
      inner.onMessage((d) => rnd() >= rate() && cb(d));
    },
    onClose: (cb) => inner.onClose(cb),
  };
}

async function makeService(cfg: MatchConfig, hub: () => Hub, clock: Clock): Promise<{ service: RoomService; kind: 'real' | 'mock' | 'custom' }> {
  if (cfg.service) return { service: cfg.service(hub, clock), kind: 'custom' };
  if (cfg.server !== 'mock') {
    try {
      const mod = await import('../server/rooms/index.ts');
      // The server lane's service takes (hub, log, clock?). Use it when it declares the clock parameter.
      const factory = mod.createRoomService as (...a: unknown[]) => RoomService;
      // Options form: the real service draws targets and garbage holes from `random`, so seed it and a run repeats exactly.
      if (factory.length >= 3 || cfg.server === 'real') return { service: factory(hub, () => {}, { clock, random: makeRng(cfg.seed * 977 + 5) }), kind: 'real' };
    } catch {
      if (cfg.server === 'real') throw new Error('server/rooms not available');
    }
  }
  return { service: createMockRoomService(hub, clock, cfg.seed), kind: 'mock' };
}

/** Wrap the room service to count what it is handed (attacks) and what it sends (garbage), per player id. */
function tapService(inner: RoomService, tap: DeliveryTap): RoomService {
  const proxies = new Map<string, Session>();
  const wrap = (s: Session): Session => {
    let p = proxies.get(s.id);
    if (!p) {
      p = new Proxy(s, {
        get(target, prop) {
          if (prop === 'send') {
            return (msg: ServerMsg) => {
              if (msg.t === 'garbage') {
                const e = tap.garbageSent.get(s.id) ?? { msgs: 0, lines: 0 };
                e.msgs++;
                e.lines += msg.lines;
                tap.garbageSent.set(s.id, e);
              }
              target.send(msg);
            };
          }
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
        set(target, prop, value) {
          return Reflect.set(target, prop, value, target);
        },
      });
      proxies.set(s.id, p);
    }
    return p;
  };
  return {
    create: (s, m) => inner.create(wrap(s), m),
    join: (s, m) => inner.join(wrap(s), m),
    resume: (s) => inner.resume(wrap(s)),
    handle: (s, m) => {
      if (m.t === 'attack') {
        const e = tap.attacksHandled.get(s.id) ?? { msgs: 0, lines: 0 };
        e.msgs++;
        e.lines += m.lines;
        tap.attacksHandled.set(s.id, e);
      }
      inner.handle(wrap(s), m);
    },
    disconnected: (s) => inner.disconnected(wrap(s)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Real environment: a running server over WebSocket, real time.

async function realEnv(cfg: MatchConfig, plan: FaultPlan): Promise<Env> {
  const { realClock } = await import('../shared/index.ts');
  const clock = realClock;
  const rnd = makeRng(cfg.seed * 104729 + 7);
  const url = cfg.url!;
  const blockedUntil = cfg.players.map(() => 0);
  const current: (Transport | null)[] = cfg.players.map(() => null);
  const settled = cfg.players.map(() => false);
  return {
    server: 'remote',
    onWelcome(i) {
      settled[i] = true;
    },
    clock,
    tap: null,
    until(cond, maxMs) {
      return new Promise((resolve) => {
        const end = Date.now() + maxMs;
        const h = setInterval(() => {
          if (cond()) {
            clearInterval(h);
            resolve(true);
          } else if (Date.now() >= end) {
            clearInterval(h);
            resolve(cond());
          }
        }, 50);
      });
    },
    connectFor(i) {
      return () => {
        const raw = wsClientTransport(url);
        if (clock.now() < blockedUntil[i]) {
          raw.close();
          return raw;
        }
        settled[i] = false;
        const t = plan.latencyMs || plan.jitterMs || plan.dropRate ? withFaults(raw, plan, clock, rnd, () => settled[i]) : raw;
        current[i] = t;
        return t;
      };
    },
    outage(i, ms) {
      blockedUntil[i] = clock.now() + ms;
      current[i]?.close();
    },
    stats: () => ({ framesDelivered: 0 }),
    close() {},
  };
}
