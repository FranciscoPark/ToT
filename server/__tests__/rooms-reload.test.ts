import { describe, expect, it } from 'vitest';
import { Connection } from '../../client/net/connection.ts';
import { COUNTDOWN_MS, createMemoryLink, encodeBoard, type MemoryLink, type ServerMsgOf } from '../../shared/index.ts';
import { Bot, seeded, server } from './rooms-harness.ts';

/*
 * A page reload at the worst moment: one of this player's attacks and one garbage message for it are both in
 * flight. The reloaded page carries its stream over in sessionStorage (client/net/connection.ts), the server sends
 * the garbage after the last board's `gid` again (server/rooms/room.ts redeliver). Every attack reaches the room
 * exactly once, and every garbage line reaches the game exactly once.
 */

function memoryStorage() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

/** One page: a Connection plus a pretend game that queues garbage and reports it in its next board. */
function page(srv: ReturnType<typeof server>, storage: ReturnType<typeof memoryStorage>) {
  let link: MemoryLink | null = null;
  let dead = false;
  const conn = new Connection({
    clock: srv.clock,
    storage,
    connect: () => {
      link = createMemoryLink({ latencyMs: 40 }, srv.clock);
      if (dead) link.cut();
      else srv.hub.connect(link.b);
      return link.a;
    },
  });
  const p = {
    conn,
    /** Garbage the game took in (in order), and the ids among them a board has reported to the server. */
    taken: [] as ServerMsgOf<'garbage'>[],
    resumes: [] as ServerMsgOf<'resume'>[],
    boardedUpTo: 0,
    sent: [] as number[],
    seq: 0,
    attack(lines: number) {
      p.sent.push(++p.seq);
      conn.send({ t: 'attack', lines, seq: p.seq });
    },
    lock() {
      p.boardedUpTo = Math.max(0, ...p.taken.map((g) => g.id));
      conn.send({ t: 'board', cells: encodeBoard(Array.from({ length: 200 }, () => 0)), pending: p.taken.reduce((n, g) => n + g.lines, 0), pieces: p.seq, hold: null });
    },
    /** The tab goes away: its socket dies with it and it never sends again. */
    kill() {
      dead = true;
      link?.cut();
    },
  };
  conn.on('garbage', (g) => p.taken.push(g));
  conn.on('resume', (m) => p.resumes.push(m));
  return p;
}

describe('rooms: page reload with messages in flight', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`attack and garbage in flight at the reload: sent == received, nothing twice (seed ${seed})`, () => {
      const srv = server({ seed });
      const rnd = seeded(seed);
      const a = new Bot(srv.hub, srv.clock, 'A', { random: rnd, dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, autoReady: true });
      a.conn.create('A');
      srv.clock.advance(200);
      const code = a.room!.code;
      const storage = memoryStorage();
      const b1 = page(srv, storage);
      b1.conn.join(code, 'B');
      srv.clock.advance(200);
      b1.conn.send({ t: 'ready', ready: true });
      srv.clock.advance(200);
      a.send({ t: 'start' });
      srv.clock.advance(COUNTDOWN_MS + 200);
      const bId = b1.conn.savedSession && srv.registry.room(code)!.view().players.find((p) => p.name === 'B')!.id;
      // Some play: garbage both ways, boards now and then.
      for (let i = 0; i < 20; i++) {
        a.send({ t: 'attack', lines: 1 + Math.floor(rnd() * 4), seq: i + 1 });
        if (rnd() < 0.5) b1.attack(1 + Math.floor(rnd() * 3));
        srv.clock.advance(60 + Math.floor(rnd() * 100));
        if (rnd() < 0.4) b1.lock();
      }
      // The worst moment: B's attack just left, A's attack reached the server and its garbage to B is on the wire.
      b1.attack(2);
      a.send({ t: 'attack', lines: 3, seq: 99 });
      srv.clock.advance(20); // the server has A's attack (A's link is instant) and sent garbage; B's 40 ms link carries both
      const garbageOnWire = srv.tap.garbageTo.get(bId!) ?? 0;
      expect(garbageOnWire).toBeGreaterThan(b1.taken.reduce((n, g) => n + g.lines, 0));
      b1.kill();
      // The reloaded page: same sessionStorage, a new Connection.
      const b2 = page(srv, storage);
      expect(b2.conn.resume()).toBe(true);
      srv.clock.advance(3000);
      expect(b2.conn.state.status).toBe('connected');
      // Attacks: the room saw B's attacks exactly once each, in order (the reloaded page re-sent the one in flight).
      expect(srv.tap.attacks.get(bId!)).toEqual(b1.sent);
      // Garbage: the reloaded game starts from the server's copy of its board (the last board that arrived; one still
      // on the wire died with the tab), which holds the garbage up to its gid. That plus what the new page got is
      // everything, once each.
      const resume = b2.resumes.at(-1)!;
      const gid = resume.round!.boards[bId!]?.gid ?? 0;
      expect(gid).toBeLessThanOrEqual(b1.boardedUpTo);
      const kept = b1.taken.filter((g) => g.id <= gid);
      const all = [...kept, ...b2.taken].map((g) => g.id);
      expect(new Set(all).size).toBe(all.length);
      const lines = [...kept, ...b2.taken].reduce((n, g) => n + g.lines, 0);
      expect(lines).toBe(srv.tap.garbageTo.get(bId!));
      // Seed 1 exercises both paths: one garbage replayed by the stream, one sent again after the board's gid.
      if (seed === 1) expect(srv.tap.redelivered).toBeGreaterThan(0);
      // And play goes on: a new attack after the reload is routed and counted.
      b2.attack(1);
      srv.clock.advance(500);
      expect(srv.tap.attacks.get(bId!)!.length).toBe(b1.sent.length + 1);
    });
  }
});
