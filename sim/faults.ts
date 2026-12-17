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
  let lastOut = 0;
  let lastIn = 0;
  const later = (fn: () => void, last: 'in' | 'out') => {
    let at = clock.now() + delay();
    if (!plan.reorder) {
      at = Math.max(at, last === 'in' ? lastIn : lastOut);
      if (last === 'in') lastIn = at;
      else lastOut = at;
    }
    clock.setTimeout(fn, Math.max(0, at - clock.now()));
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
