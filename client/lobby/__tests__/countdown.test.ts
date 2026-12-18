import { describe, expect, it } from 'vitest';
import { secondsLeft } from '../countdown.ts';

const same = (ms: number) => ms;

describe('secondsLeft', () => {
  it('rounds up to whole seconds', () => {
    expect(secondsLeft(15_000, 0, same)).toBe(15);
    expect(secondsLeft(15_000, 100, same)).toBe(15);
    expect(secondsLeft(15_000, 14_001, same)).toBe(1);
  });
  it('never goes below zero', () => {
    expect(secondsLeft(15_000, 15_000, same)).toBe(0);
    expect(secondsLeft(15_000, 99_000, same)).toBe(0);
  });
  it('converts server time to local time', () => {
    expect(secondsLeft(10_000, 0, (ms) => ms + 5_000)).toBe(15);
  });
  it('is null without a deadline', () => {
    expect(secondsLeft(null, 0, same)).toBeNull();
  });
});
