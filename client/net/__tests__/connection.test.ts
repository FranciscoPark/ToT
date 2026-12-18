import { describe, expect, it } from 'vitest';
import { Hub, type RoomService, type Session } from '../../../server/hub.ts';
import { createRoomService } from '../../../server/rooms/index.ts';
import {
  type ClientMsg,
  type Clock,
  createMemoryLink,
  HEARTBEAT_TIMEOUT_MS,
  type LinkFaults,
  type MemoryLink,
  nextRandom,
  PROTOCOL_VERSION,
  RECONNECT_BACKOFF_MS,
  LOBBY_SEAT_HOLD_MS,
  RECONNECT_GRACE_MS,
  type RoomView,
  type ServerMsg,
  toSeed,
  type Transport,
} from '../../../shared/index.ts';
import { type ConnState, Connection, LEAVE_HOLD_MS } from '../connection.ts';
import { PENDING_LEAVE_MS } from '../leaveCourier.ts';

/*
 * The client Connection against a real Hub and the stub rooms, over memory links on fake time. Every connect()
 * makes a fresh link and hands its server end to the hub, like a new WebSocket would.
 */

function fakeClock(): Clock & { advance(ms: number): void; jump(ms: number): void } {
  let now = 1_000_000;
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
    /** Time passes but no timer runs (a phone froze the hidden page). The overdue ones run at the next advance. */
    jump(ms: number) {
      now += ms;
    },
  };
}

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    map: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** Hub + stub rooms, recording every message the room service handles, per player id. */
function server(clock: Clock) {
  let hub!: Hub;
  const inner = createRoomService(() => hub, () => {}, clock);
  const handled = new Map<string, ClientMsg[]>();
  const sessions = new Map<string, Session>();
  const rooms: RoomService = {
    ...inner,
    create: (s, m) => (sessions.set(s.id, s), inner.create(s, m)),
    join: (s, m) => (sessions.set(s.id, s), inner.join(s, m)),
    handle: (s, m) => {
      if (!handled.has(s.id)) handled.set(s.id, []);
      handled.get(s.id)!.push(m);
      inner.handle(s, m);
    },
  };
  hub = new Hub({ rooms, clock });
  return { hub, handled, sessions };
}

/**
 * A socket factory: each call is a new link wired into the hub. `down` makes new sockets fail (closed right
 * away, like a refused connection); `deaf` makes the current socket stop hearing the server without closing.
 */
function network(hub: Hub, clock: Clock, faults: () => LinkFaults = () => ({ latencyMs: 10 })) {
  const links: MemoryLink[] = [];
  const connectAt: number[] = [];
  const net = {
    links,
    connectAt,
    down: false,
    deaf: false,
    get current() {
      return links[links.length - 1];
    },
    connect: (): Transport => {
      connectAt.push(clock.now());
      const l = createMemoryLink(faults(), clock);
      links.push(l);
      if (net.down) {
        clock.setTimeout(() => l.cut(), 1);
        return l.a;
      }
      hub.connect(l.b);
      net.deaf = false;
      // Same transport, but incoming frames can be swallowed.
      return {
        send: (d) => l.a.send(d),
        close: () => l.a.close(),
        get isOpen() {
          return l.a.isOpen;
        },
        onMessage: (cb) => l.a.onMessage((d) => !net.deaf && cb(d)),
        onClose: (cb) => l.a.onClose(cb),
      };
    },
  };
  return net;
}

function setup(faults?: () => LinkFaults) {
  const clock = fakeClock();
  const srv = server(clock);
  const net = network(srv.hub, clock, faults);
  return { clock, ...srv, net };
}

function client(net: ReturnType<typeof network>, clock: Clock, storage = fakeStorage()) {
  let link: MemoryLink | null = null;
  /** This page is gone (closed tab, or reloaded): its sockets never reach the server any more. */
  let dead = false;
  const conn = new Connection({
    connect: () => {
      if (dead) {
        const l = createMemoryLink({}, clock);
        clock.setTimeout(() => l.cut(), 1);
        return l.a;
      }
      const t = net.connect();
      link = net.current;
      return t;
    },
    storage,
    clock,
  });
  const got: ServerMsg[] = [];
  const states: ConnState[] = [];
  conn.onAny((m) => got.push(m));
  conn.onState((s) => states.push({ ...s }));
  const lastRoom = (): RoomView | undefined => {
    for (let i = got.length - 1; i >= 0; i--) {
      const m = got[i];
      if (m.t === 'room' || m.t === 'welcome') return m.room;
    }
    return undefined;
  };
  const welcomes = () => got.filter((m) => m.t === 'welcome');
  return {
    conn,
    got,
    states,
    storage,
    lastRoom,
    welcomes,
    kill() {
      dead = true;
      link?.cut();
    },
    /** This client's current link. */
    get link() {
      return link;
    },
  };
}

