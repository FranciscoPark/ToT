import { ATTACK_TABLE, B2B_BONUS, TSPIN_MINI_TABLE, TSPIN_TABLE } from './constants.ts';

/*
 * How many garbage lines one lock sends, before cancelling against the player's own queue.
 * Plan table: 1 line 0, 2 lines 1, 3 lines 2, 4 lines 4; combo bonus; +1 for back-to-back four-line clears;
 * + the sudden-death stage on every attack. T-spins only score differently when the room turns the option on.
 */

export type SpinKind = 'none' | 'mini' | 'full';
/** What kind of clear it was, for the HUD/effects. */
export type ClearKind = 'none' | 'single' | 'double' | 'triple' | 'quad' | 'tspin' | 'tspinMini';

export interface AttackInput {
  lines: number;
  spin: SpinKind;
  /** Consecutive clearing locks including this one (1 = first). */
  combo: number;
  /** The previous line clear was a four-line clear (or a T-spin clear with the option on). */
  b2b: boolean;
  tspinBonus: boolean;
  suddenDeathStage: number;
}

export interface AttackResult {
  attack: number;
  clear: ClearKind;
  comboBonus: number;
  b2bBonus: number;
  /** B2B flag after this clear (only meaningful when lines > 0). */
  b2bNext: boolean;
}

/** Combo bonus: 2-3 in a row +1, 4-5 +2, 6 and more +3. */
export function comboBonus(combo: number): number {
  if (combo >= 6) return 3;
  if (combo >= 4) return 2;
  if (combo >= 2) return 1;
  return 0;
}

const CLEAR_NAMES: ClearKind[] = ['none', 'single', 'double', 'triple', 'quad'];

export function computeAttack(a: AttackInput): AttackResult {
  if (a.lines <= 0) return { attack: 0, clear: 'none', comboBonus: 0, b2bBonus: 0, b2bNext: a.b2b };
  const lines = Math.min(a.lines, 4);
  const spinCounts = a.tspinBonus && a.spin !== 'none';
  let base: number;
  let clear: ClearKind;
  if (spinCounts && a.spin === 'full') {
    base = TSPIN_TABLE[Math.min(lines, 3)];
    clear = 'tspin';
  } else if (spinCounts && a.spin === 'mini') {
    base = TSPIN_MINI_TABLE[Math.min(lines, 2)];
    clear = 'tspinMini';
  } else {
    base = ATTACK_TABLE[lines];
    clear = CLEAR_NAMES[lines];
  }
  const difficult = lines === 4 || spinCounts;
  const b2bBonus = difficult && a.b2b ? B2B_BONUS : 0;
  const cb = comboBonus(a.combo);
  let attack = base + cb + b2bBonus;
  if (attack > 0) attack += a.suddenDeathStage;
  return { attack, clear, comboBonus: cb, b2bBonus, b2bNext: difficult };
}

/**
 * Scale a line count by a handicap multiplier, carrying the fraction to the next call so 50% of 1+1 is 0+1 and 75% of 1+1+1+1 is 0+1+1+1,
 * not 0+0. The server keeps one carry per player and direction.
 */
export function scaleWithCarry(lines: number, multiplier: number, carry: number): { lines: number; carry: number } {
  const exact = lines * multiplier + carry;
  const out = Math.floor(exact + 1e-9);
  return { lines: out, carry: exact - out };
}
