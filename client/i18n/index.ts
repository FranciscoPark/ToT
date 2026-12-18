import { useCallback, useSyncExternalStore } from 'react';
import { common as enCommon } from './en/common.ts';
import { hud as enHud } from './en/hud.ts';
import { lobby as enLobby } from './en/lobby.ts';
import { play as enPlay } from './en/play.ts';
import { common as koCommon } from './ko/common.ts';
import { hud as koHud } from './ko/hud.ts';
import { lobby as koLobby } from './ko/lobby.ts';
import { play as koPlay } from './ko/play.ts';

/*
 * A small i18n layer: one flat dictionary per language, split into one file per lane (i18n/<lang>/<lane>.ts) so
 * lanes never edit the same file. `{name}` placeholders. Korean is the default; English second. The server and the
 * engine never produce player-facing text, only codes; every sentence is looked up here.
 */

export type Lang = 'ko' | 'en';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'ko', label: '한국어' },
  { id: 'en', label: 'English' },
];

const en = { ...enCommon, ...enLobby, ...enPlay, ...enHud };
const ko: Record<MessageKey, string> = { ...koCommon, ...koLobby, ...koPlay, ...koHud };
export type MessageKey = keyof typeof en;
export type Params = Record<string, string | number>;
const DICTS: Record<Lang, Record<string, string>> = { ko, en };
const KEY = 'tot.lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ko' || saved === 'en') return saved;
  } catch {
    /* blocked storage */
  }
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
  return q === 'en' ? 'en' : 'ko';
}

let current: Lang = typeof window === 'undefined' ? 'ko' : detect();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* blocked storage */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  for (const l of listeners) l();
}

/**
 * Look a key up (Korean falls back to English, then to the key), fill in `{params}`.
 * Plurals: `{n|player|players}` picks the first form when n is 1, the second otherwise (English only; Korean has no plural).
 */
export function translate(lang: Lang, key: string, params?: Params): string {
  let text = DICTS[lang][key] ?? DICTS.en[key] ?? key;
  if (params) {
    text = text.replace(/\{(\w+)\|([^|}]*)\|([^}]*)\}/g, (m, name, one, other) => (params[name] === undefined ? m : Number(params[name]) === 1 ? one : other));
    text = text.replace(/\{(\w+)\}/g, (m, name) => (params[name] === undefined ? m : String(params[name])));
  }
  return text;
}

export type T = (key: MessageKey, params?: Params) => string;

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** The current language and a bound translate function; re-renders on change. */
export function useI18n(): { lang: Lang; t: T; setLang: (l: Lang) => void } {
  const lang = useSyncExternalStore(subscribe, getLang, getLang);
  const t = useCallback<T>((key, params) => translate(lang, key, params), [lang]);
  return { lang, t, setLang };
}

/** Translate outside React (current language). */
export const tr: T = (key, params) => translate(current, key, params);

/** Server error codes as text (codes may be new: unknown ones fall back to a generic message). */
export function errorText(t: T, code: string): string {
  const key = `error.${code}` as MessageKey;
  return key in en ? t(key) : t('error.badMessage');
}

if (typeof document !== 'undefined') document.documentElement.lang = current;
