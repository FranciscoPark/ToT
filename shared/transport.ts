import { nextRandom, toSeed } from './rng.ts';

/*
 * The transport seam: one bidirectional text link. The server wraps a `ws` WebSocket in it, the browser wraps
 * its WebSocket, and tests use createMemoryLink, which can add latency, jitter, reordering, drops and cuts, so
 * the reliable layer, the server rooms and the sim can be soak-tested without sockets.
 */

export interface Transport {
  /** Queue one frame; silently dropped when the link is closed. */
  send(data: string): void;
  close(): void;
  readonly isOpen: boolean;
  onMessage(cb: (data: string) => void): void;
  /** Called once when the link closes (either side, or a cut). */
  onClose(cb: () => void): void;
}

/** Time source for code that must also run on fake time (tests) or in Node and the browser alike. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

// Timers exist in every runtime ToT targets, but shared/ compiles with no DOM and no Node types.
const timers = globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => timers.setTimeout(fn, ms),
  clearTimeout: (h) => timers.clearTimeout(h),
};

export interface LinkFaults {
  /** One-way delay in ms. */
  latencyMs?: number;
  /** Extra random delay 0..jitterMs; with jitter frames can arrive out of order unless `ordered`. */
  jitterMs?: number;
  /** Keep frame order despite jitter (what a real WebSocket does). Default true. */
  ordered?: boolean;
  /** Probability 0..1 that a frame is lost (a real WebSocket never loses a frame without closing). */
  dropRate?: number;
  /** Seed for the fault randomness, so a failing soak run can be replayed. */
  seed?: number;
}

/** A pair of connected in-memory transports (a = client side, b = server side). */
export interface MemoryLink {
  a: Transport;
  b: Transport;
  /** Cut the link now: both sides see onClose, frames in flight are lost. */
  cut(): void;
  /** Frames delivered so far, both directions. */
  readonly delivered: number;
}

export function createMemoryLink(faults: LinkFaults = {}, clock: Clock = realClock): MemoryLink {
  const { latencyMs = 0, jitterMs = 0, ordered = true, dropRate = 0 } = faults;
  let rng = toSeed(faults.seed ?? 1);
  const random = () => {
    const r = nextRandom(rng);
    rng = r.state;
    return r.value;
  };
  let open = true;
  let delivered = 0;
  const pending = new Set<unknown>();

  function end(side: 'a' | 'b'): Transport & { deliver(d: string): void; fireClose(): void; lastAt: number } {
    const msgCbs: ((d: string) => void)[] = [];
    const closeCbs: (() => void)[] = [];
    let closed = false;
    return {
      lastAt: 0,
      get isOpen() {
        return open;
      },
      send(data: string) {
        if (!open) return;
        if (dropRate > 0 && random() < dropRate) return;
        // By side, not `this`: callers may pass `t.send` around unbound.
        const peer = side === 'a' ? b : a;
        let at = clock.now() + latencyMs + (jitterMs > 0 ? random() * jitterMs : 0);
        if (ordered) at = Math.max(at, peer.lastAt);
        peer.lastAt = at;
        const h = clock.setTimeout(() => {
          pending.delete(h);
          if (!open) return;
          delivered++;
          peer.deliver(data);
        }, Math.max(0, at - clock.now()));
        pending.add(h);
      },
      close() {
        cut();
      },
      onMessage(cb) {
        msgCbs.push(cb);
      },
      onClose(cb) {
        closeCbs.push(cb);
      },
      deliver(d: string) {
        for (const cb of msgCbs) cb(d);
      },
      fireClose() {
        if (closed) return;
        closed = true;
        for (const cb of closeCbs) cb();
      },
    };
  }

  const a = end('a');
  const b = end('b');
  function cut() {
    if (!open) return;
    open = false;
    for (const h of pending) clock.clearTimeout(h);
    pending.clear();
    clock.setTimeout(() => {
      a.fireClose();
      b.fireClose();
    }, 0);
  }
  return {
    a,
    b,
    cut,
    get delivered() {
      return delivered;
    },
  };
}
