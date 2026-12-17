import { describe, expect, it } from 'vitest';
import { VirtualClock } from '../vclock.ts';

describe('VirtualClock', () => {
  it('fires timers in time order and keeps insertion order for ties', () => {
    const c = new VirtualClock(0);
    const out: string[] = [];
    c.setTimeout(() => out.push('b'), 20);
    c.setTimeout(() => out.push('a'), 10);
    c.setTimeout(() => out.push('c1'), 30);
    c.setTimeout(() => out.push('c2'), 30);
    c.advance(100);
    expect(out).toEqual(['a', 'b', 'c1', 'c2']);
    expect(c.now()).toBe(100);
  });

  it('runs timers scheduled by timers, at their own time', () => {
    const c = new VirtualClock(0);
    const seen: number[] = [];
    c.setTimeout(() => {
      seen.push(c.now());
      c.setTimeout(() => seen.push(c.now()), 5);
    }, 10);
    c.advance(50);
    expect(seen).toEqual([10, 15]);
  });

  it('does not fire cancelled timers', () => {
    const c = new VirtualClock(0);
    let hit = false;
    const h = c.setTimeout(() => (hit = true), 10);
    c.clearTimeout(h);
    c.advance(20);
    expect(hit).toBe(false);
    expect(c.pending).toBe(0);
  });

  it('runWhile stops as soon as the condition holds', () => {
    const c = new VirtualClock(0);
    let n = 0;
    const tick = () => {
      n++;
      c.setTimeout(tick, 100);
    };
    tick();
    expect(c.runWhile(() => n >= 5, 10_000)).toBe(true);
    expect(c.now()).toBeLessThan(1000);
    expect(c.runWhile(() => false, 300)).toBe(false);
  });
});
