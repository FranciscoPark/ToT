import { describe, expect, it } from 'vitest';
import { createMemoryLink, type LinkFaults, PROTOCOL_VERSION, RECONNECT_GRACE_MS } from '../../shared/index.ts';
import { Bot, type BotOptions, seeded, server } from './rooms-harness.ts';

/*
 * Stability under faults, on fake time: full 6-player matches over memory links with latency, jitter, reordering,
 * drops and cuts. The books must balance afterwards:
 *   - every attack a client sent reached the room service exactly once, in order (wiretap == client log)
 *   - garbage lines the server routed == garbage lines the clients received, and no garbage id arrived twice
 */

type Srv = ReturnType<typeof server>;

function match(srv: Srv, n: number, opts: BotOptions, seed: number, winsToMatch = 3) {
  const rnd = seeded(seed);
  const bots: Bot[] = [];
  const host = new Bot(srv.hub, srv.clock, 'H', { random: rnd, ...opts, autoReady: true });
  host.conn.create('H');
  srv.clock.advance(1000);
  const code = host.room!.code;
  host.send({ t: 'settings', settings: { winsToMatch } });
  bots.push(host);
  for (let i = 1; i < n; i++) {
    const b = new Bot(srv.hub, srv.clock, `B${i}`, { random: rnd, ...opts, autoReady: true });
    b.conn.join(code, `B${i}`);
    bots.push(b);
  }
  srv.clock.advance(3000);
  host.send({ t: 'start' });
  return { bots, host, code };
}

/** Let resends and reconnects settle with every link healthy. */
function settle(srv: Srv, bots: Bot[], ms = 15_000) {
  for (const b of bots) {
    b.halt();
    b.goOnline();
  }
  srv.clock.advance(ms);
}

function books(srv: Srv, bots: Bot[]) {
  const totals = srv.registry.totals();
  let received = 0;
  let dups = 0;
  let attacksSent = 0;
  for (const b of bots) {
    received += b.garbageLines;
    dups += b.dupGarbage;
    attacksSent += b.sentSeqs.length;
    // Exactly once and in order: the room service saw this client's attack seqs exactly as it sent them.
    expect(srv.tap.attacks.get(b.id) ?? [], `attacks of ${b.name}`).toEqual(b.sentSeqs);
  }
  expect(dups).toBe(0);
  expect(received).toBe(totals.garbageLines);
  return { routedLines: totals.garbageLines, receivedLines: received, garbageMsgs: totals.garbageMsgs, attacksSent, rounds: totals.rounds, matches: totals.matches };
}

const FAULTS: Record<string, LinkFaults> = {
  clean: {},
  latency: { latencyMs: 80 },
  jitter: { latencyMs: 40, jitterMs: 120 },
  reorder: { latencyMs: 30, jitterMs: 150, ordered: false },
  drops: { latencyMs: 30, jitterMs: 60, ordered: false, dropRate: 0.1 },
  hostile: { latencyMs: 60, jitterMs: 250, ordered: false, dropRate: 0.25 },
};

