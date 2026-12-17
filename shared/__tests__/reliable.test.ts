import { describe, expect, it } from 'vitest';
import { ClockSync, type Clock, createMemoryLink, isReliable, type MemoryLink, nextRandom, ReliableChannel, toSeed, type Transport } from '../index.ts';

/*
 * The reliable stream over faulty memory links, on fake time: loss, jitter and reordering, cuts and re-attach.
 * Everything here is deterministic (seeded links, a fake clock), so a failure replays exactly.
 */

/** A deterministic timer queue: timers fire in (time, insertion) order as time advances. */
function fakeClock(): Clock & { advance(ms: number): void; readonly pending: number } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; id: number; fn: () => void }>();
  const clock = {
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
    get pending() {
      return timers.size;
    },
  };
  return clock;
}

type Msg = { t: string; n?: number; lines?: number };

const reliable = (m: { t: string }) => isReliable(m.t);

/** Two channels (A = client, B = server) bound to the two ends of a link, collecting what each delivers. */
function pair(clock: Clock, resendMs = 1000) {
  const A = new ReliableChannel<Msg, Msg>({ isReliable: reliable, resendMs });
  const B = new ReliableChannel<Msg, Msg>({ isReliable: reliable, resendMs });
  const gotA: Msg[] = [];
  const gotB: Msg[] = [];
  let link: MemoryLink | null = null;
  const bind = (l: MemoryLink, attach = true) => {
    link = l;
    const wire = (t: Transport, ch: ReliableChannel<Msg, Msg>, got: Msg[]) => {
      t.onMessage((d) => {
        if (link === l) got.push(...ch.receive(d));
      });
      if (attach) ch.attach((d) => t.send(d), undefined, clock.now());
    };
    wire(l.a, A, gotA);
    wire(l.b, B, gotB);
  };
  return { A, B, gotA, gotB, bind };
}

/** Advance in heartbeat steps, ticking both channels like their owners do. */
function run(clock: ReturnType<typeof fakeClock>, chans: ReliableChannel<Msg, Msg>[], ms: number, step = 100) {
  for (let t = 0; t < ms; t += step) {
    clock.advance(step);
    for (const c of chans) c.tick(clock.now());
  }
}

