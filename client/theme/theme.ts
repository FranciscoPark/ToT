/*
 * Colour themes: ids, the stored choice, and applying it. The tokens themselves live in tokens.css under
 * [data-theme='<id>']; index.html applies the stored theme before the first paint with the same key and ids.
 */

export const THEMES = ['night', 'paper', 'neon'] as const;
export type ThemeId = (typeof THEMES)[number];
export const DEFAULT_THEME: ThemeId = 'night';
const KEY = 'tot.theme';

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
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* blocked storage */
  }
  applyTheme(t);
}

export function applyTheme(t: ThemeId = getTheme()): void {
  document.documentElement.dataset.theme = t;
}

/** A CSS custom property's current value (canvas renderers read piece colours this way, per theme). */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
