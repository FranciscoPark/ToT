import { describe, expect, it } from 'vitest';
import { Connection } from '../../client/net/connection.ts';
import { COUNTDOWN_MS, createMemoryLink, encodeBoard, HEARTBEAT_TIMEOUT_MS, type MemoryLink, RECONNECT_GRACE_MS, ROUND_RESULT_MS, type ServerMsgOf } from '../../shared/index.ts';
import { ROUND_SETTLE_MS } from '../rooms/room.ts';
import { Bot, type BotOptions, seeded, server } from './rooms-harness.ts';

/*
 * Decision #33: a join without a token whose nickname matches a member whose link is down takes that member's place
 * (same id, seat, wins, host role if still held), on a new token and a fresh stream; the old token stops working.
 * A connected member's name stays plainly taken; asking only to watch under a held seat's name is refused.
 */

type Srv = ReturnType<typeof server>;
const STILL: BotOptions = { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rejoin: false, rematch: false };

function room(srv: Srv, n: number, opts: BotOptions = {}) {
  const rnd = seeded(5);
  const bots: Bot[] = [];
  for (let i = 0; i < n; i++) {
    const b = new Bot(srv.hub, srv.clock, `P${i}`, { random: rnd, autoReady: false, ...STILL, ...opts });
    if (i === 0) b.conn.create('P0');
    else b.conn.join(bots[0].room!.code, `P${i}`);
    srv.clock.advance(50);
    bots.push(b);
  }
  srv.clock.advance(100);
  return { bots, code: bots[0].room!.code };
}

function readyAll(srv: Srv, bots: Bot[]) {
  for (const b of bots) b.send({ t: 'ready', ready: true });
  srv.clock.advance(100);
}

/** A new tab: joins by name, no token. */
function newTab(srv: Srv, code: string, name: string, opts: BotOptions = {}) {
  const b = new Bot(srv.hub, srv.clock, name, { ...STILL, autoReady: false, ...opts });
  b.conn.join(code, name);
  srv.clock.advance(50);
  return b;
}

