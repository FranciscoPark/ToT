import { describe, expect, it } from 'vitest';
import {
  type ClientMsg,
  COUNTDOWN_MS,
  createMemoryLink,
  isReliable,
  type MemoryLink,
  PROTOCOL_VERSION,
  RECONNECT_GRACE_MS,
  ReliableChannel,
  type RoomView,
  type ServerMsg,
} from '../../shared/index.ts';
import { server } from './rooms-harness.ts';

/*
 * A leave pressed while the link was down (owner decision 2026-12-18): the client later proves the seat with its
 * token through the ordinary resume handshake (join.fresh), sends `leave` on the new stream and closes
 * (client/net/leaveCourier.ts). No new server rule: a `leave` from the seat's session frees seat and name at once,
 * in the lobby and mid-round (out of the round as if topped out).
 */

/** A hand-rolled client: plain handshake frame, then a reliable channel after welcome. */
function wire(srv: ReturnType<typeof server>) {
  const link: MemoryLink = createMemoryLink({ latencyMs: 5 }, srv.clock);
  srv.hub.connect(link.b);
  const ch = new ReliableChannel<ClientMsg, ServerMsg>({ isReliable: (m) => isReliable(m.t) });
  const got: ServerMsg[] = [];
  let room: RoomView | null = null;
  link.a.onMessage((d) => {
    for (const m of ch.receive(d)) {
      got.push(m);
      if (m.t === 'welcome') {
        ch.attach((x) => link.a.send(x), m.ack, srv.clock.now());
        room = m.room;
      }
      if (m.t === 'room') room = m.room;
    }
  });
  return {
    link,
    got,
    ch,
    get room() {
      return room;
    },
    hello(m: ClientMsg) {
      link.a.send(JSON.stringify({ m }));
    },
    send(m: ClientMsg) {
      ch.send(m, srv.clock.now());
    },
    welcome() {
      return got.find((m) => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }> | undefined;
    },
  };
}

function join(srv: ReturnType<typeof server>, code: string | null, name: string) {
  const w = wire(srv);
  w.hello(code ? { t: 'join', code, name, v: PROTOCOL_VERSION } : { t: 'create', name, v: PROTOCOL_VERSION });
  srv.clock.advance(50);
  return w;
}

const names = (v: RoomView | null) => (v?.players ?? []).map((p) => p.name).sort();

describe('rooms: a leave delivered after the link came back', () => {
  for (const when of ['lobby', 'playing'] as const) {
    for (const lapsed of [false, true]) {
      it(`${when}, ${lapsed ? 'past the grace (seat held)' : 'within the grace'}: the token resumes, leave frees seat and name at once`, () => {
        const srv = server();
        const a = join(srv, null, 'Ann');
        const code = a.room!.code;
        const b = join(srv, code, 'Bob');
        const c = join(srv, code, 'Cy');
        if (when === 'playing') {
          for (const p of [a, b, c]) p.send({ t: 'ready', ready: true });
          srv.clock.advance(50);
          a.send({ t: 'start' });
          srv.clock.advance(COUNTDOWN_MS + 100);
          expect(srv.registry.room(code)!.phase).toBe('playing');
        }
        const token = b.welcome()!.token;
        const bobId = b.welcome()!.you;
        b.link.cut();
        // Ann and Cy stay on (a silent socket is closed after HEARTBEAT_TIMEOUT_MS): ping every half second.
        for (let t = 0; t < (lapsed ? RECONNECT_GRACE_MS + 500 : 500); t += 500) {
          for (const p of [a, c]) p.send({ t: 'ping', n: t });
          srv.clock.advance(500);
        }
        expect(names(a.room)).toEqual(['Ann', 'Bob', 'Cy']);
        // The courier: resume with the token on a fresh stream, then leave as sequence 1.
        const courier = wire(srv);
        courier.hello({ t: 'join', code, name: 'Bob', v: PROTOCOL_VERSION, token, ack: 0, fresh: true });
        srv.clock.advance(20);
        expect(courier.welcome()).toMatchObject({ you: bobId, resumed: true });
        courier.send({ t: 'leave' });
        srv.clock.advance(20);
        expect(courier.ch.unacked).toBe(0); // the server acked the leave
        courier.link.cut();
        srv.clock.advance(50);

        expect(names(a.room)).toEqual(['Ann', 'Cy']);
        expect(names(c.room)).toEqual(['Ann', 'Cy']);
        const room = srv.registry.room(code)!;
        if (when === 'playing') {
          // Out of the round, which goes on for the other two.
          expect(room.phase).toBe('playing');
          expect(room.view().players.map((p) => p.name).sort()).toEqual(['Ann', 'Cy']);
        }
        // The token is spent: trying again hears badToken (the courier then stops), nothing is removed twice.
        const again = wire(srv);
        again.hello({ t: 'join', code, name: 'Bob', v: PROTOCOL_VERSION, token, ack: 0, fresh: true });
        srv.clock.advance(20);
        expect(again.got).toEqual([{ t: 'error', code: 'badToken' }]);
        // The name is free: a new Bob gets a seat (or a spectator place mid-round), not nameTaken.
        const bob2 = join(srv, code, 'Bob');
        expect(bob2.welcome()).toBeDefined();
        expect(names(a.room)).toEqual(['Ann', 'Bob', 'Cy']);
      });
    }
  }

  /*
   * With decision #33 a join by the same name while the seat is held takes it over (new token). The client never sends
   * that join while a leave for the room is pending (Connection.holdForLeave); if it did (the hold timed out and the
   * leave was dropped), a late courier with the old token hears badToken and removes nothing.
   */
  it('a same-name join before the leave takes the seat over; the old token then hears badToken and nothing is removed', () => {
    const srv = server();
    const a = join(srv, null, 'Ann');
    const code = a.room!.code;
    const b = join(srv, code, 'Bob');
    const token = b.welcome()!.token;
    const bobId = b.welcome()!.you;
    b.link.cut();
    srv.clock.advance(500);
    const early = join(srv, code, 'Bob');
    expect(early.welcome()).toMatchObject({ you: bobId, resumed: true, retaken: true });
    const courier = wire(srv);
    courier.hello({ t: 'join', code, name: 'Bob', v: PROTOCOL_VERSION, token, ack: 0, fresh: true });
    srv.clock.advance(20);
    expect(courier.got).toEqual([{ t: 'error', code: 'badToken' }]);
    srv.clock.advance(50);
    expect(names(a.room)).toEqual(['Ann', 'Bob']);
    expect(a.room!.players.find((p) => p.name === 'Bob')).toMatchObject({ id: bobId, connected: true });
  });
});
