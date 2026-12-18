import { describe, expect, it } from 'vitest';
import type { Transport } from '../../shared/index.ts';
import { Bot, seeded, server } from './rooms-harness.ts';

/*
 * The reconnect grace on a quick drop, resume, drop again (fake time). A player is counted out of the round only
 * `graceMs` after the drop that the server saw last, never earlier: a timer from the first drop must not survive the
 * resume, and a late close of an old socket must not start a new grace for a player who is back on a new one.
 */

const GRACE = 8000;

/** Deliver this transport's close to the server `ms` late (a slow TCP teardown or a proxy that lingers). */
function lateClose(t: Transport, ms: number, clock: { setTimeout(fn: () => void, ms: number): unknown }): Transport {
  return {
    send: (d) => t.send(d),
    close: () => t.close(),
    get isOpen() {
      return t.isOpen;
    },
    onMessage: (cb) => t.onMessage(cb),
    onClose: (cb) => t.onClose(() => clock.setTimeout(cb, ms)),
  };
}

/** `realPhases`: the shipped countdown and round-result lengths (only the grace is shortened). */
function setup(closeDelayMs: number, realPhases = false) {
  const srv = server({ seed: 3, timings: realPhases ? { graceMs: GRACE } : { graceMs: GRACE, countdownMs: 400, roundResultMs: 400, settleMs: 100 } });
  if (closeDelayMs > 0) {
    const connect = srv.hub.connect.bind(srv.hub);
    srv.hub.connect = (t: Transport) => connect(lateClose(t, closeDelayMs, srv.clock));
  }
  const rnd = seeded(5);
  const opts = { random: rnd, faults: { latencyMs: 40 }, attackBudget: 0, dieAfterMs: [1e9, 1e9] as [number, number], rematch: false };
  const host = new Bot(srv.hub, srv.clock, 'H', opts);
  host.conn.create('H');
  srv.clock.advance(500);
  const x = new Bot(srv.hub, srv.clock, 'X', opts);
  const y = new Bot(srv.hub, srv.clock, 'Y', opts);
  x.conn.join(host.room!.code, 'X');
  y.conn.join(host.room!.code, 'Y');
  srv.clock.advance(1000);
  host.send({ t: 'start' });
  srv.clock.advance(realPhases ? 4000 : 1500);
  expect(host.room?.phase).toBe('playing');
  return { srv, host, x, y };
}

/** Advance in small steps until `cond` or `ms` pass; returns the time it became true (or null). */
function until(srv: ReturnType<typeof server>, cond: () => boolean, ms: number): number | null {
  const end = srv.clock.now() + ms;
  while (srv.clock.now() < end) {
    if (cond()) return srv.clock.now();
    srv.clock.advance(10);
  }
  return cond() ? srv.clock.now() : null;
}

describe('rooms: grace on a quick drop, resume, drop again', () => {
  for (const closeDelayMs of [0, 300, 1500]) {
    for (const gapMs of [0, 200, 1000, 3000, 6000]) {
      it(`out only ${GRACE} ms after the second drop (old socket's close ${closeDelayMs} ms late, second drop ${gapMs} ms after the resume)`, () => {
        const { srv, x, y } = setup(closeDelayMs);
        const xId = x.id!;
        x.goOffline();
        srv.clock.advance(1000);
        x.goOnline();
        expect(until(srv, () => x.conn.state.status === 'connected' && !!x.of('welcome').at(-1)?.resumed, 10_000)).not.toBeNull();
        srv.clock.advance(gapMs);
        expect(y.of('dead').some((d) => d.player === xId)).toBe(false);
        x.goOffline();
        const secondDrop = srv.clock.now();
        const outAt = until(srv, () => y.of('dead').some((d) => d.player === xId), GRACE + closeDelayMs + 5000);
        expect(outAt).not.toBeNull();
        // The server can only start the grace when it sees the close, so "out" is at least GRACE after the drop.
        expect(outAt! - secondDrop).toBeGreaterThanOrEqual(GRACE);
        expect(outAt! - secondDrop).toBeLessThanOrEqual(GRACE + closeDelayMs + 500);
      });
    }
  }
});

describe('rooms: the host role never stays with a host who lapsed', () => {
  it('moves to the first player back when nobody was connected at the moment the host lapsed', () => {
    // Shipped phase lengths: with short ones the host's seat is released after two absent rounds within seconds,
    // which moves the role anyway and hides the bug (in a real match that takes about 16 s, in the lobby 2 minutes).
    const { srv, host, x, y } = setup(0, true);
    host.goOffline();
    x.goOffline();
    srv.clock.advance(GRACE - 500);
    // y's link blips exactly across the host's lapse (same home Wi-Fi): nobody is connected when it happens.
    y.goOffline();
    srv.clock.advance(1500);
    // The host lapsed with nobody to hand the role to (server side: no host move logged).
    expect(srv.logs.some((l) => l.includes(`${host.id} lapsed`))).toBe(true);
    expect(srv.logs.some((l) => l.includes(' host '))).toBe(false);
    y.goOnline();
    expect(until(srv, () => y.conn.state.status === 'connected' && !!y.of('welcome').at(-1)?.resumed, 10_000)).not.toBeNull();
    srv.clock.advance(500);
    // Not the seat release after two absent rounds (that would move the role anyway, much later).
    expect(srv.logs.some((l) => l.includes('seat released'))).toBe(false);
    expect(y.room?.hostId).toBe(y.id);
    // The welcome still names the old host and the room view after it names y: the client sees the change and shows
    // "you are host now" (client/store hostChange; a welcome alone resets it).
    expect(y.of('welcome').at(-1)!.room.hostId).toBe(host.id);
  });

  it('a new player who joins while the absent host holds the role takes it', () => {
    const { srv, host, x, y } = setup(0, true);
    host.goOffline();
    x.goOffline();
    y.goOffline();
    srv.clock.advance(GRACE + 1000);
    expect(srv.logs.some((l) => l.includes(`${host.id} lapsed`))).toBe(true);
    const z = new Bot(srv.hub, srv.clock, 'Z', { random: seeded(9), faults: { latencyMs: 40 }, attackBudget: 0, dieAfterMs: [1e9, 1e9], rematch: false });
    z.conn.join(host.room!.code, 'Z');
    srv.clock.advance(1000);
    expect(z.room?.hostId).toBe(z.id);
  });

  it('a host who comes back inside the grace stays host', () => {
    const { srv, host, y } = setup(0, true);
    host.goOffline();
    srv.clock.advance(2000);
    host.goOnline();
    expect(until(srv, () => host.conn.state.status === 'connected', 10_000)).not.toBeNull();
    srv.clock.advance(500);
    expect(y.room?.hostId).toBe(host.id);
  });
});