const seqOf = (got: Msg[]) => got.filter((m) => m.t === 'attack').map((m) => m.n);
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('ReliableChannel', () => {
  it('delivers in order on a clean link and acks empty the outbox', () => {
    const clock = fakeClock();
    const { A, B, gotB, bind } = pair(clock);
    bind(createMemoryLink({ latencyMs: 20 }, clock));
    for (const n of range(5)) A.send({ t: 'attack', n }, clock.now());
    expect(A.unacked).toBe(5);
    run(clock, [A, B], 200);
    expect(seqOf(gotB)).toEqual(range(5));
    expect(A.unacked).toBe(0);
    expect(B.receivedSeq).toBe(5);
    expect(A.stats.resent).toBe(0);
    expect(B.stats.delivered).toBe(5);
  });

  for (const [dropRate, seed] of [
    [0.2, 1],
    [0.25, 7],
    [0.3, 42],
    [0.3, 1234],
  ] as const) {
    it(`delivers exactly once, in order, under loss ${dropRate} and reordering (seed ${seed})`, () => {
      const clock = fakeClock();
      const { A, B, gotA, gotB, bind } = pair(clock, 300);
      const link = createMemoryLink({ latencyMs: 30, jitterMs: 80, ordered: false, dropRate, seed }, clock);
      bind(link);
      for (const n of range(200)) {
        A.send({ t: 'attack', n }, clock.now());
        B.send({ t: 'attack', n }, clock.now());
        if (n % 5 === 0) run(clock, [A, B], 50, 10);
      }
      run(clock, [A, B], 20_000);
      expect(seqOf(gotB)).toEqual(range(200));
      expect(seqOf(gotA)).toEqual(range(200));
      expect(A.unacked).toBe(0);
      expect(B.unacked).toBe(0);
      expect(A.stats.resent).toBeGreaterThan(0);
      expect(B.stats.duplicates + A.stats.duplicates).toBeGreaterThan(0);
    });
  }

  it('really does reorder with ordered:false (the test above is not vacuous)', () => {
    const clock = fakeClock();
    const link = createMemoryLink({ latencyMs: 10, jitterMs: 100, ordered: false, seed: 3 }, clock);
    const got: string[] = [];
    link.b.onMessage((d) => got.push(d));
    for (let i = 0; i < 50; i++) link.a.send(String(i));
    clock.advance(1000);
    expect(got.length).toBe(50);
    expect(got).not.toEqual(range(50).map((i) => String(i - 1)));
  });

  it('drops duplicates and early frames are buffered until the gap fills', () => {
    const A = new ReliableChannel<Msg, Msg>({ isReliable: reliable });
    const acks: string[] = [];
    A.attach((d) => acks.push(d));
    const f = (s: number) => JSON.stringify({ s, a: 0, m: { t: 'attack', n: s } });
    expect(A.receive(f(1))).toEqual([{ t: 'attack', n: 1 }]);
    expect(A.receive(f(1))).toEqual([]);
    expect(A.receive(f(3))).toEqual([]);
    expect(A.receive(f(3))).toEqual([]);
    expect(A.receive(f(4))).toEqual([]);
    expect(A.receivedSeq).toBe(1);
    expect(A.receive(f(2)).map((m) => m.n)).toEqual([2, 3, 4]);
    expect(A.receive(f(2))).toEqual([]);
    expect(A.receivedSeq).toBe(4);
    expect(A.stats.duplicates).toBe(3);
    expect(A.stats.delivered).toBe(4);
    // Every reliable frame, duplicates too, is answered with the cumulative ack.
    expect(JSON.parse(acks[acks.length - 1])).toEqual({ a: 4 });
    expect(acks.length).toBe(7);
  });

  it('ignores malformed frames', () => {
    const A = new ReliableChannel<Msg, Msg>({ isReliable: reliable });
    A.attach(() => {});
    for (const bad of ['', 'not json', 'null', '42', '"str"', '[1,2]', '{}', '{"a":"x"}', '{"s":"1","m":null}']) {
      expect(() => A.receive(bad)).not.toThrow();
    }
    expect(A.receivedSeq).toBe(0);
  });

  it('never resends latest-wins messages and drops them while detached', () => {
    const clock = fakeClock();
    const { A, B, gotB, bind } = pair(clock);
    const link = createMemoryLink({ latencyMs: 10, dropRate: 1, seed: 5 }, clock);
    bind(link);
    A.send({ t: 'board', n: 1 }, clock.now());
    expect(A.unacked).toBe(0);
    run(clock, [A, B], 5000);
    expect(A.stats.resent).toBe(0);
    expect(gotB).toEqual([]);

    // Detached: latest-wins goes nowhere, reliable waits.
    const sent: string[] = [];
    const C = new ReliableChannel<Msg, Msg>({ isReliable: reliable });
    C.send({ t: 'board', n: 1 });
    C.send({ t: 'ping', n: 1 });
    C.send({ t: 'attack', n: 1 });
    expect(C.unacked).toBe(1);
    C.attach((d) => sent.push(d));
    expect(sent.map((d) => JSON.parse(d).m)).toEqual([{ t: 'attack', n: 1 }]);
    C.send({ t: 'board', n: 2 });
    expect(JSON.parse(sent[1])).toEqual({ a: 0, m: { t: 'board', n: 2 } });
    C.tick(10_000);
    expect(sent.filter((d) => JSON.parse(d).m?.t === 'board').length).toBe(1);
  });

  it('tick resends only after resendMs and never while detached', () => {
    const sent: string[] = [];
    const A = new ReliableChannel<Msg, Msg>({ isReliable: reliable, resendMs: 500 });
    A.attach((d) => sent.push(d), undefined, 0);
    A.send({ t: 'attack', n: 1 }, 0);
    A.tick(499);
    expect(sent.length).toBe(1);
    A.tick(500);
    expect(sent.length).toBe(2);
    A.tick(900);
    expect(sent.length).toBe(2);
    A.detach();
    A.tick(5000);
    expect(sent.length).toBe(2);
    expect(A.attached).toBe(false);
    A.receive(JSON.stringify({ a: 1 }));
    expect(A.unacked).toBe(0);
  });

  it('detach + new link + attach replays the outbox and the receiver dedupes', () => {
    const clock = fakeClock();
    const { A, B, gotB, bind } = pair(clock);
    const l1 = createMemoryLink({ latencyMs: 50 }, clock);
    bind(l1);
    for (const n of range(3)) A.send({ t: 'attack', n }, clock.now());
    run(clock, [A, B], 60, 10); // delivered, acks still in flight
    expect(seqOf(gotB)).toEqual([1, 2, 3]);
    expect(A.unacked).toBe(3);
    l1.cut();
    A.detach();
    B.detach();
    for (const n of [4, 5]) A.send({ t: 'attack', n }, clock.now());
    clock.advance(10);
    expect(l1.a.isOpen).toBe(false);

    const l2 = createMemoryLink({ latencyMs: 50 }, clock);
    bind(l2, false);
    // Server side: attach first (no peer ack known), client side: attach with the server's ack (from welcome).
    B.attach((d) => l2.b.send(d), A.receivedSeq, clock.now());
    A.attach((d) => l2.a.send(d), undefined, clock.now());
    expect(A.stats.resent).toBe(5);
    run(clock, [A, B], 2000);
    expect(seqOf(gotB)).toEqual(range(5));
    expect(B.stats.duplicates).toBe(3);
    expect(A.unacked).toBe(0);

    // With the peer's ack from the handshake, attach prunes before replaying.
    const C = new ReliableChannel<Msg, Msg>({ isReliable: reliable });
    for (const n of range(4)) C.send({ t: 'attack', n });
    const out: string[] = [];
    C.attach((d) => out.push(d), 3);
    expect(out.map((d) => JSON.parse(d).s)).toEqual([4]);
  });

  /*
   * The property the game depends on (PLAN §6.2): garbage sent == garbage received, across loss, reordering
   * and cuts with resume. Each cut drops frames in flight; the session channels survive and re-attach.
   */
  for (const seed of [1, 2, 3, 99, 2024]) {
    it(`attack sum == garbage sum across cuts (seed ${seed})`, () => {
      const clock = fakeClock();
      const { A, B, gotA, gotB, bind } = pair(clock, 400);
      let rng = toSeed(seed);
      const rand = () => {
        const r = nextRandom(rng);
        rng = r.state;
        return r.value;
      };
      const faults = (s: number) => ({ latencyMs: 20, jitterMs: 60, ordered: false, dropRate: 0.15, seed: s });
      let link = createMemoryLink(faults(seed), clock);
      bind(link);
      let sentA = 0;
      let sentB = 0;
      let n = 0;
      for (let step = 0; step < 600; step++) {
        const r = rand();
        if (r < 0.4) {
          const lines = 1 + Math.floor(rand() * 4);
          sentA += lines;
          A.send({ t: 'attack', lines, n: ++n }, clock.now());
        } else if (r < 0.7) {
          const lines = 1 + Math.floor(rand() * 4);
          sentB += lines;
          B.send({ t: 'garbage', lines }, clock.now());
        } else if (r < 0.75) {
          A.send({ t: 'board', n: step }, clock.now());
        } else if (r < 0.76) {
          // Cut, stay down a while, then resume on a new link with the handshake acks.
          link.cut();
          A.detach();
          B.detach();
          run(clock, [A, B], 300 + Math.floor(rand() * 2000));
          link = createMemoryLink(faults(seed * 1000 + step), clock);
          bind(link, false);
          const l = link;
          B.attach((d) => l.b.send(d), A.receivedSeq, clock.now());
          A.attach((d) => l.a.send(d), B.receivedSeq, clock.now());
        }
        run(clock, [A, B], 20, 20);
      }
      run(clock, [A, B], 30_000);
      const sum = (got: Msg[], t: string) => got.filter((m) => m.t === t).reduce((s, m) => s + (m.lines ?? 0), 0);
      expect(sum(gotB, 'attack')).toBe(sentA);
      expect(sum(gotA, 'garbage')).toBe(sentB);
      expect(seqOf(gotB)).toEqual(range(n));
      expect(A.unacked + B.unacked).toBe(0);
    });
  }
});

