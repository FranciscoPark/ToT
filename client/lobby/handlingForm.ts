import { DEFAULT_HANDLING, type GameKey, type Handling, TARGET_KEYS } from '../settings/handling.ts';

/*
 * Pure logic behind the settings screen: value ranges for DAS/ARR/SDF, and key (re)binding rules. Keys are
 * KeyboardEvent.code values; each action keeps 1..MAX_KEYS_PER_ACTION keys and a key belongs to one action only.
 */

export const GAME_KEYS: readonly GameKey[] = ['left', 'right', 'softDrop', 'hardDrop', 'cw', 'ccw', 'hold'];
export const MAX_KEYS_PER_ACTION = 3;

export const RANGES = {
  dasMs: { min: 50, max: 400, step: 1 },
  arrMs: { min: 0, max: 100, step: 1 },
  sdf: { min: 5, max: 40, step: 1 },
} as const;

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : fallback;
};

/** Force DAS/ARR/SDF into their ranges (bad or missing values fall back to the defaults). */
export function clampHandling(h: Handling): Handling {
  return {
    ...h,
    dasMs: clamp(h.dasMs, RANGES.dasMs.min, RANGES.dasMs.max, DEFAULT_HANDLING.dasMs),
    arrMs: clamp(h.arrMs, RANGES.arrMs.min, RANGES.arrMs.max, DEFAULT_HANDLING.arrMs),
    sdf: clamp(h.sdf, RANGES.sdf.min, RANGES.sdf.max, DEFAULT_HANDLING.sdf),
  };
}

export function setNumber(h: Handling, field: 'dasMs' | 'arrMs' | 'sdf', value: unknown): Handling {
  return clampHandling({ ...h, [field]: value });
}

/** Codes that cannot be bound: Escape (cancel) and the fixed target keys 1-5. */
export function isReservedKey(code: string): boolean {
  return code === 'Escape' || (TARGET_KEYS as readonly string[]).includes(code);
}

export type BindResult =
  | { handling: Handling; ok: true; stolenFrom: GameKey | null }
  | { handling: Handling; ok: false; reason: 'reserved' | 'full' }
  /** The key is the only one of another action: give that action a second key first. */
  | { handling: Handling; ok: false; reason: 'taken'; owner: GameKey };

/** Add `code` to `action`. A key another action has besides others moves to this one; its only key is refused ('taken'). */
export function bindKey(h: Handling, action: GameKey, code: string): BindResult {
  if (!code || isReservedKey(code)) return { handling: h, ok: false, reason: 'reserved' };
  if (h.keys[action].includes(code)) return { handling: h, ok: true, stolenFrom: null };
  const owner = GAME_KEYS.find((other) => other !== action && h.keys[other].includes(code)) ?? null;
  if (owner && h.keys[owner].length === 1) return { handling: h, ok: false, reason: 'taken', owner };
  if (h.keys[action].length >= MAX_KEYS_PER_ACTION) return { handling: h, ok: false, reason: 'full' };
  const keys: Record<GameKey, string[]> = { ...h.keys };
  if (owner) keys[owner] = keys[owner].filter((c) => c !== code);
  keys[action] = [...keys[action], code];
  return { handling: { ...h, keys }, ok: true, stolenFrom: owner };
}

/** Remove one key from an action; the last key of an action stays. */
export function unbindKey(h: Handling, action: GameKey, code: string): Handling {
  if (h.keys[action].length <= 1) return h;
  return { ...h, keys: { ...h.keys, [action]: h.keys[action].filter((c) => c !== code) } };
}

/** Back to the default keys, keeping DAS/ARR/SDF. */
export function resetKeys(h: Handling): Handling {
  return { ...h, keys: { ...DEFAULT_HANDLING.keys } };
}

/** Everything back to the defaults. */
export function resetHandling(): Handling {
  return { ...DEFAULT_HANDLING, keys: { ...DEFAULT_HANDLING.keys } };
}

/** A short label for a KeyboardEvent.code: arrows as arrows, KeyX as X, Digit1 as 1. */
export function keyLabel(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  if (arrows[code]) return arrows[code];
  const m = /^(?:Key|Digit)(.+)$/.exec(code);
  if (m) return m[1];
  const np = /^Numpad(.+)$/.exec(code);
  if (np) return `Num ${np[1]}`;
  return code.replace(/(Left|Right)$/, ' $1').replace(/^Backquote$/, '`').replace(/^Semicolon$/, ';').replace(/^Comma$/, ',').replace(/^Period$/, '.').replace(/^Slash$/, '/');
}