describe('rooms stability: 6-player matches under link faults', () => {
  for (const [name, faults] of Object.entries(FAULTS)) {
    it(`full 3-win match, faults: ${name}`, () => {
      const srv = server({ seed: name.length });
      const { bots } = match(srv, 6, { faults, attackEveryMs: 600, dieAfterMs: [2000, 12000] }, 11);
      // Up to 3 wins over 6 players can take up to 13 rounds.
      for (let i = 0; i < 400 && bots[0].of('matchEnd').length === 0; i++) srv.clock.advance(1000);
      settle(srv, bots);
      expect(bots[0].of('matchEnd').length).toBeGreaterThan(0);
      const winner = bots[0].of('matchEnd')[0].winner;
      for (const b of bots) expect(b.of('matchEnd')[0].winner).toBe(winner);
      const r = books(srv, bots);
      expect(r.attacksSent).toBeGreaterThan(50);
      console.log(`[stability ${name}]`, JSON.stringify(r));
    });
  }

  it('disconnect storm: random cuts every few seconds, some players gone 3-9 s, some past the 10 s grace', () => {
    const srv = server({ seed: 5 });
    const faults = FAULTS.drops;
    const { bots } = match(srv, 6, { faults, attackEveryMs: 500, dieAfterMs: [4000, 20000] }, 23);
    const rnd = seeded(77);
    let cuts = 0;
    let lapses = 0;
    let shortOutages = 0;
    for (let t = 0; t < 600 && bots[0].of('matchEnd').length === 0; t++) {
      srv.clock.advance(1000);
      const b = bots[Math.floor(rnd() * bots.length)];
      if ((t === 15 || t === 45) && !b.offline) {
        // Past the grace: out for this round, back for the next.
        b.goOffline();
        lapses++;
        srv.clock.setTimeout(() => b.goOnline(), RECONNECT_GRACE_MS + 3000);
        continue;
      }
      const roll = rnd();
      if (roll < 0.3) {
        b.cut();
        cuts++;
      } else if (roll < 0.36 && !b.offline) {
        const long = rnd() < 0.3;
        b.goOffline();
        if (long) lapses++;
        else shortOutages++;
        srv.clock.setTimeout(() => b.goOnline(), long ? RECONNECT_GRACE_MS + 3000 : 3000 + rnd() * 6000);
      }
    }
    settle(srv, bots, 30_000);
    expect(bots[0].of('matchEnd').length).toBeGreaterThan(0);
    expect(lapses).toBeGreaterThanOrEqual(2);
    expect(srv.logs.some((l) => l.includes('lapsed'))).toBe(true);
    const r = books(srv, bots);
    // Everybody ends up connected and in the same room state.
    for (const b of bots) expect(b.conn.state.status).toBe('connected');
    expect(new Set(bots.map((b) => b.room!.phase)).size).toBe(1);
    console.log('[stability storm]', JSON.stringify({ ...r, cuts, shortOutages, lapses }));
  });

  it('host killed mid-round under faults: host migrates, the match still finishes and balances', () => {
    const srv = server({ seed: 9 });
    const { bots, host } = match(srv, 6, { faults: FAULTS.jitter, attackEveryMs: 600, dieAfterMs: [5000, 15000] }, 31);
    srv.clock.advance(6000);
    expect(host.room!.phase).toBe('playing');
    host.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 5000);
    const rest = bots.slice(1);
    expect(rest[0].room!.hostId).toBe(rest[0].id);
    for (let i = 0; i < 400 && rest[0].of('matchEnd').length === 0; i++) srv.clock.advance(1000);
    // The old host never comes back in this test: leave its books out (its outbox died with it).
    settle(srv, rest);
    expect(rest[0].of('matchEnd').length).toBeGreaterThan(0);
    for (const b of rest) expect(srv.tap.attacks.get(b.id) ?? []).toEqual(b.sentSeqs);
    for (const b of rest) expect(b.dupGarbage).toBe(0);
  });

  it('many rooms at once (40 rooms x 6 players, faults), no cross-room leakage', () => {
    const srv = server({ seed: 3 });
    const all: { bots: Bot[]; code: string }[] = [];
    for (let i = 0; i < 40; i++) all.push(match(srv, 6, { faults: FAULTS.drops, attackEveryMs: 700, dieAfterMs: [2000, 10000] }, 100 + i, 2));
    expect(srv.registry.roomCount).toBe(40);
    for (let i = 0; i < 400 && all.some((x) => x.bots[0].of('matchEnd').length === 0); i++) srv.clock.advance(1000);
    const everyone = all.flatMap((x) => x.bots);
    settle(srv, everyone);
    for (const { bots, code } of all) {
      const ids = new Set(bots.map((b) => b.id));
      expect(bots[0].of('matchEnd').length).toBeGreaterThan(0);
      for (const b of bots) {
        expect(b.room!.code).toBe(code);
        for (const s of b.of('start')) for (const p of s.players) expect(ids.has(p)).toBe(true);
        for (const g of b.of('garbage')) expect(ids.has(g.from)).toBe(true);
        for (const d of b.of('dead')) expect(ids.has(d.player)).toBe(true);
      }
    }
    const r = books(srv, everyone);
    console.log('[stability 40 rooms]', JSON.stringify(r));
  });

  it('malformed flood: junk before and after the handshake, in and across rooms, never crashes or leaks', () => {
    const srv = server({ seed: 4 });
    const { bots: a } = match(srv, 4, { faults: FAULTS.jitter, attackEveryMs: 600, dieAfterMs: [3000, 12000] }, 41);
    const { bots: b, code: codeB } = match(srv, 3, { faults: FAULTS.jitter, attackEveryMs: 600, dieAfterMs: [3000, 12000] }, 42);
    const rnd = seeded(5);
    // Raw sockets that never handshake.
    const raw = Array.from({ length: 5 }, () => {
      const link = createMemoryLink({}, srv.clock);
      srv.hub.connect(link.b);
      link.a.onMessage(() => {});
      return link;
    });
    // A member of room B gone rogue: valid frames with bad content, host-only commands, wrong phases.
    const rogue = b[2];
    const junk = (): string => {
      const k = Math.floor(rnd() * 10);
      const s = Math.floor(rnd() * 1e6);
      switch (k) {
        case 0:
          return 'x'.repeat(Math.floor(rnd() * 9000));
        case 1:
          return '{"m":';
        case 2:
          return JSON.stringify({ s, m: { t: 'attack', lines: 1e9, seq: -1 } });
        case 3:
          return JSON.stringify({ m: { t: 'join', code: codeB, name: '', v: PROTOCOL_VERSION } });
        case 4:
          return JSON.stringify({ m: { t: 'join', code: codeB, name: 'Z', v: PROTOCOL_VERSION, token: 'nope', ack: 3 } });
        case 5:
          return JSON.stringify({ s, a: 'q', m: { t: 'board', cells: '!!', pending: -1, pieces: 0, hold: 'Q' } });
        case 6:
          return JSON.stringify([1, 2, 3]);
        case 7:
          return JSON.stringify({ m: { t: 'create', name: 'x'.repeat(100), v: PROTOCOL_VERSION } });
        case 8:
          return JSON.stringify({ s: 1e12, m: { t: '__proto__' } });
        default:
          return String.fromCharCode(...Array.from({ length: 64 }, () => Math.floor(rnd() * 65535)));
      }
    };
    let frames = 0;
    for (let t = 0; t < 120; t++) {
      for (const l of raw) for (let i = 0; i < 20; i++, frames++) l.a.send(junk());
      for (let i = 0; i < 10; i++, frames++) rogue.send(([
        { t: 'start' },
        { t: 'settings', settings: { winsToMatch: 1 } },
        { t: 'handicap', player: a[0].id, handicap: { send: 0.5, receive: 0.5 } },
        { t: 'target', mode: 'manual', player: a[0].id },
        { t: 'spectate', on: true },
        { t: 'ready', ready: true },
        { t: 'rematch' },
        { t: 'attack', lines: 1, seq: 0 },
        { t: 'dead', at: -5 },
        { t: 'board', cells: 'zz', pending: 0, pieces: 0, hold: null },
      ] as const)[i] as never);
      srv.clock.advance(1000);
    }
    for (let i = 0; i < 400 && a[0].of('matchEnd').length === 0; i++) srv.clock.advance(1000);
    settle(srv, [...a, ...b]);
    expect(srv.logs.filter((l) => l.includes('threw'))).toEqual([]);
    expect(a[0].of('matchEnd').length).toBeGreaterThan(0);
    // Room A never heard of room B's players (nor of the rogue's manual target into A).
    const idsA = new Set(a.map((x) => x.id));
    for (const x of a) for (const g of x.of('garbage')) expect(idsA.has(g.from)).toBe(true);
    for (const x of a) expect(srv.tap.attacks.get(x.id) ?? []).toEqual(x.sentSeqs);
    expect(srv.registry.roomCount).toBe(2);
    console.log('[stability flood]', JSON.stringify({ frames, rooms: srv.registry.roomCount, sessions: srv.hub.sessionCount }));
  });
});
