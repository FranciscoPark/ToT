import { useSyncExternalStore } from 'react';

/*
 * Colour themes: ids, the stored choice, and applying it. The tokens themselves live in tokens.css under
 * [data-theme='<id>'] (night is the default block); index.html applies the stored theme before the first paint with
 * the same key and ids. docs/DESIGN.md describes the themes and the piece palette.
 */

export const THEMES = ['night', 'paper', 'neon'] as const;
export type ThemeId = (typeof THEMES)[number];
export const DEFAULT_THEME: ThemeId = 'night';
const KEY = 'tot.theme';

const listeners = new Set<() => void>();

export function getTheme(): ThemeId {
  try {
    const t = localStorage.getItem(KEY);
    if ((THEMES as readonly string[]).includes(t ?? '')) return t as ThemeId;
  } catch {
    /* blocked storage */
  }
  return DEFAULT_THEME;
}

export function setTheme(t: ThemeId): void {
  if (!(THEMES as readonly string[]).includes(t)) return;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* blocked storage */
  }
  applyTheme(t);
  for (const l of listeners) l();
}

export function applyTheme(t: ThemeId = getTheme()): void {
  document.documentElement.dataset.theme = t;
}

/** The theme now showing (the page's data-theme, else the stored choice). */
function currentTheme(): ThemeId {
  const shown = typeof document === 'undefined' ? undefined : document.documentElement.dataset.theme;
  return (THEMES as readonly string[]).includes(shown ?? '') ? (shown as ThemeId) : getTheme();
}

/** Called after every setTheme (a canvas re-reads its piece colours here). Returns the unsubscribe. */
export function subscribeTheme(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The current theme id; re-renders on setTheme. */
export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribeTheme, currentTheme, () => DEFAULT_THEME);
}

/** A CSS custom property's current value (canvas renderers read piece colours this way, per theme). */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
