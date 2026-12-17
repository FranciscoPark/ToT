/*
 * Sound preferences, stored per browser (the settings screen writes them, the play lane reads them when it plays
 * effects). Additive base file requested by the lobby lane: volume 0..1 and a mute switch.
 */

export interface SoundPrefs {
  volume: number;
  muted: boolean;
}

export const DEFAULT_SOUND: SoundPrefs = { volume: 0.6, muted: false };
const KEY = 'tot.sound';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const ls = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export function clampSound(p: Partial<SoundPrefs>): SoundPrefs {
  const v = typeof p.volume === 'number' && Number.isFinite(p.volume) ? Math.min(1, Math.max(0, p.volume)) : DEFAULT_SOUND.volume;
  return { volume: Math.round(v * 100) / 100, muted: p.muted === true };
}

export function loadSound(storage: Store | null = ls()): SoundPrefs {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) return clampSound(JSON.parse(raw));
  } catch {
    /* blocked storage or bad JSON */
  }
  return DEFAULT_SOUND;
}

export function saveSound(p: SoundPrefs, storage: Store | null = ls()): void {
  try {
    storage?.setItem(KEY, JSON.stringify(clampSound(p)));
  } catch {
    /* blocked storage */
  }
}

/** The gain to play at: 0 when muted. */
export function effectiveVolume(p: SoundPrefs): number {
  return p.muted ? 0 : p.volume;
}
