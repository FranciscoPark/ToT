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

const KEY = 'tot.handling';

export function loadHandling(): Handling {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const h = JSON.parse(raw);
      return { ...DEFAULT_HANDLING, ...h, keys: { ...DEFAULT_HANDLING.keys, ...(h.keys ?? {}) } };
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