describe('createMemoryLink', () => {
  it('cut closes both sides once, loses frames in flight and refuses new ones', () => {
    const clock = fakeClock();
    const link = createMemoryLink({ latencyMs: 100 }, clock);
    let closes = 0;
    const got: string[] = [];
    link.a.onClose(() => closes++);
    link.b.onClose(() => closes++);
    link.b.onMessage((d) => got.push(d));
    link.a.send('x');
    link.cut();
    link.cut();
    link.a.send('y');
    clock.advance(500);
    expect(got).toEqual([]);
    expect(closes).toBe(2);
    expect(link.delivered).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('keeps order with jitter when ordered (the default)', () => {
    const clock = fakeClock();
    const link = createMemoryLink({ latencyMs: 10, jitterMs: 100, seed: 9 }, clock);
    const got: string[] = [];
    link.a.onMessage((d) => got.push(d));
    for (let i = 0; i < 50; i++) link.b.send(String(i));
    clock.advance(1000);
    expect(got).toEqual(range(50).map((i) => String(i - 1)));
  });

  it('works with send detached from its transport object', () => {
    const clock = fakeClock();
    const link = createMemoryLink({}, clock);
    const gotA: string[] = [];
    const gotB: string[] = [];
    link.a.onMessage((d) => gotA.push(d));
    link.b.onMessage((d) => gotB.push(d));
    const sendA = link.a.send;
    const sendB = link.b.send;
    sendA('to b');
    sendB('to a');
    clock.advance(1);
    expect(gotB).toEqual(['to b']);
    expect(gotA).toEqual(['to a']);
  });
});

describe('ClockSync', () => {
  it('estimates offset and rtt, keeping the offset of the fastest recent sample', () => {
    const cs = new ClockSync();
    expect(cs.synced).toBe(false);
    // Server is 5000 ms ahead; symmetric 40 ms round trip.
    cs.sample(1000, 1040, 1020 + 5000);
    expect(cs.synced).toBe(true);
    expect(cs.rtt).toBe(40);
    expect(cs.offset).toBe(5000);
    expect(cs.toLocal(10_000)).toBe(5000);
    // A slow, asymmetric sample: rtt is reported, but the offset stays with the fast sample.
    cs.sample(2000, 2400, 2350 + 5000);
    expect(cs.rtt).toBe(400);
    expect(cs.offset).toBe(5000);
    // A faster one wins.
    cs.sample(3000, 3010, 3005 + 4990);
    expect(cs.offset).toBe(4990);
    // Negative rtt (clock step) is clamped.
    cs.sample(5000, 4990, 5000);
    expect(cs.rtt).toBe(0);
  });

  it('forgets samples older than the last 8', () => {
    const cs = new ClockSync();
    cs.sample(0, 2, 1 + 100); // fastest, offset 100
    for (let i = 1; i <= 8; i++) cs.sample(i * 1000, i * 1000 + 50, i * 1000 + 25 + 200);
    expect(cs.offset).toBe(200);
  });
});