describe('rooms: a held seat taken over by nickname', () => {
  it('lobby, past the grace: same id, seat and name; not ready; the old token gets badToken and stops', () => {
    const srv = server();
    const { bots, code } = room(srv, 3);
    readyAll(srv, bots);
    const old = bots[1];
    const id = old.id;
    old.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 2000);
    const tab = newTab(srv, code, 'p1'); // case-insensitive, like nameTaken
    const w = tab.of('welcome')[0];
    expect(w).toMatchObject({ you: id, resumed: true, retaken: true, spectator: false });
    expect(tab.me).toMatchObject({ id, seat: 1, name: 'P1', connected: true, ready: false });
    expect(bots[0].room!.players.map((p) => p.id)).toEqual(bots.map((b) => b.id));
    expect(srv.logs.some((l) => l.includes(`${id} retaken by nickname`))).toBe(true);
    // The old tab comes back with its token: badToken, it stops (lost), and the new tab keeps the seat.
    old.goOnline();
    srv.clock.advance(5000);
    expect(old.of('error').map((e) => e.code)).toContain('badToken');
    expect(old.conn.state.status).toBe('lost');
    expect(tab.conn.state.status).toBe('connected');
    expect(bots[0].room!.players.find((p) => p.id === id)).toMatchObject({ connected: true });
    srv.clock.advance(60_000);
    expect(tab.of('error')).toEqual([]);
    expect(tab.of('welcome').length).toBe(1);
  });

  it('lobby, inside the grace: ready is kept (the seat never lapsed)', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    readyAll(srv, bots);
    const id = bots[1].id;
    bots[1].goOffline();
    srv.clock.advance(2000);
    const tab = newTab(srv, code, 'P1');
    expect(tab.id).toBe(id);
    expect(tab.me).toMatchObject({ ready: true, connected: true });
  });

  it('a connected holder is refused with plain nameTaken, even when its socket is silent but not timed out', () => {
    const srv = server();
    const { bots, code } = room(srv, 2, { faults: { dropRate: 1 } });
    const dup = newTab(srv, code, 'P1');
    expect(dup.of('error')).toEqual([{ t: 'error', code: 'nameTaken' }]);
    // Every frame of P1's link is lost now; until the heartbeat timeout the server still counts it connected.
    srv.clock.advance(HEARTBEAT_TIMEOUT_MS / 2);
    const dup2 = newTab(srv, code, 'P1');
    expect(dup2.of('error')).toEqual([{ t: 'error', code: 'nameTaken' }]);
    expect(dup2.id).toBe('');
    expect(bots[0].room).not.toBeNull();
  });

  it('two tabs race for the same held name: the first wins, the second gets nameTaken', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    const id = bots[1].id;
    bots[1].goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 1000);
    const a = new Bot(srv.hub, srv.clock, 'P1', STILL);
    const b = new Bot(srv.hub, srv.clock, 'P1', STILL);
    a.conn.join(code, 'P1');
    b.conn.join(code, 'P1');
    srv.clock.advance(50);
    expect(a.id).toBe(id);
    expect(b.id).toBe('');
    expect(b.of('error')).toEqual([{ t: 'error', code: 'nameTaken' }]);
    expect(srv.hub.sessionCount).toBe(2);
  });

  it('asking only to watch under a held seat name is refused as held; a held spectator is taken back as a spectator', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    const watcher = new Bot(srv.hub, srv.clock, 'W', STILL);
    watcher.conn.join(code, 'W', true);
    srv.clock.advance(50);
    const wid = watcher.id;
    bots[1].goOffline();
    watcher.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 1000);
    const peek = new Bot(srv.hub, srv.clock, 'P1', STILL);
    peek.conn.join(code, 'P1', true);
    srv.clock.advance(50);
    expect(peek.of('error')).toEqual([{ t: 'error', code: 'nameTaken', detail: 'held' }]);
    const w2 = new Bot(srv.hub, srv.clock, 'W', STILL);
    w2.conn.join(code, 'W', true);
    srv.clock.advance(50);
    expect(w2.of('welcome')[0]).toMatchObject({ you: wid, spectator: true, retaken: true });
  });

  it('host seat inside the grace: the host role comes back with it; past the grace it has moved on', () => {
    const srv = server();
    const { bots, code } = room(srv, 3);
    const hostId = bots[0].id;
    bots[0].goOffline();
    srv.clock.advance(3000);
    expect(bots[1].room!.hostId).toBe(hostId);
    const tab = newTab(srv, code, 'P0');
    expect(tab.id).toBe(hostId);
    expect(tab.room!.hostId).toBe(hostId);
    tab.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 1000);
    expect(bots[1].room!.hostId).toBe(bots[1].id);
    const tab2 = newTab(srv, code, 'P0');
    expect(tab2.id).toBe(hostId);
    expect(tab2.room!.hostId).toBe(bots[1].id);
  });

  it('countdown: the takeover plays the round that is about to start', () => {
    const srv = server();
    const { bots, code } = room(srv, 3);
    readyAll(srv, bots);
    bots[0].send({ t: 'start' });
    srv.clock.advance(300);
    const id = bots[2].id;
    bots[2].goOffline();
    srv.clock.advance(500);
    const tab = newTab(srv, code, 'P2');
    expect(tab.id).toBe(id);
    const resume = tab.of('resume')[0];
    expect(resume.round!.players).toContain(id);
    expect(resume.round!.alive).toContain(id);
    srv.clock.advance(COUNTDOWN_MS);
    expect(tab.room!.phase).toBe('playing');
    expect(tab.room!.players.find((p) => p.id === id)).toMatchObject({ alive: true, connected: true });
  });

  it('mid-round past the grace: watches this round, plays the next, keeps its wins', () => {
    const srv = server();
    const { bots, code } = room(srv, 3);
    bots[0].send({ t: 'settings', settings: { winsToMatch: 3 } });
    readyAll(srv, bots);
    bots[0].send({ t: 'start' });
    const [a, b, c] = bots;
    srv.clock.advance(COUNTDOWN_MS + 500);
    a.send({ t: 'dead', at: 100 });
    c.send({ t: 'dead', at: 200 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    srv.clock.advance(COUNTDOWN_MS + 500);
    const id = b.id;
    b.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 2000);
    expect(a.of('dead').at(-1)).toMatchObject({ player: id });
    const tab = newTab(srv, code, 'P1');
    expect(tab.id).toBe(id);
    expect(tab.of('resume')[0].round!.alive).not.toContain(id);
    expect(tab.me).toMatchObject({ wins: 1, connected: true });
    c.send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    expect(tab.of('roundEnd').length).toBe(1);
    expect(tab.of('start').at(-1)!.players).toContain(id);
    expect(tab.me!.wins).toBe(1);
  });

  it('roundEnd and matchEnd: the result missed while away is delivered to the new tab', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    bots[0].send({ t: 'settings', settings: { winsToMatch: 2 } });
    readyAll(srv, bots);
    bots[0].send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 500);
    const id = bots[1].id;
    bots[1].goOffline();
    bots[0].send({ t: 'dead', at: 300 });
    srv.clock.advance(ROUND_SETTLE_MS + 200);
    expect(bots[0].room!.phase).toBe('roundEnd');
    const tab = newTab(srv, code, 'P1');
    expect(tab.id).toBe(id);
    expect(tab.of('roundEnd')).toMatchObject([{ winner: id }]);
    expect(tab.me!.wins).toBe(1);
    srv.clock.advance(ROUND_RESULT_MS + COUNTDOWN_MS + 500);
    bots[0].send({ t: 'dead', at: 300 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 200);
    expect(bots[0].room!.phase).toBe('matchEnd');
    tab.goOffline();
    srv.clock.advance(1000);
    const tab2 = newTab(srv, code, 'P1');
    expect(tab2.id).toBe(id);
    expect(tab2.of('matchEnd')).toMatchObject([{ winner: id }]);
    expect(tab2.me!.wins).toBe(2);
  });
});

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