describe('Connection', () => {
  it('create -> connected; welcome, room and pong reach on()/onAny(); token saved', () => {
    const { clock, net } = setup();
    const c = client(net, clock);
    const welcomes: string[] = [];
    c.conn.on('welcome', (m) => welcomes.push(m.you));
    expect(c.conn.state.status).toBe('idle');
    c.conn.create('Ann');
    expect(c.conn.state.status).toBe('connecting');
    clock.advance(100);
    expect(c.conn.state).toMatchObject({ status: 'connected', deadline: null });
    expect(welcomes).toHaveLength(1);
    expect(c.got[0].t).toBe('welcome');
    // The ping sent on welcome came back: 2 x 10 ms latency.
    expect(c.got.some((m) => m.t === 'pong')).toBe(true);
    expect(c.conn.state.rttMs).toBe(20);
    expect(c.conn.clockSync.synced).toBe(true);
    expect(c.conn.serverNow()).toBe(clock.now());
    const saved = JSON.parse(c.storage.map.get('tot.session')!);
    expect(saved).toMatchObject({ name: 'Ann', code: c.lastRoom()!.code });
    expect(c.conn.savedSession).toEqual({ code: saved.code, name: 'Ann' });
    expect(c.states.map((s) => s.status)).toEqual(['connecting', 'connected', 'connected']);
  });

  it('join by code from a second client: both see two players', () => {
    const { clock, net } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const b = client(net, clock);
    b.conn.join(a.lastRoom()!.code, 'Bob');
    clock.advance(100);
    expect(b.conn.state.status).toBe('connected');
    for (const c of [a, b]) expect(c.lastRoom()!.players.map((p) => p.name)).toEqual(['Ann', 'Bob']);
  });

  it('a cut -> reconnecting with a deadline, backoff, then resume of the same id', () => {
    const { clock, net, hub } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const id = (a.welcomes()[0] as { you: string }).you;

    net.down = true;
    net.current.cut();
    clock.advance(0);
    const cutAt = clock.now();
    expect(a.conn.state.status).toBe('reconnecting');
    expect(a.conn.state.deadline).toBe(cutAt + RECONNECT_GRACE_MS);

    // Refused connections retry with the backoff steps; the last one repeats.
    clock.advance(6000);
    // Each refused socket closes 1 ms after it is made, then the next wait starts.
    const tries = net.connectAt.slice(1);
    const gaps = tries.map((t, i) => t - (i === 0 ? cutAt : tries[i - 1] + 1));
    expect(gaps.slice(0, 5)).toEqual([...RECONNECT_BACKOFF_MS, 2000]);
    expect(a.conn.state.status).toBe('reconnecting');
    expect(a.conn.state.deadline).toBe(cutAt + RECONNECT_GRACE_MS);

    net.down = false;
    clock.advance(2100);
    expect(a.conn.state).toMatchObject({ status: 'connected', deadline: null });
    const w = a.welcomes();
    expect(w).toHaveLength(2);
    expect(w[1]).toMatchObject({ you: id, resumed: true });
    expect(a.got.filter((m) => m.t === 'resume')).toHaveLength(1);
    expect(hub.sessionCount).toBe(1);

    // The backoff starts again from the first step after a good connection.
    const n = net.connectAt.length;
    net.current.cut();
    clock.advance(RECONNECT_BACKOFF_MS[0] + 50);
    expect(net.connectAt.length).toBe(n + 1);
    expect(net.connectAt[n] - net.connectAt[n - 1]).toBeGreaterThan(0);
    expect(a.conn.state.status).toBe('connected');
  });

  it('down past the grace: keeps retrying with backoff and resumes the same seat; a first connect that fails -> lost', () => {
    const { clock, net } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const b = client(net, clock);
    b.conn.join(a.lastRoom()!.code, 'Bob');
    clock.advance(100);
    const id = a.welcomes()[0].you;
    net.down = true;
    a.link!.cut();
    clock.advance(RECONNECT_GRACE_MS + 30_000);
    // Past the grace the server holds the seat (decision #25): still trying, never lost.
    expect(a.conn.state.status).toBe('reconnecting');
    expect(a.conn.state.deadline).not.toBeNull();
    const n = net.connectAt.length;
    clock.advance(10_000);
    expect(net.connectAt.length).toBeGreaterThan(n);
    net.down = false;
    clock.advance(3000);
    expect(a.conn.state).toMatchObject({ status: 'connected', deadline: null });
    expect(a.welcomes().at(-1)).toMatchObject({ you: id, resumed: true });

    const c = client(net, clock);
    net.down = true;
    c.conn.create('Cy');
    clock.advance(10);
    expect(c.conn.state.status).toBe('lost');
  });

  it('lost only when the server says the seat is gone; then no more retries and the room is offered for a rejoin', () => {
    const { clock, net, hub } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const b = client(net, clock);
    const code = a.lastRoom()!.code;
    b.conn.join(code, 'Bob');
    clock.advance(100);
    net.down = true;
    a.link!.cut();
    clock.advance(RECONNECT_GRACE_MS + 5000);
    expect(a.conn.state.status).toBe('reconnecting');
    // The lobby releases the held seat after LOBBY_SEAT_HOLD_MS; the next attempt hears badToken.
    clock.advance(LOBBY_SEAT_HOLD_MS);
    net.down = false;
    clock.advance(3000);
    expect(a.conn.state.status).toBe('lost');
    expect(a.conn.lostRoom).toEqual({ code, name: 'Ann' });
    expect(a.conn.savedSession).toBeNull();
    expect(a.storage.map.has('tot.session')).toBe(false);
    const n = net.connectAt.length;
    clock.advance(60_000);
    expect(net.connectAt.length).toBe(n); // no attempts, no timers left
    // Joining again is a new player in the same room (the name is free again).
    a.conn.join(code, 'Ann');
    clock.advance(200);
    expect(a.conn.state.status).toBe('connected');
    expect(a.conn.lostRoom).toBeNull();
    expect(a.lastRoom()!.players.map((p) => p.name).sort()).toEqual(['Ann', 'Bob']);
    expect(hub.sessionCount).toBeGreaterThanOrEqual(2);
  });

  it('a server that no longer knows the room or token: lost at once, no retries; only a stale token offers a rejoin', () => {
    const { clock, net } = setup();
    const storage = fakeStorage();
    storage.setItem('tot.session', JSON.stringify({ code: 'ABCD', token: 'stale', name: 'Ann' }));
    const a = client(net, clock, storage);
    a.conn.resume();
    clock.advance(100);
    expect(a.conn.state.status).toBe('lost');
    expect(a.conn.lostRoom).toEqual({ code: 'ABCD', name: 'Ann' });
    const n = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(n);
    // roomNotFound on a join: nothing to rejoin
    const b = client(net, clock);
    b.conn.join('ZZZZ', 'Bob');
    clock.advance(100);
    expect(b.conn.lostRoom).toBeNull();
  });

  it('reliable messages sent while down (or lost in flight, or unacked) reach the server exactly once', () => {
    const { clock, net, handled } = setup(() => ({ latencyMs: 30 }));
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(200);
    const id = (a.welcomes()[0] as { you: string }).you;
    const readies = () => (handled.get(id) ?? []).filter((m) => m.t === 'ready').map((m) => (m as { ready: boolean }).ready);

    // Lost in flight.
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(10);
    net.current.cut();
    clock.advance(0);
    // Sent while down; a latest-wins board is just dropped.
    a.conn.send({ t: 'ready', ready: false });
    a.conn.send({ t: 'board', cells: '', pending: 0, pieces: 0, hold: null });
    expect(a.conn.state.status).toBe('reconnecting');
    clock.advance(1000);
    expect(a.conn.state.status).toBe('connected');
    expect(readies()).toEqual([true, false]);

    // Delivered, but the ack dies with the link: the replay is deduped by the server.
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(35);
    expect(readies()).toEqual([true, false, true]);
    net.current.cut();
    clock.advance(2000);
    expect(a.conn.state.status).toBe('connected');
    expect(readies()).toEqual([true, false, true]);
    expect(a.lastRoom()!.players[0].ready).toBe(true);
    expect(handled.get(id)!.filter((m) => m.t === 'board')).toEqual([]);
  });

  it('a silent server is detected by the heartbeat and the client reconnects', () => {
    const { clock, net } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const links = net.links.length;
    net.deaf = true;
    clock.advance(HEARTBEAT_TIMEOUT_MS + 1000);
    expect(a.conn.state.status).toBe('reconnecting');
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(net.links.length).toBeGreaterThan(links);
    clock.advance(1000);
    expect(a.conn.state.status).toBe('connected');
    expect(a.welcomes().at(-1)).toMatchObject({ resumed: true });
  });

  /*
   * wake(): the page is visible again. A phone froze the page (no timers ran), so the heartbeat never noticed that
   * the link died. wake() must find that out at once, reconnect by the normal resume path and keep exactly-once.
   */
  it('wake() after a frozen page: a dead link that looks open is dropped at once and resumed, each reliable message once', () => {
    const { clock, net, handled } = setup(() => ({ latencyMs: 30 }));
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(200);
    const id = (a.welcomes()[0] as { you: string }).you;
    const readies = () => (handled.get(id) ?? []).filter((m) => m.t === 'ready').map((m) => (m as { ready: boolean }).ready);
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(100);

    // The screen locks: the client stops hearing the server, and its timers stop.
    net.deaf = true;
    a.conn.send({ t: 'ready', ready: false }); // reaches the server, but its ack is never heard
    clock.jump(HEARTBEAT_TIMEOUT_MS + 2000);
    expect(a.conn.state.status).toBe('connected'); // nothing has run yet: the dead link still looks open
    const links = net.links.length;
    a.conn.wake();
    expect(a.conn.state.status).toBe('reconnecting');
    a.conn.wake(); // pageshow right after visibilitychange: one new socket, not two
    clock.advance(1000);
    expect(net.links.length).toBe(links + 1);
    expect(a.conn.state.status).toBe('connected');
    expect(a.welcomes().at(-1)).toMatchObject({ you: id, resumed: true });
    expect(readies()).toEqual([true, false]);
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(200);
    expect(readies()).toEqual([true, false, true]);
  });

  it('wake() on a live link, or with no room, does nothing; while a retry waits for its timer it retries at once', () => {
    const { clock, net } = setup();
    const idle = client(net, clock);
    idle.conn.wake();
    expect(net.links.length).toBe(0);
    expect(idle.conn.state.status).toBe('idle');

    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const links = net.links.length;
    clock.advance(HEARTBEAT_TIMEOUT_MS * 3); // heartbeats keep the link heard
    a.conn.wake();
    clock.advance(100);
    expect(net.links.length).toBe(links);
    expect(a.conn.state.status).toBe('connected');

    // Cut while the network is down: the retries back off. Network back, page shown: no waiting for the timer.
    net.down = true;
    net.current.cut();
    clock.advance(RECONNECT_BACKOFF_MS[0] + RECONNECT_BACKOFF_MS[1] + 10);
    expect(a.conn.state.status).toBe('reconnecting');
    net.down = false;
    const tries = net.connectAt.length;
    const at = clock.now();
    a.conn.wake();
    expect(net.connectAt.length).toBe(tries + 1);
    expect(net.connectAt.at(-1)).toBe(at);
    clock.advance(100);
    expect(a.conn.state.status).toBe('connected');
    expect(a.welcomes().at(-1)).toMatchObject({ resumed: true });
  });

  it('resume() after a reload uses the saved token; another tab with it takes the seat over', () => {
    const { clock, net, hub } = setup();
    const storage = fakeStorage();
    const a = client(net, clock, storage);
    a.conn.create('Ann');
    clock.advance(100);
    const id = (a.welcomes()[0] as { you: string }).you;

    const b = client(net, clock, storage);
    expect(b.conn.savedSession).toMatchObject({ name: 'Ann' });
    expect(b.conn.resume()).toBe(true);
    clock.advance(200);
    expect(b.conn.state.status).toBe('connected');
    expect(b.welcomes()[0]).toMatchObject({ you: id, resumed: true });
    expect(a.got.some((m) => m.t === 'error' && m.code === 'replaced')).toBe(true);
    expect(a.conn.state.status).toBe('idle');
    clock.advance(5000);
    expect(a.welcomes()).toHaveLength(1);
    expect(b.conn.state.status).toBe('connected');
    expect(hub.sessionCount).toBe(1);
  });

  /*
   * "Duplicate tab" copies sessionStorage: two tabs hold one token. Each tab's home screen resumes a saved session by
   * itself when it lands there. The tab that was replaced must not have one any more, or the two tabs take the seat
   * from each other forever (54 sockets in 6 s in a real browser).
   */
  it('replaced: that tab forgets its session, nothing resumes it by itself; takeBack() moves the seat once', () => {
    const { clock, net, hub } = setup();
    const storage = fakeStorage();
    const a = client(net, clock, storage);
    a.conn.create('Ann');
    clock.advance(100);
    const id = (a.welcomes()[0] as { you: string }).you;
    // What HomeScreen does when a tab lands on home: resume a saved session.
    const home = (tab: ReturnType<typeof client>) =>
      tab.conn.onState((s) => s.status === 'idle' && clock.setTimeout(() => tab.conn.savedSession && tab.conn.resume(), 0));
    home(a);
    const b = client(net, clock, storage);
    home(b);
    expect(b.conn.resume()).toBe(true);
    clock.advance(500);
    expect(b.conn.state.status).toBe('connected');
    expect(a.conn.state.status).toBe('idle');
    expect(a.conn.savedSession).toBeNull();
    expect(a.conn.replacedRoom).toEqual({ code: b.lastRoom()!.code, name: 'Ann' });
    expect(a.conn.resume()).toBe(false);
    const joins = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(joins);
    expect(a.welcomes()).toHaveLength(1);
    expect(b.conn.state.status).toBe('connected');

    // The player asks for the seat back in the first tab: it moves once, and now the other tab stops the same way.
    expect(a.conn.takeBack()).toBe(true);
    expect(a.conn.replacedRoom).toBeNull();
    clock.advance(500);
    expect(a.conn.state.status).toBe('connected');
    expect(a.welcomes().at(-1)).toMatchObject({ you: id, resumed: true });
    expect(b.conn.state.status).toBe('idle');
    expect(b.conn.savedSession).toBeNull();
    expect(b.conn.replacedRoom).toMatchObject({ name: 'Ann' });
    const joins2 = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(joins2);
    expect(a.conn.state.status).toBe('connected');
    expect(hub.sessionCount).toBe(1);
    expect(a.lastRoom()!.players).toHaveLength(1);
    // Reliable messages still flow after the move.
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(200);
    expect(a.lastRoom()!.players[0].ready).toBe(true);
    // Going on without the room drops the token held for takeBack.
    b.conn.dismissReplaced();
    expect(b.conn.takeBack()).toBe(false);
  });

  /*
   * Decision #33: a tab that dropped (link down, or closed) and a new tab that joins with the same name. The new tab
   * takes the seat on a new token and a new stream; the old tab, when its link returns, gets badToken and stops
   * (lost, offered a rejoin), and nothing resumes it by itself, so the two tabs never pass the seat back and forth.
   */
  it('takeover by name: a new tab gets the seat on a fresh stream; the old token stops with badToken, no loop', () => {
    const { clock, net, hub } = setup();
    const host = client(net, clock);
    host.conn.create('Host');
    clock.advance(100);
    const code = host.lastRoom()!.code;
    const oldStorage = fakeStorage();
    const a = client(net, clock, oldStorage);
    a.conn.join(code, 'Ann');
    clock.advance(100);
    const id = (a.welcomes()[0] as { you: string }).you;
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(100);
    const oldToken = JSON.parse(oldStorage.map.get('tot.session')!).token;
    // A's network goes away; its socket closes, so the server counts it disconnected.
    net.down = true;
    a.link!.cut();
    clock.advance(1000);
    expect(a.conn.state.status).toBe('reconnecting');
    // Same tab or a new one: a join by name with no token.
    net.down = false;
    const b = client(net, clock);
    b.conn.join(code, 'ann');
    clock.advance(100);
    expect(b.welcomes()[0]).toMatchObject({ you: id, resumed: true, retaken: true });
    expect(b.conn.state.status).toBe('connected');
    const saved = JSON.parse(b.storage.map.get('tot.session')!);
    // The seat keeps its spelling: the saved session says 'Ann', not the 'ann' that was typed.
    expect(saved.name).toBe('Ann');
    const newToken = saved.token;
    expect(newToken).not.toBe(oldToken);
    expect(b.lastRoom()!.players.find((p) => p.id === id)).toMatchObject({ connected: true, ready: true });
    // The new stream works both ways.
    b.conn.send({ t: 'ready', ready: false });
    clock.advance(200);
    expect(host.lastRoom()!.players.find((p) => p.id === id)!.ready).toBe(false);
    // A's retry with the old token: badToken, lost, the room offered for a rejoin; nothing retries after that.
    clock.advance(10_000);
    expect(a.got.some((m) => m.t === 'error' && m.code === 'badToken')).toBe(true);
    expect(a.conn.state.status).toBe('lost');
    expect(a.conn.savedSession).toBeNull();
    expect(a.conn.lostRoom).toEqual({ code, name: 'Ann' });
    const joins = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(joins);
    expect(b.conn.state.status).toBe('connected');
    expect(b.welcomes()).toHaveLength(1);
    expect(hub.sessionCount).toBe(2);
    // Rejoining from the old tab while the new one is connected: the name is simply taken.
    a.conn.join(code, 'Ann');
    clock.advance(100);
    expect(a.got.at(-1)).toEqual({ t: 'error', code: 'nameTaken' });
    expect(b.conn.state.status).toBe('connected');
  });

  it('replaced: the socket is dropped at once; what the play lane sends while out is never delivered after takeBack()', () => {
    const { clock, net, handled } = setup();
    const storage = fakeStorage();
    const a = client(net, clock, storage);
    a.conn.create('Ann');
    clock.advance(100);
    const id = (a.welcomes()[0] as { you: string }).you;
    const b = client(net, clock, storage);
    b.conn.resume();
    clock.advance(100);
    expect(a.got.some((m) => m.t === 'error' && m.code === 'replaced')).toBe(true);
    // Idle and closed as soon as `replaced` arrives, not when the server closes the socket later.
    expect(a.conn.state).toMatchObject({ status: 'idle', deadline: null });
    expect(a.link!.a.isOpen).toBe(false);

    // The play lane has not noticed yet: a lock, a ready toggle.
    a.conn.send({ t: 'ready', ready: true });
    a.conn.send({ t: 'dead', at: clock.now() });
    clock.advance(5000);
    const before = (handled.get(id) ?? []).length;
    expect(a.conn.takeBack()).toBe(true);
    clock.advance(500);
    expect(a.conn.state.status).toBe('connected');
    expect(a.welcomes().at(-1)).toMatchObject({ you: id, resumed: true });
    clock.advance(5000);
    expect((handled.get(id) ?? []).slice(before).filter((m) => m.t !== 'ping' && m.t !== 'board')).toEqual([]);
    expect(a.lastRoom()!.players[0].ready).toBe(false);
    // New messages after the take-back do arrive, once.
    a.conn.send({ t: 'ready', ready: true });
    clock.advance(200);
    expect((handled.get(id) ?? []).filter((m) => m.t === 'ready')).toEqual([{ t: 'ready', ready: true }]);
  });

  it('an unknown token -> lost and the saved session is cleared', () => {
    const { clock, net } = setup();
    const storage = fakeStorage();
    storage.setItem('tot.session', JSON.stringify({ code: 'ABCD', token: 'stale', name: 'Ann' }));
    const a = client(net, clock, storage);
    expect(a.conn.resume()).toBe(true);
    clock.advance(100);
    expect(a.conn.state.status).toBe('lost');
    expect(storage.map.has('tot.session')).toBe(false);
    clock.advance(10_000);
    expect(a.conn.state.status).toBe('lost');
  });

  /*
   * The host restarted the server with a newer build while this page stayed open: every hello from it carries the old
   * protocol version. No retry can work, so the client must stop for good and ask for a reload, not reconnect forever.
   */
  describe('badVersion (the server was updated since the page loaded)', () => {
    function oldPage(net: ReturnType<typeof network>, clock: Clock, storage = fakeStorage()) {
      const conn = new Connection({
        connect: () => {
          const t = net.connect();
          return {
            ...t,
            get isOpen() {
              return t.isOpen;
            },
            send: (d: string) => {
              const f = JSON.parse(d) as { m?: { v?: number } };
              if (f.m && typeof f.m.v === 'number') f.m.v = PROTOCOL_VERSION - 1;
              t.send(JSON.stringify(f));
            },
          };
        },
        storage,
        clock,
      });
      const got: ServerMsg[] = [];
      conn.onAny((m) => got.push(m));
      return { conn, got, storage };
    }

    it('a resume after the update -> lost and outdated at once; no more sockets', () => {
      const { clock, net, hub } = setup();
      const storage = fakeStorage();
      // Seated before the update (the token is from the old server; the version is checked first).
      const a = client(net, clock, storage);
      a.conn.create('Ann');
      clock.advance(100);
      const b = oldPage(net, clock, storage);
      expect(b.conn.resume()).toBe(true);
      clock.advance(100);
      expect(b.got).toMatchObject([{ t: 'error', code: 'badVersion' }]);
      expect(b.conn.state).toMatchObject({ status: 'lost', deadline: null });
      expect(b.conn.outdated).toBe(true);
      expect(b.conn.lostRoom).toBeNull();
      expect(b.conn.savedSession).toBeNull();
      const sockets = net.connectAt.length;
      clock.advance(60_000);
      expect(net.connectAt.length).toBe(sockets);
      expect(b.conn.state.status).toBe('lost');
      expect(net.current.a.isOpen).toBe(false);
      expect(hub.sessionCount).toBe(1);
    });

    it('a first create or join -> lost and outdated; a later create clears it', () => {
      const { clock, net } = setup();
      const b = oldPage(net, clock);
      b.conn.create('Bob');
      clock.advance(100);
      expect(b.conn.state.status).toBe('lost');
      expect(b.conn.outdated).toBe(true);
      const sockets = net.connectAt.length;
      clock.advance(60_000);
      expect(net.connectAt.length).toBe(sockets);
      b.conn.join('ABCD', 'Bob');
      expect(b.conn.outdated).toBe(false);
      clock.advance(100);
      expect(b.conn.outdated).toBe(true);
    });
  });

  it('leave -> idle, the server forgets the session', () => {
    const { clock, net, hub } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    expect(hub.sessionCount).toBe(1);
    a.conn.leave();
    clock.advance(200);
    expect(a.conn.state.status).toBe('idle');
    expect(hub.sessionCount).toBe(0);
    expect(a.conn.savedSession).toBeNull();
  });

  /*
   * Six clients in one room over slow, jittery links, with random cuts. Each toggles ready at random; in the end
   * the server saw every toggle exactly once in order, everyone is connected, and every client's room agrees.
   */
  for (const seed of [1, 7, 31]) {
    it(`6-client soak with random cuts stays consistent (seed ${seed})`, () => {
      let linkSeed = seed * 1000;
      const { clock, net, handled, hub } = setup(() => ({ latencyMs: 20, jitterMs: 40, seed: ++linkSeed }));
      let rng = toSeed(seed);
      const rand = () => {
        const r = nextRandom(rng);
        rng = r.state;
        return r.value;
      };
      const names = ['Ann', 'Bob', 'Cy', 'Dee', 'Eve', 'Fay'];
      const cs = names.map(() => client(net, clock));
      cs[0].conn.create(names[0]);
      clock.advance(200);
      const code = cs[0].lastRoom()!.code;
      for (let i = 1; i < 6; i++) {
        cs[i].conn.join(code, names[i]);
        clock.advance(200);
      }
      const ids = cs.map((c) => (c.welcomes()[0] as { you: string }).you);
      const sent: boolean[][] = names.map(() => []);
      const ready = names.map(() => false);
      let cuts = 0;
      for (let step = 0; step < 3000; step++) {
        const r = rand();
        const i = Math.floor(rand() * 6);
        if (r < 0.05) {
          ready[i] = !ready[i];
          sent[i].push(ready[i]);
          cs[i].conn.send({ t: 'ready', ready: ready[i] });
        } else if (r < 0.053 && cs[i].link?.a.isOpen) {
          cs[i].link!.cut();
          cuts++;
        }
        clock.advance(10);
      }
      clock.advance(10_000);
      expect(cuts).toBeGreaterThan(3);
      for (let i = 0; i < 6; i++) {
        expect(cs[i].conn.state.status).toBe('connected');
        const got = (handled.get(ids[i]) ?? []).filter((m) => m.t === 'ready').map((m) => (m as { ready: boolean }).ready);
        expect(got).toEqual(sent[i]);
      }
      const views = cs.map((c) => JSON.stringify(c.lastRoom()));
      for (const v of views) expect(v).toBe(views[0]);
      const room = cs[0].lastRoom()!;
      expect(room.players.map((p) => p.id)).toEqual(ids);
      expect(room.players.map((p) => p.ready)).toEqual(ready);
      expect(room.players.every((p) => p.connected)).toBe(true);
      expect(hub.sessionCount).toBe(6);
    });
  }
});
describe('Connection: leave while offline', () => {
  /** Ann hosts, Bob joins; Bob's network then goes down (his socket cut, new ones refused). */
  function twoInRoomBobOffline() {
    const env = setup();
    const { clock, net } = env;
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const code = a.lastRoom()!.code;
    const b = client(net, clock);
    b.conn.join(code, 'Bob');
    clock.advance(100);
    const bobId = b.welcomes()[0].you;
    net.down = true;
    b.link!.cut();
    clock.advance(50);
    expect(b.conn.state.status).toBe('reconnecting');
    return { ...env, a, b, code, bobId };
  }
  const names = (c: ReturnType<typeof client>) => c.lastRoom()!.players.map((p) => p.name).sort();
  const leavesOf = (handled: Map<string, ClientMsg[]>, id: string) => (handled.get(id) ?? []).filter((m) => m.t === 'leave').length;

  it('delivered when the link returns: the seat and name are free at once, and nothing reaches the app', () => {
    const { clock, net, hub, handled, a, b, code, bobId } = twoInRoomBobOffline();
    const gotBefore = b.got.length;
    const statesBefore = b.states.length;
    b.conn.leave();
    expect(b.conn.state.status).toBe('idle');
    expect(b.conn.savedSession).toBeNull();
    expect(b.conn.pendingLeaves).toEqual([{ code, name: 'Bob' }]);
    expect(b.storage.map.has('tot.leaves')).toBe(true);
    clock.advance(RECONNECT_GRACE_MS + 5000);
    expect(names(a)).toEqual(['Ann', 'Bob']);
    const n = net.connectAt.length;
    clock.advance(5000);
    expect(net.connectAt.length).toBeGreaterThan(n);

    net.down = false;
    clock.advance(2500);
    expect(names(a)).toEqual(['Ann']);
    expect(leavesOf(handled, bobId)).toBe(1);
    expect(hub.sessionCount).toBe(1);
    expect(b.conn.pendingLeaves).toEqual([]);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
    expect(b.got.length).toBe(gotBefore);
    expect(b.states.slice(statesBefore).map((s) => s.status)).toEqual(['idle']);
    const m = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(m);
    const c = client(net, clock);
    c.conn.join(code, 'Bob');
    clock.advance(200);
    expect(c.conn.state.status).toBe('connected');
    expect(names(a)).toEqual(['Ann', 'Bob']);
  });

  it('delivered on the next page load (a new Connection with the same storage)', () => {
    const { clock, net, a, b } = twoInRoomBobOffline();
    b.conn.leave();
    b.kill(); // the tab is reloaded (or closed) before the network is back
    clock.advance(3000);
    net.down = false;
    clock.advance(3000);
    expect(names(a)).toEqual(['Ann', 'Bob']); // the old page is gone, nobody delivered it yet
    const b2 = client(net, clock, b.storage);
    expect(b2.conn.savedSession).toBeNull();
    clock.advance(200);
    expect(names(a)).toEqual(['Ann']);
    expect(b2.storage.map.has('tot.leaves')).toBe(false);
    expect(b2.got).toEqual([]);
    expect(b2.conn.state.status).toBe('idle');
  });

  it('a link that looks open but carries nothing: no ack within a second, then the courier delivers the leave', () => {
    const { clock, net, handled } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const code = a.lastRoom()!.code;
    const b = client(net, clock);
    b.conn.join(code, 'Bob');
    clock.advance(100);
    const bobId = b.welcomes()[0].you;
    (b.link!.a as { send: (d: string) => void }).send = () => {};
    b.conn.leave();
    clock.advance(500);
    expect(names(a)).toEqual(['Ann', 'Bob']);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
    clock.advance(3000);
    expect(names(a)).toEqual(['Ann']);
    expect(leavesOf(handled, bobId)).toBe(1);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
  });

  it('a leave on a live link is acked there: no courier socket', () => {
    const { clock, net, handled } = setup();
    const a = client(net, clock);
    a.conn.create('Ann');
    clock.advance(100);
    const id = a.welcomes()[0].you;
    const n = net.connectAt.length;
    a.conn.leave();
    clock.advance(5000);
    expect(net.connectAt.length).toBe(n);
    expect(leavesOf(handled, id)).toBe(1);
    expect(a.storage.map.has('tot.leaves')).toBe(false);
  });

  it('a new join meanwhile is its own session: the old seat is still given up, the new one stays', () => {
    const { clock, net, hub, a, b, code } = twoInRoomBobOffline();
    b.conn.leave();
    clock.advance(1000);
    net.down = false;
    b.conn.join(code, 'Bobby');
    clock.advance(3000);
    expect(b.conn.state.status).toBe('connected');
    expect(names(a)).toEqual(['Ann', 'Bobby']);
    expect(b.welcomes()).toHaveLength(2); // the first join, then Bobby: none from the courier
    expect(b.welcomes()[1]).toMatchObject({ resumed: false });
    expect(hub.sessionCount).toBe(2);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
    clock.advance(10_000);
    expect(b.conn.state.status).toBe('connected');
  });

  /*
   * Owner decision (2026-12-18, 나가기를 누르면 자리는 바로 비우기): a rejoin of the same room while the offline leave is
   * still on its way waits for the leave, then comes in as a new player. Joining at once raced the courier, whose
   * token resume marks the seat connected for a moment, so the name join heard a plain nameTaken.
   */
  it('rejoin the same room by the same name before the leave landed: it waits, then one fresh seat, no nameTaken', () => {
    const { clock, net, hub, handled, a, b, code, bobId } = twoInRoomBobOffline();
    b.conn.leave();
    clock.advance(RECONNECT_GRACE_MS + 3000); // the seat is held, the courier is between retries
    expect(names(a)).toEqual(['Ann', 'Bob']);
    net.down = false;
    const before = net.connectAt.length;
    b.conn.join(code, 'Bob');
    // Only the courier's socket so far: the join waits for the leave.
    expect(net.connectAt.length).toBe(before + 1);
    expect(b.conn.state.status).toBe('connecting');
    clock.advance(1000);
    expect(b.conn.state.status).toBe('connected');
    expect(leavesOf(handled, bobId)).toBe(1);
    const w = b.welcomes().at(-1)!;
    expect(w.resumed).toBe(false);
    expect(w.you).not.toBe(bobId);
    expect(b.got.filter((m) => m.t === 'error')).toEqual([]);
    expect(names(a)).toEqual(['Ann', 'Bob']);
    expect(a.lastRoom()!.players.find((p) => p.name === 'Bob')).toMatchObject({ id: w.you, connected: true });
    expect(hub.sessionCount).toBe(2);
    expect(b.conn.pendingLeaves).toEqual([]);
  });

  it(`the wait is bounded: a courier that cannot get through is dropped after ${LEAVE_HOLD_MS} ms and the join takes the held seat over`, () => {
    const { clock, net, hub, handled, a, b, code, bobId } = twoInRoomBobOffline();
    b.conn.leave();
    clock.advance(RECONNECT_GRACE_MS + 3000);
    net.down = false;
    // The next socket (the courier's) hangs: it opens but the server never hears it.
    const real = net.connect;
    let hang = 1;
    net.connect = () => (hang-- > 0 ? createMemoryLink({ latencyMs: 5 }, clock).a : real());
    b.conn.join(code, 'Bob');
    clock.advance(LEAVE_HOLD_MS - 100);
    expect(b.conn.state.status).toBe('connecting');
    expect(b.welcomes()).toHaveLength(1);
    clock.advance(1000);
    // Dropped: the join went ahead and took the held seat by name (decision #33), no leave reached the server.
    expect(b.conn.state.status).toBe('connected');
    expect(b.welcomes().at(-1)).toMatchObject({ you: bobId, retaken: true });
    expect(leavesOf(handled, bobId)).toBe(0);
    expect(b.conn.pendingLeaves).toEqual([]);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
    expect(names(a)).toEqual(['Ann', 'Bob']);
    expect(hub.sessionCount).toBe(2);
    clock.advance(30_000);
    expect(b.conn.state.status).toBe('connected');
  });

  /*
   * A duplicated tab (#40) holds the same seat while the player presses leave in this one: the courier's token resume
   * pushes that tab out (replaced), then the leave frees the seat. The pushed-out tab ends at home, and asking for the
   * seat back there hears badToken: lost, no retries, no loop.
   */
  it('the courier pushes out a duplicate tab on the same seat; that tab ends cleanly (replaced, then lost on take-back)', () => {
    const { clock, net, hub, a, b, code, bobId } = twoInRoomBobOffline();
    // The duplicate: a copy of this tab's sessionStorage, on the network, resuming the same seat.
    const dupStorage = fakeStorage();
    dupStorage.setItem('tot.session', b.storage.map.get('tot.session')!);
    b.conn.leave();
    net.down = false;
    const dup = client(net, clock, dupStorage);
    dup.conn.resume();
    clock.advance(5000);
    // The courier delivered: the duplicate was replaced, the seat is gone.
    expect(dup.got.some((m) => m.t === 'error' && m.code === 'replaced')).toBe(true);
    expect(dup.conn.state.status).toBe('idle');
    expect(names(a)).toEqual(['Ann']);
    expect(b.conn.pendingLeaves).toEqual([]);
    const sockets = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(sockets);
    // 여기서 계속하기 on the duplicate: the seat is gone (badToken), so it stops at lost; nothing retries.
    expect(dup.conn.takeBack()).toBe(true);
    clock.advance(1000);
    expect(dup.got.at(-1)).toMatchObject({ t: 'error', code: 'badToken' });
    expect(dup.conn.state.status).toBe('lost');
    const after = net.connectAt.length;
    clock.advance(30_000);
    expect(net.connectAt.length).toBe(after);
    expect(hub.sessionCount).toBe(1);
    expect(a.lastRoom()!.players.map((p) => p.id)).not.toContain(bobId);
    expect(code).toBeTruthy();
  });

  it('a pending leave for another room never delays a join', () => {
    const { clock, net, a, b, code } = twoInRoomBobOffline();
    b.conn.leave();
    clock.advance(1000);
    net.down = false;
    const before = net.connectAt.length;
    b.conn.join('ZZZZ', 'Bob');
    // The courier and the join's own socket go out together.
    expect(net.connectAt.length).toBe(before + 2);
    clock.advance(1000);
    expect(b.got.at(-1)).toMatchObject({ t: 'error', code: 'roomNotFound' });
    expect(names(a)).toEqual(['Ann']);
    expect(code).not.toBe('ZZZZ');
  });

  for (const code of ['badToken', 'roomNotFound', 'badVersion', 'replaced'] as const) {
    it(`given up cleanly on ${code}: storage cleared, no more sockets, nothing reaches the app`, () => {
      const clock = fakeClock();
      const storage = fakeStorage();
      storage.setItem('tot.leaves', JSON.stringify([{ code: 'ABCD', token: 'tok', name: 'Bob', at: clock.now() }]));
      let sockets = 0;
      const heard: unknown[] = [];
      const conn = new Connection({
        clock,
        storage,
        connect: () => {
          sockets++;
          const l = createMemoryLink({ latencyMs: 5 }, clock);
          l.b.onMessage((d) => {
            heard.push(JSON.parse(d).m);
            l.b.send(JSON.stringify({ m: { t: 'error', code } }));
          });
          return l.a;
        },
      });
      const got: ServerMsg[] = [];
      conn.onAny((m) => got.push(m));
      clock.advance(100);
      expect(heard).toEqual([expect.objectContaining({ t: 'join', code: 'ABCD', name: 'Bob', token: 'tok', fresh: true, ack: 0 })]);
      expect(storage.map.has('tot.leaves')).toBe(false);
      expect(conn.pendingLeaves).toEqual([]);
      clock.advance(60_000);
      expect(sockets).toBe(1);
      expect(got).toEqual([]);
      expect(conn.state.status).toBe('idle');
    });
  }

  it(`expires ${PENDING_LEAVE_MS / 60_000} minutes after the press: storage cleared, no more sockets`, () => {
    const { clock, net, b } = twoInRoomBobOffline();
    b.conn.leave();
    clock.advance(PENDING_LEAVE_MS - 5000);
    expect(b.storage.map.has('tot.leaves')).toBe(true);
    clock.advance(10_000);
    expect(b.storage.map.has('tot.leaves')).toBe(false);
    const n = net.connectAt.length;
    clock.advance(60_000);
    expect(net.connectAt.length).toBe(n);
    const storage = fakeStorage();
    storage.setItem('tot.leaves', JSON.stringify([{ code: 'ABCD', token: 'tok', name: 'Bob', at: clock.now() - PENDING_LEAVE_MS }]));
    const m = net.connectAt.length;
    client(net, clock, storage);
    clock.advance(100);
    expect(net.connectAt.length).toBe(m);
    expect(storage.map.has('tot.leaves')).toBe(false);
  });
});
