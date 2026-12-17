import { describe, expect, it } from 'vitest';
import { lobby as en } from '../../i18n/en/lobby.ts';
import { lobby as ko } from '../../i18n/ko/lobby.ts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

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
});
