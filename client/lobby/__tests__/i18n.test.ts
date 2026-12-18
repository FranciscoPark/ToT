import { describe, expect, it } from 'vitest';
import { lobby as en } from '../../i18n/en/lobby.ts';
import { lobby as ko } from '../../i18n/ko/lobby.ts';
import { translate } from '../../i18n/index.ts';

// `{n}` and the plural form `{n|one|other}` both count as the placeholder n.
const placeholders = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?:\|[^}]*)?\}/g)].map((m) => m[1]))].sort();

describe('lobby dictionaries', () => {
  it('ko and en have the same keys', () => {
    expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort());
  });
  it('same placeholders in both languages, no empty strings', () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(ko[k]), k).toEqual(placeholders(en[k]));
      expect(ko[k].length, k).toBeGreaterThan(0);
    }
  });
  it('never uses the forbidden name', () => {
    for (const v of [...Object.values(en), ...Object.values(ko)]) expect(v.toLowerCase()).not.toContain('tetris');
  });
  it('English picks singular or plural from n; Korean has no plural', () => {
    expect(translate('en', 'room.canStartWatchers', { n: 1 })).toBe('1 player who is not ready will watch this match.');
    expect(translate('en', 'room.canStartWatchers', { n: 2 })).toBe('2 players who are not ready will watch this match.');
    expect(translate('en', 'room.needReady', { n: 1 })).toBe('Waiting for 1 more ready player to start.');
    expect(translate('en', 'room.needReady', { n: 3 })).toBe('Waiting for 3 more ready players to start.');
    expect(translate('en', 'hud.lines', { n: 1 })).toBe('1 line');
    expect(translate('en', 'hud.garbage', { n: 4 })).toBe('Incoming garbage: 4 lines');
    expect(translate('en', 'room.wins.estimate', { n: 1, lo: 3, hi: 5 })).toContain('for 1 win:');
    expect(translate('ko', 'room.canStartWatchers', { n: 1 })).toBe(translate('ko', 'room.canStartWatchers', { n: 2 }).replace('2', '1'));
  });
  it('no English string leaves a "(s)" form behind', () => {
    for (const v of Object.values(en)) expect(v).not.toMatch(/\w\(s\)|\w\(es\)/);
  });
});
