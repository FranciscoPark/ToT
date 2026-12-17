import { MAX_LEVEL, SUDDEN_DEATH_START_MS, SUDDEN_DEATH_STEP_MS } from './constants.ts';

/*
 * Everything that depends on time in a round is a function of the milliseconds since the round started,
 * never of frames, so a throttled background tab catches up instead of slowing down.
 */

/** 0 before 2:00, then 1, 2, 3, ... every 30 s. Shown in the top bar and added to every attack. */
export function suddenDeathStage(elapsedMs: number): number {
  if (elapsedMs < SUDDEN_DEATH_START_MS) return 0;
  return Math.floor((elapsedMs - SUDDEN_DEATH_START_MS) / SUDDEN_DEATH_STEP_MS) + 1;
}

/** Gravity level: 1 until sudden death, then one level per stage, capped at MAX_LEVEL. */
export function levelAt(elapsedMs: number): number {
  return Math.min(1 + suddenDeathStage(elapsedMs), MAX_LEVEL);
}

/** Milliseconds per row at a level: the familiar (0.8 - (L-1) * 0.007)^(L-1) seconds curve. Level 1 = 1000 ms. */
export function msPerRowAtLevel(level: number): number {
  const l = Math.max(1, Math.min(level, MAX_LEVEL));
  return 1000 * Math.pow(0.8 - (l - 1) * 0.007, l - 1);
}

export function gravityMsPerRow(elapsedMs: number): number {
  return msPerRowAtLevel(levelAt(elapsedMs));
}
