import { describe, expect, it } from 'vitest';
import {
  type ClientMsg,
  type Clock,
  createMemoryLink,
  HEARTBEAT_MS,
  HEARTBEAT_TIMEOUT_MS,
  isReliable,
  type LinkFaults,
  type MemoryLink,
  PROTOCOL_VERSION,
  ReliableChannel,
  type ServerMsg,
  type ServerMsgOf,
} from '../../shared/index.ts';
import { Hub, type RoomService, type Session } from '../hub.ts';
import { createRoomService } from '../rooms/index.ts';

/*
 * The hub over memory links on fake time, with the stub room service (or a recording wrapper around it). A test
 * client speaks the wire protocol by hand: plain handshake frames, then a ReliableChannel after welcome.
 */

function fakeClock(): Clock & { advance(ms: number): void } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; id: number; fn: () => void }>();
  return {
    now: () => now,
    setTimeout(fn: () => void, ms: number) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), id, fn });
      return id;
    },
    clearTimeout(h: unknown) {
      timers.delete(h as number);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        let next: { at: number; id: number; fn: () => void } | null = null;
        for (const t of timers.values()) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
        if (!next) break;
        timers.delete(next.id);
        now = next.at;
        next.fn();
      }
      now = end;
    },
  };
}

/** A stub room service that also records every session and every call, and can be told to throw. */
function recordingRooms(getHub: () => Hub) {
  const inner = createRoomService(getHub, () => {});
  const sessions = new Map<string, Session>();
  const calls: string[] = [];
  const throwOn = new Set<string>();
  const wrap =
    <A extends unknown[]>(name: string, fn: (s: Session, ...a: A) => void) =>
    (s: Session, ...a: A) => {
      calls.push(`${name}:${s.id}`);
      if (throwOn.has(name) || throwOn.has(`${name}:${s.id}`)) throw new Error(`boom in ${name}`);
      fn(s, ...a);
      sessions.set(s.id, s);
    };
  const rooms: RoomService = {
    create: wrap('create', inner.create),
    join: wrap('join', inner.join),
    resume: wrap('resume', inner.resume),
    handle: wrap('handle', inner.handle),
    disconnected: wrap('disconnected', inner.disconnected),
  };
  return { rooms, sessions, calls, throwOn };
}

function setup(roomsFor?: (getHub: () => Hub) => RoomService) {
  const clock = fakeClock();
  const logs: string[] = [];
  let hub!: Hub;
  const rec = recordingRooms(() => hub);
  hub = new Hub({ rooms: roomsFor ? roomsFor(() => hub) : rec.rooms, clock, log: (l) => logs.push(l) });
  return { clock, hub, logs, ...rec };
}

/** One hand-driven client socket. `got` is every server message, plain or from the stream, in delivery order. */
function client(hub: Hub, clock: Clock, faults: LinkFaults = { latencyMs: 5 }) {
  const link: MemoryLink = createMemoryLink(faults, clock);
  const ch = new ReliableChannel<ClientMsg, ServerMsg>({ isReliable: (m) => isReliable(m.t) });
  const got: ServerMsg[] = [];
  let closed = false;
  link.a.onMessage((d) => {
    for (const m of ch.receive(d)) {
      got.push(m);
      if (m.t === 'welcome') ch.attach((x) => link.a.send(x), m.ack, clock.now());
    }
  });
  link.a.onClose(() => (closed = true));
  hub.connect(link.b);
  return {
    link,
    ch,
    got,
    get closed() {
      return closed;
    },
    raw: (d: string) => link.a.send(d),
    hello: (m: ClientMsg) => link.a.send(JSON.stringify({ m })),
    send: (m: ClientMsg) => ch.send(m, clock.now()),
    of: <T extends ServerMsg['t']>(t: T) => got.filter((m): m is ServerMsgOf<T> => m.t === t),
  };
}

const v = PROTOCOL_VERSION;

function createRoom(hub: Hub, clock: ReturnType<typeof fakeClock>, name = 'Ann') {
  const c = client(hub, clock);
  c.hello({ t: 'create', name, v });
  clock.advance(20);
  const w = c.of('welcome')[0];
  return { c, w };
}

