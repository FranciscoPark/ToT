import { DEFAULT_ARR_MS, DEFAULT_DAS_MS, DEFAULT_SDF } from '../../shared/index.ts';

/*
 * Handling and key settings, stored per browser. The lobby lane edits them (settings screen), the play lane reads
 * them (input). Keys are KeyboardEvent.code values.
 */

export type GameKey = 'left' | 'right' | 'softDrop' | 'hardDrop' | 'cw' | 'ccw' | 'hold';

export interface Handling {
  dasMs: number;
  arrMs: number;
  /** Soft drop factor (multiple of gravity). */
  sdf: number;
  keys: Record<GameKey, string[]>;
}

export const DEFAULT_HANDLING: Handling = {
  dasMs: DEFAULT_DAS_MS,
  arrMs: DEFAULT_ARR_MS,
  sdf: DEFAULT_SDF,
  keys: {
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    softDrop: ['ArrowDown'],
    hardDrop: ['Space'],
    cw: ['ArrowUp', 'KeyX'],
    ccw: ['KeyZ'],
    hold: ['KeyC'],
  },
};

/** Manual target keys: Digit1..Digit5 pick opponents in seat order (fixed, not remappable). */
export const TARGET_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'] as const;

/** Keys the play screen handles before any binding: Escape, M (mute), 0/9 (target mode) and 1-5 (target pick). */
export const RESERVED_KEYS: readonly string[] = ['Escape', 'KeyM', 'Digit0', 'Digit9', ...TARGET_KEYS];

const KEY = 'tot.handling';

/**
 * Drop reserved keys from saved bindings (older versions allowed them). An emptied action gets the default keys no
 * other action holds; if there are none, the whole key map goes back to the defaults.
 */
function cleanKeys(keys: Record<GameKey, string[]>): Record<GameKey, string[]> {
  const actions = Object.keys(DEFAULT_HANDLING.keys) as GameKey[];
  const out = { ...keys };
  for (const action of actions) {
    out[action] = Array.isArray(out[action]) ? out[action].filter((c) => typeof c === 'string' && !RESERVED_KEYS.includes(c)) : [];
  }
  for (const action of actions) {
    if (out[action].length) continue;
    const held = new Set(actions.flatMap((other) => out[other]));
    const free = DEFAULT_HANDLING.keys[action].filter((c) => !held.has(c));
    if (!free.length) return Object.fromEntries(actions.map((a) => [a, [...DEFAULT_HANDLING.keys[a]]])) as Record<GameKey, string[]>;
    out[action] = free;
  }
  return out;
}

export function loadHandling(): Handling {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const h = JSON.parse(raw);
      return { ...DEFAULT_HANDLING, ...h, keys: cleanKeys({ ...DEFAULT_HANDLING.keys, ...(h.keys ?? {}) }) };
    }
  } catch {
    /* blocked storage or bad JSON */
  }
  return DEFAULT_HANDLING;
}

export function saveHandling(h: Handling): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(h));
  } catch {
    /* blocked storage */
  }
}
