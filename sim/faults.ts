import { type Clock, type LinkFaults, nextRandom, toSeed, type Transport } from '../shared/index.ts';

/*
 * Fault injection. In the in-process harness the memory link carries latency, jitter, reordering and drops itself;
 * `FaultPlan` adds outages (a cut link that stays unreachable for a while, so the Connection's backoff and resume
 * run for real). `withFaults` gives a real WebSocket the same treatment.
 */

export interface FaultPlan {
  /** One-way delay and jitter in ms. */
  latencyMs?: number;
  jitterMs?: number;
  /** Frames can overtake each other (a real WebSocket never does; the reliable layer must cope anyway). */
  reorder?: boolean;
  /** Probability a frame is lost. */
  dropRate?: number;
  /** Mean time between disconnects per bot, ms (exponential); 0/undefined = never. */
  disconnectMeanMs?: number;
  /** An outage lasts a random time in this range (ms). Stay under RECONNECT_GRACE_MS to keep the seat. */
  outageMs?: readonly [number, number];
}

export const NO_FAULTS: FaultPlan = {};

/** Named plans for the CLI (`--faults lossy`). */
export const FAULT_PRESETS: Record<string, FaultPlan> = {
  none: NO_FAULTS,
  lag: { latencyMs: 60, jitterMs: 40 },
  lossy: { latencyMs: 80, jitterMs: 60, dropRate: 0.05, reorder: true },
  flaky: { latencyMs: 40, jitterMs: 30, dropRate: 0.02, disconnectMeanMs: 20_000, outageMs: [500, 4000] },
  // Outages longer than the 10 s grace: the player is out for the round, keeps the seat, and comes back.
  longcut: { latencyMs: 40, jitterMs: 30, disconnectMeanMs: 40_000, outageMs: [11_000, 30_000] },
  brutal: { latencyMs: 150, jitterMs: 120, dropRate: 0.05, reorder: true, disconnectMeanMs: 12_000, outageMs: [300, 5000] },
};

export function linkFaults(plan: FaultPlan, seed: number): LinkFaults {
  return { latencyMs: plan.latencyMs, jitterMs: plan.jitterMs, ordered: !plan.reorder, dropRate: plan.dropRate, seed };
}

export function makeRng(seed: number) {
  let s = toSeed(seed);
  return () => {
    const r = nextRandom(s);
    s = r.state;
    return r.value;
  };
}

/** Next gap before a disconnect, exponential with the plan's mean. Infinity when the plan has none. */
export function nextDisconnectGap(plan: FaultPlan, rnd: () => number): number {
  if (!plan.disconnectMeanMs) return Infinity;
  return -Math.log(1 - rnd()) * plan.disconnectMeanMs;
}

export function outageLength(plan: FaultPlan, rnd: () => number): number {
  const [lo, hi] = plan.outageMs ?? [500, 3000];
  return lo + rnd() * (hi - lo);
}

type Opening = Transport & { onOpen?: (cb: () => void) => void };

/** Wrap a transport (a real WebSocket) with latency, jitter, loss and one-way delay in both directions. */
/**
 * `lossy` says whether frames may be lost right now: a real WebSocket never loses a frame without closing, so the
 * harness turns loss on only once the link's handshake (create/join/welcome) is done.
 */
export function withFaults(inner: Opening, plan: FaultPlan, clock: Clock, rnd: () => number, lossy: () => boolean = () => true): Opening {
  const drops = () => !!plan.dropRate && lossy() && rnd() < plan.dropRate;
  const delay = () => (plan.latencyMs ?? 0) + (plan.jitterMs ? rnd() * plan.jitterMs : 0);
  // One FIFO per direction: with `ordered` links frames leave in the order they went in. (Two setTimeouts due in the
  // same millisecond can fire the other way round, which would reorder a real WebSocket's frames.)
  type Item = { at: number; fn: () => void };
  const queues: Record<'in' | 'out', Item[]> = { in: [], out: [] };
  const armed: Record<'in' | 'out', unknown> = { in: null, out: null };
  const pump = (dir: 'in' | 'out') => {
    armed[dir] = null;
    const q = queues[dir];
    while (q.length && q[0].at <= clock.now()) q.shift()!.fn();
    if (q.length) armed[dir] = clock.setTimeout(() => pump(dir), Math.max(1, q[0].at - clock.now()));
  };
  const later = (fn: () => void, dir: 'in' | 'out') => {
    const q = queues[dir];
    let at = clock.now() + delay();
    if (plan.reorder) {
      // Frames may overtake each other: each gets its own timer.
      clock.setTimeout(fn, Math.max(0, at - clock.now()));
      return;
    }
    if (q.length) at = Math.max(at, q[q.length - 1].at);
    q.push({ at, fn });
    if (armed[dir] === null) armed[dir] = clock.setTimeout(() => pump(dir), Math.max(0, at - clock.now()));
  };
  return {
    get isOpen() {
      return inner.isOpen;
    },
    send(d) {
      if (drops()) return;
      later(() => inner.send(d), 'out');
    },
    close() {
      inner.close();
    },
    onMessage(cb) {
      inner.onMessage((d) => {
        if (drops()) return;
        later(() => cb(d), 'in');
      });
    },
    onClose(cb) {
      inner.onClose(cb);
    },
    onOpen(cb) {
      inner.onOpen?.(cb);
    },
  };
}