/** A page with a real Connection, a pretend game that queues garbage and reports it in its boards. */
function page(srv: Srv) {
  let link: MemoryLink | null = null;
  let dead = false;
  const conn = new Connection({
    clock: srv.clock,
    storage: memoryStorage(),
    connect: () => {
      link = createMemoryLink({ latencyMs: 40 }, srv.clock);
      if (dead) link.cut();
      else srv.hub.connect(link.b);
      return link.a;
    },
  });
  const p = {
    conn,
    taken: [] as ServerMsgOf<'garbage'>[],
    resumes: [] as ServerMsgOf<'resume'>[],
    welcomes: [] as ServerMsgOf<'welcome'>[],
    sent: [] as number[],
    seq: 0,
    attack(lines: number) {
      p.sent.push(++p.seq);
      conn.send({ t: 'attack', lines, seq: p.seq });
    },
    lock() {
      conn.send({ t: 'board', cells: encodeBoard(Array.from({ length: 200 }, () => 0)), pending: 0, pieces: p.seq, hold: null });
    },
    kill() {
      dead = true;
      link?.cut();
    },
  };
  conn.on('garbage', (g) => p.taken.push(g));
  conn.on('resume', (m) => p.resumes.push(m));
  conn.on('welcome', (m) => p.welcomes.push(m));
  return p;
}

describe('rooms: takeover inside the grace, mid-round (exactly once)', () => {
  for (const seed of [1, 2, 3]) {
    it(`the new tab restores from the server board copy; garbage reaches the game once each (seed ${seed})`, () => {
      const srv = server({ seed });
      const rnd = seeded(seed);
      const a = new Bot(srv.hub, srv.clock, 'A', { random: rnd, ...STILL, autoReady: true });
      a.conn.create('A');
      srv.clock.advance(200);
      const code = a.room!.code;
      const b1 = page(srv);
      b1.conn.join(code, 'B');
      srv.clock.advance(200);
      b1.conn.send({ t: 'ready', ready: true });
      srv.clock.advance(200);
      a.send({ t: 'start' });
      srv.clock.advance(COUNTDOWN_MS + 200);
      const bId = b1.welcomes[0].you;
      for (let i = 0; i < 20; i++) {
        a.send({ t: 'attack', lines: 1 + Math.floor(rnd() * 4), seq: i + 1 });
        if (rnd() < 0.5) b1.attack(1 + Math.floor(rnd() * 3));
        srv.clock.advance(60 + Math.floor(rnd() * 100));
        if (rnd() < 0.4) b1.lock();
      }
      // Garbage on the wire when the tab closes: queued on the old stream, never acked.
      a.send({ t: 'attack', lines: 3, seq: 99 });
      srv.clock.advance(20);
      b1.kill();
      srv.clock.advance(1000);
      expect(a.room!.players.find((p) => p.id === bId)).toMatchObject({ connected: false, alive: true });
      // A new tab (no token, no stream) joins with the same name inside the grace.
      const b2 = page(srv);
      b2.conn.join(code, 'B');
      srv.clock.advance(1000);
      expect(b2.welcomes[0]).toMatchObject({ you: bId, retaken: true, ack: 0 });
      expect(b2.conn.state.status).toBe('connected');
      const resume = b2.resumes.at(-1)!;
      expect(resume.round!.alive).toContain(bId);
      const gid = resume.round!.boards[bId]?.gid ?? 0;
      // The game rebuilt from the board copy holds the garbage up to gid; the new tab got the rest, once each.
      const kept = b1.taken.filter((g) => g.id <= gid);
      const all = [...kept, ...b2.taken].map((g) => g.id);
      expect(new Set(all).size).toBe(all.length);
      expect([...kept, ...b2.taken].reduce((n, g) => n + g.lines, 0)).toBe(srv.tap.garbageTo.get(bId));
      expect(b2.taken.every((g) => g.id > gid)).toBe(true);
      // The new stream works both ways: an attack from the new tab is routed and counted once.
      const before = srv.tap.attacks.get(bId)?.length ?? 0;
      b2.attack(1);
      a.send({ t: 'attack', lines: 2, seq: 100 });
      srv.clock.advance(500);
      expect(srv.tap.attacks.get(bId)!.length).toBe(before + 1);
      expect(b2.taken.at(-1)!.from).toBe(a.id);
      const ids = [...kept, ...b2.taken].map((g) => g.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  }
});