describe('Hub', () => {
  it('create -> welcome with a token; join by code -> both see the room', () => {
    const { hub, clock } = setup();
    const { c: a, w } = createRoom(hub, clock);
    expect(w).toMatchObject({ t: 'welcome', resumed: false, spectator: false, ack: 0 });
    expect(w.token.length).toBeGreaterThan(8);
    expect(w.room.players.map((p) => p.name)).toEqual(['Ann']);
    expect(w.room.hostId).toBe(w.you);
    expect(hub.sessionCount).toBe(1);

    const b = client(hub, clock);
    b.hello({ t: 'join', code: w.room.code.toLowerCase(), name: 'Bob', v });
    clock.advance(20);
    const wb = b.of('welcome')[0];
    expect(wb.you).not.toBe(w.you);
    expect(wb.token).not.toBe(w.token);
    for (const c of [a, b]) {
      const rooms = c.of('room');
      expect(rooms.length).toBeGreaterThan(0);
      expect(rooms[rooms.length - 1].room.players.map((p) => p.name)).toEqual(['Ann', 'Bob']);
    }
    expect(hub.sessionCount).toBe(2);
  });

  it('refused handshakes leave no session and the socket may try again', () => {
    const { hub, clock } = setup();
    const c = client(hub, clock);
    c.hello({ t: 'join', code: 'ZZZZ', name: 'Bob', v });
    clock.advance(20);
    expect(c.of('error')[0]).toMatchObject({ code: 'roomNotFound' });
    expect(hub.sessionCount).toBe(0);
    c.hello({ t: 'create', name: 'Bob', v });
    clock.advance(20);
    expect(c.of('welcome').length).toBe(1);
    expect(hub.sessionCount).toBe(1);
  });

  it('a page from another build gets badVersion, no session, and the socket is closed (it must reload)', () => {
    const { hub, clock } = setup();
    const c = client(hub, clock);
    c.hello({ t: 'create', name: 'Bob', v: v + 1 });
    clock.advance(20);
    expect(c.of('error')).toMatchObject([{ code: 'badVersion' }]);
    expect(hub.sessionCount).toBe(0);
    clock.advance(100);
    expect(c.closed).toBe(true);
    const r = client(hub, clock);
    r.hello({ t: 'join', code: 'ABCD', name: 'Bob', v: v + 1, token: 'old', ack: 3 });
    clock.advance(200);
    expect(r.of('error')).toMatchObject([{ code: 'badVersion' }]);
    expect(r.closed).toBe(true);
  });

  it('drops malformed, oversized and unknown frames without throwing, before and after the handshake', () => {
    const { hub, clock, calls, logs } = setup();
    const c = client(hub, clock);
    const junk = [
      '',
      'garbage{',
      'null',
      '7',
      '[]',
      '{"m":null}',
      '{"m":"create"}',
      JSON.stringify({ m: { t: 'nope' } }),
      JSON.stringify({ m: { t: 'create' } }),
      JSON.stringify({ m: { t: 'create', name: 'x'.repeat(5000), v } }),
      JSON.stringify({ m: { t: 'ready', ready: true } }),
      JSON.stringify({ m: { t: 'ping', n: 1 } }),
      JSON.stringify({ m: { t: 'join', code: 5, name: 'a', v } }),
    ];
    for (const j of junk) expect(() => c.raw(j)).not.toThrow();
    clock.advance(50);
    expect(c.got).toEqual([]);
    expect(calls).toEqual([]);
    expect(hub.sessionCount).toBe(0);

    c.hello({ t: 'create', name: 'Ann', v });
    clock.advance(20);
    expect(c.of('welcome').length).toBe(1);
    // After the handshake: junk frames, a reliable frame holding an unknown or oversized message (consumes its
    // sequence number, then dropped), a second create/join (ignored) -- then a real message still works.
    for (const j of junk) c.raw(j);
    c.raw(JSON.stringify({ s: 1, m: { t: 'bogus' } }));
    c.raw(JSON.stringify({ s: 2, m: { t: 'settings', settings: { winsToMatch: 'x'.repeat(5000) } } }));
    c.raw(JSON.stringify({ s: 3, m: { t: 'create', name: 'Eve', v } }));
    c.raw(JSON.stringify({ s: 'x', m: { t: 'ready', ready: true } }));
    clock.advance(20);
    const before = calls.length;
    c.raw(JSON.stringify({ s: 4, m: { t: 'ready', ready: true } }));
    clock.advance(20);
    expect(calls.slice(before)).toEqual([`handle:${c.of('welcome')[0].you}`]);
    expect(c.of('room').at(-1)!.room.players[0].ready).toBe(true);
    expect(hub.sessionCount).toBe(1);
    expect(logs.filter((l) => l.includes('threw'))).toEqual([]);
  });

  it('a throwing room service does not break the hub or other sessions', () => {
    const { hub, clock, throwOn, logs } = setup();
    const { c: a, w } = createRoom(hub, clock);
    const b = client(hub, clock);
    b.hello({ t: 'join', code: w.room.code, name: 'Bob', v });
    clock.advance(20);
    const bId = b.of('welcome')[0].you;

    throwOn.add(`handle:${bId}`);
    b.send({ t: 'ready', ready: true });
    clock.advance(20);
    expect(logs.some((l) => l.includes('boom in handle'))).toBe(true);
    a.send({ t: 'ready', ready: true });
    clock.advance(20);
    for (const c of [a, b]) expect(c.of('room').at(-1)!.room.players.map((p) => p.ready)).toEqual([true, false]);

    // A throwing create leaves no session behind; the next client is fine.
    throwOn.add('create');
    const c = client(hub, clock);
    c.hello({ t: 'create', name: 'Cy', v });
    clock.advance(20);
    expect(c.got).toEqual([]);
    expect(hub.sessionCount).toBe(2);
    throwOn.delete('create');
    c.hello({ t: 'create', name: 'Cy', v });
    clock.advance(20);
    expect(c.of('welcome').length).toBe(1);

    // Throwing disconnected / resume handlers are survived too.
    throwOn.add('disconnected');
    a.link.cut();
    clock.advance(20);
    expect(logs.some((l) => l.includes('boom in disconnected'))).toBe(true);
    b.send({ t: 'ready', ready: false });
    throwOn.delete(`handle:${bId}`);
    b.send({ t: 'ready', ready: true });
    clock.advance(20);
    expect(b.ch.unacked).toBe(0);
  });

  it('resume: same id, welcome resumed, unacked reliable messages replayed exactly once (both ways)', () => {
    const { hub, clock, sessions, calls } = setup();
    const { c: a, w } = createRoom(hub, clock);
    const b = client(hub, clock);
    b.hello({ t: 'join', code: w.room.code, name: 'Bob', v });
    clock.advance(20);
    const s = sessions.get(w.you)!;

    s.send({ t: 'garbage', id: 1, lines: 2, hole: 3, from: 'p2' });
    clock.advance(20);
    expect(a.of('garbage').map((g) => g.id)).toEqual([1]);
    // Garbage 2 is in flight when the link dies; garbage 3 is sent while it is down.
    s.send({ t: 'garbage', id: 2, lines: 1, hole: 0, from: 'p2' });
    a.link.cut();
    a.ch.detach();
    clock.advance(20);
    expect(calls).toContain(`disconnected:${w.you}`);
    expect(s.connected).toBe(false);
    s.send({ t: 'garbage', id: 3, lines: 4, hole: 9, from: 'p2' });
    s.send({ t: 'room', room: w.room }); // latest-wins: dropped while down
    // The client queues a reliable message while down.
    a.send({ t: 'ready', ready: true });
    expect(b.of('room').at(-1)!.room.players[0].connected).toBe(false);

    // New socket, same client state: join with the token and the client's ack.
    const link2 = createMemoryLink({ latencyMs: 5 }, clock);
    const frames: string[] = [];
    link2.a.onMessage((d) => {
      frames.push(d);
      for (const m of a.ch.receive(d)) {
        a.got.push(m);
        if (m.t === 'welcome') a.ch.attach((x) => link2.a.send(x), m.ack, clock.now());
      }
    });
    hub.connect(link2.b);
    link2.a.send(JSON.stringify({ m: { t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: a.ch.receivedSeq } }));
    clock.advance(50);
    const w2 = a.of('welcome')[1];
    expect(w2).toMatchObject({ you: w.you, token: w.token, resumed: true });
    expect(a.of('garbage').map((g) => g.id)).toEqual([1, 2, 3]);
    expect(a.of('resume').length).toBe(1);
    // Garbage 1 was acked before the cut: not even put back on the wire.
    expect(frames.filter((f) => JSON.parse(f).m?.t === 'garbage').map((f) => JSON.parse(f).m.id)).toEqual([2, 3]);
    expect(a.ch.stats.duplicates).toBe(0);
    expect(b.of('room').at(-1)!.room.players[0]).toMatchObject({ connected: true, ready: true });
    expect(calls.filter((c) => c === `handle:${w.you}`).length).toBe(1);
    expect(hub.sessionCount).toBe(2);

    // Garbage 4 reaches the client but its ack dies with the link; a stale ack (0) in the next handshake replays
    // it, and the client channel drops the copy.
    s.send({ t: 'garbage', id: 4, lines: 1, hole: 1, from: 'p2' });
    clock.advance(6);
    expect(a.of('garbage').map((g) => g.id)).toEqual([1, 2, 3, 4]);
    link2.cut();
    a.ch.detach();
    clock.advance(20);
    const link3 = createMemoryLink({ latencyMs: 5 }, clock);
    link3.a.onMessage((d) => {
      for (const m of a.ch.receive(d)) a.got.push(m);
    });
    hub.connect(link3.b);
    link3.a.send(JSON.stringify({ m: { t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: 0 } }));
    clock.advance(50);
    expect(a.of('garbage').map((g) => g.id)).toEqual([1, 2, 3, 4]);
    expect(a.ch.stats.duplicates).toBe(1);
    expect(a.of('welcome').length).toBe(3);
  });

  it('a reloaded page (fresh channel, join.fresh) gets its welcome and resume although the old stream had advanced', () => {
    const { hub, clock, sessions } = setup();
    const { c: a, w } = createRoom(hub, clock);
    const s = sessions.get(w.you)!;
    for (let i = 1; i <= 5; i++) s.send({ t: 'garbage', id: i, lines: 1, hole: 0, from: 'p2' });
    clock.advance(20);
    expect(a.of('garbage').length).toBe(5);
    a.send({ t: 'ready', ready: true }); // the client stream has advanced too
    clock.advance(20);
    a.link.cut();
    clock.advance(20);
    // A new page: new channel, no memory.
    const b = client(hub, clock);
    b.hello({ t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: 0, fresh: true });
    clock.advance(50);
    expect(b.of('welcome')[0]).toMatchObject({ you: w.you, resumed: true });
    expect(b.of('resume').length).toBe(1);
    // And its first reliable message is not dropped as a duplicate of the old stream.
    b.send({ t: 'ready', ready: false });
    clock.advance(20);
    expect(b.ch.unacked).toBe(0);
  });

  it('join with an unknown token -> error badToken; a forgotten session token stops working', () => {
    const { hub, clock, sessions } = setup();
    const c = client(hub, clock);
    c.hello({ t: 'join', code: 'ABCD', name: 'Ann', v, token: 'nope', ack: 0 });
    clock.advance(20);
    expect(c.got).toEqual([{ t: 'error', code: 'badToken' }]);

    const { w } = createRoom(hub, clock);
    hub.forget(sessions.get(w.you)!);
    expect(hub.sessionCount).toBe(0);
    const d = client(hub, clock);
    d.hello({ t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: 0 });
    clock.advance(20);
    expect(d.of('error')[0]).toMatchObject({ code: 'badToken' });
  });

  it('a second socket with the same token replaces the first, which is told and closed', () => {
    const { hub, clock, calls } = setup();
    const { c: a, w } = createRoom(hub, clock);
    const a2 = client(hub, clock);
    a2.hello({ t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: 0 });
    clock.advance(200);
    expect(a.of('error').map((e) => e.code)).toEqual(['replaced']);
    expect(a.closed).toBe(true);
    expect(a2.of('welcome')[0]).toMatchObject({ you: w.you, resumed: true });
    // The old socket closing is not a disconnect of the session.
    expect(calls).not.toContain(`disconnected:${w.you}`);
    expect(a2.of('room').at(-1)!.room.players[0].connected).toBe(true);
    a2.send({ t: 'ready', ready: true });
    clock.advance(20);
    expect(a2.of('room').at(-1)!.room.players[0].ready).toBe(true);
    expect(hub.sessionCount).toBe(1);
  });

  it('a resume the room service refuses reaches the client as an error', () => {
    const { hub, clock, sessions } = setup();
    const { w } = createRoom(hub, clock);
    // The room is gone (e.g. grace over): the stub answers roomNotFound to the resume.
    sessions.get(w.you)!.roomCode = 'GONE';
    const c = client(hub, clock);
    c.hello({ t: 'join', code: w.room.code, name: 'Ann', v, token: w.token, ack: 0 });
    clock.advance(20);
    expect(c.of('error').map((e) => e.code)).toEqual(['roomNotFound']);
  });

  it('heartbeat: a silent link is closed after HEARTBEAT_TIMEOUT_MS; a pinging one stays', () => {
    const { hub, clock, calls } = setup();
    const { c: silent, w } = createRoom(hub, clock, 'Ann');
    const talker = client(hub, clock);
    talker.hello({ t: 'join', code: w.room.code, name: 'Bob', v });
    let n = 0;
    for (let t = 0; t < HEARTBEAT_TIMEOUT_MS - HEARTBEAT_MS; t += HEARTBEAT_MS) {
      clock.advance(HEARTBEAT_MS);
      talker.send({ t: 'ping', n: ++n });
    }
    expect(silent.closed).toBe(false);
    for (let t = 0; t < 3 * HEARTBEAT_MS; t += HEARTBEAT_MS) {
      clock.advance(HEARTBEAT_MS);
      talker.send({ t: 'ping', n: ++n });
    }
    expect(silent.closed).toBe(true);
    expect(talker.closed).toBe(false);
    expect(calls).toContain(`disconnected:${w.you}`);
    // A socket that never says hello is closed too.
    const mute = client(hub, clock);
    clock.advance(HEARTBEAT_TIMEOUT_MS + 2 * HEARTBEAT_MS);
    expect(mute.closed).toBe(true);
  });

  it('heartbeat resends unacked reliable messages', () => {
    const { hub, clock, sessions } = setup();
    const c = client(hub, clock, { latencyMs: 5, dropRate: 0.5, seed: 11 });
    // Retry the handshake until it gets through the lossy link.
    for (let i = 0; i < 20 && c.of('welcome').length === 0; i++) {
      c.hello({ t: 'create', name: 'Ann', v });
      clock.advance(20);
    }
    const w = c.of('welcome')[0];
    const s = sessions.get(w.you)!;
    for (let id = 1; id <= 20; id++) s.send({ t: 'garbage', id, lines: 1, hole: 0, from: 'x' });
    for (let i = 0; i < 30; i++) {
      clock.advance(HEARTBEAT_MS);
      c.send({ t: 'ping', n: i });
      c.ch.tick(clock.now());
    }
    expect(c.of('garbage').map((g) => g.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('ping -> pong with the server clock', () => {
    const { hub, clock } = setup();
    const { c } = createRoom(hub, clock);
    clock.advance(500);
    c.send({ t: 'ping', n: 42 });
    clock.advance(20);
    const pong = c.of('pong')[0];
    expect(pong.n).toBe(42);
    expect(pong.serverNow).toBe(clock.now() - 15);
    expect(c.ch.unacked).toBe(0);
  });

  it('stop closes every socket and the heartbeat', () => {
    const { hub, clock } = setup();
    const { c } = createRoom(hub, clock);
    hub.stop();
    clock.advance(10);
    expect(c.closed).toBe(true);
  });
});
