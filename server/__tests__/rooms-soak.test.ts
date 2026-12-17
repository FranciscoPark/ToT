import { describe, expect, it } from 'vitest';
import { Bot, seeded, server } from './rooms-harness.ts';

/*
 * Long soak on an accelerated (fake) clock: thousands of rounds over several concurrent rooms with light link
 * faults and room churn (whole rooms leave, new rooms open). The registry, the hub's sessions and the pending
 * timers must stay bounded, and drop to nothing once everyone has left.
 */

const ROOMS = 8;
const TARGET_ROUNDS = Number(process.env.SOAK_ROUNDS) || 3000;

describe('rooms soak', () => {
  it(`${TARGET_ROUNDS}+ rounds over ${ROOMS} concurrent rooms with churn: no growth in rooms, sessions or timers`, () => {
    const srv = server({ seed: 1 });
    const rnd = seeded(2024);
    let made = 0;
    const open = (): Bot[] => {
      const tag = made++;
      const opts = { random: rnd, record: false, faults: { latencyMs: 20, jitterMs: 40, dropRate: 0.02, ordered: false }, attackEveryMs: 400, dieAfterMs: [300, 3000] as [number, number] };
      const host = new Bot(srv.hub, srv.clock, `H${tag}`, opts);
      host.conn.create(`H${tag}`);
      srv.clock.advance(200);
      const code = host.room!.code;
      host.send({ t: 'settings', settings: { winsToMatch: 5 } });
      const bots = [host];
      for (let i = 1; i < 6; i++) {
        const b = new Bot(srv.hub, srv.clock, `B${i}`, opts);
        b.conn.join(code, `B${i}`);
        bots.push(b);
      }
      srv.clock.advance(500);
      host.send({ t: 'start' });
      return bots;
    };
    let rooms = Array.from({ length: ROOMS }, open);
    const roundsOf = () => srv.registry.totals().rounds;
    const samples: { rounds: number; rooms: number; sessions: number; timers: number; heapMB: number }[] = [];
    const gc = (globalThis as { gc?: () => void }).gc;
    const sample = () => {
      gc?.();
      samples.push({ rounds: roundsOf(), rooms: srv.registry.roomCount, sessions: srv.hub.sessionCount, timers: srv.clock.pending, heapMB: Math.round(process.memoryUsage().heapUsed / 1e5) / 10 });
    };
    const t0 = performance.now();
    let simSeconds = 0;
    let nextSample = 0;
    let churned = 0;
    while (roundsOf() < TARGET_ROUNDS) {
      srv.clock.advance(1000);
      simSeconds++;
      // Churn: every 2 simulated minutes one room empties out (everyone leaves) and a new one opens.
      if (simSeconds % 120 === 0) {
        const k = Math.floor(rnd() * rooms.length);
        for (const b of rooms[k]) b.conn.leave();
        srv.clock.advance(200);
        rooms[k] = open();
        churned++;
      }
      if (roundsOf() >= nextSample) {
        sample();
        nextSample += TARGET_ROUNDS / 10;
      }
      expect(srv.registry.roomCount).toBe(ROOMS);
      if (simSeconds > TARGET_ROUNDS * 30) throw new Error('soak is not making progress');
    }
    sample();
    const wallMs = Math.round(performance.now() - t0);
    for (const s of samples) {
      expect(s.rooms).toBe(ROOMS);
      expect(s.sessions).toBe(ROOMS * 6);
      // Per bot: heartbeat, link frames in flight, resend timers; per room: phase/settle timers. Bounded, not growing.
      expect(s.timers).toBeLessThan(ROOMS * 6 * 40);
    }
    // With --expose-gc (NODE_OPTIONS=--expose-gc ... --pool=forks) the heap is measured after a full collection:
    // after warm-up it must stay flat.
    if (gc) expect(samples.at(-1)!.heapMB - samples[2].heapMB).toBeLessThan(8);
    const totals = srv.registry.totals();
    const matchEnds = rooms.flat().reduce((n, b) => n + b.matchEnds, 0);
    // Everyone leaves: nothing may stay behind.
    for (const b of rooms.flat()) b.conn.leave();
    srv.clock.advance(30_000);
    expect(srv.registry.roomCount).toBe(0);
    expect(srv.hub.sessionCount).toBe(0);
    // Only the hub heartbeat is left ticking.
    expect(srv.clock.pending).toBe(1);
    expect(srv.logs.filter((l) => l.includes('threw'))).toEqual([]);
    console.log(
      '[soak]',
      JSON.stringify({ rounds: totals.rounds, matches: totals.matches, attacks: totals.attacks, garbageLines: totals.garbageLines, churnedRooms: churned, roomsMade: made, simHours: +(simSeconds / 3600).toFixed(1), wallMs, timersFired: srv.clock.fired, finalMatchEndsSeen: matchEnds }),
    );
    console.log('[soak samples]', JSON.stringify(samples));
  }, 300_000);
});
