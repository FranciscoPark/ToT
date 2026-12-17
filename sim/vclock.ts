import type { Clock } from '../shared/index.ts';

/*
 * A virtual clock: time only moves when the harness says so, and timers fire in order. The hub, the connections
 * and the bots all take a Clock, so a 15-minute match runs in about a second of real time.
 */

interface Timer {
  at: number;
  seq: number;
  fn: () => void;
  live: boolean;
}

export class VirtualClock implements Clock {
  private t: number;
  private seq = 0;
  private heap: Timer[] = [];

  constructor(start = 1_800_000_000_000) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const timer: Timer = { at: this.t + Math.max(0, ms), seq: this.seq++, fn, live: true };
    this.push(timer);
    return timer;
  }

  clearTimeout(handle: unknown): void {
    if (handle && typeof handle === 'object') (handle as Timer).live = false;
  }

  /** Timers waiting (cancelled ones are not counted). */
  get pending(): number {
    return this.heap.filter((t) => t.live).length;
  }

  /** Run every timer due up to `until` (absolute ms), in order, then set the time to `until`. */
  runUntil(until: number): void {
    for (;;) {
      const next = this.heap[0];
      if (!next || next.at > until) break;
      this.pop();
      if (!next.live) continue;
      this.t = Math.max(this.t, next.at);
      next.fn();
    }
    this.t = Math.max(this.t, until);
  }

  advance(ms: number): void {
    this.runUntil(this.t + ms);
  }

  /** Advance in `stepMs` slices until `done()` or `maxMs` of virtual time; returns whether `done()` held. */
  runWhile(done: () => boolean, maxMs: number, stepMs = 100): boolean {
    const end = this.t + maxMs;
    while (this.t < end) {
      if (done()) return true;
      this.runUntil(Math.min(end, this.t + stepMs));
    }
    return done();
  }

  private less(a: Timer, b: Timer) {
    return a.at < b.at || (a.at === b.at && a.seq < b.seq);
  }

  private push(x: Timer) {
    const h = this.heap;
    h.push(x);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }

  private pop() {
    const h = this.heap;
    const last = h.pop()!;
    if (h.length === 0) return;
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && this.less(h[l], h[m])) m = l;
      if (r < h.length && this.less(h[r], h[m])) m = r;
      if (m === i) break;
      [h[i], h[m]] = [h[m], h[i]];
      i = m;
    }
  }
}
