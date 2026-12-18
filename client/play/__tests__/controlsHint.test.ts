import { describe, expect, it } from 'vitest';
import { translate } from '../../i18n/index.ts';
import { DEFAULT_HANDLING } from '../../settings/handling.ts';
import { controlsHint } from '../controlsHint.ts';

const ko = (key: string, params?: Record<string, string | number>) => translate('ko', key, params);
const en = (key: string, params?: Record<string, string | number>) => translate('en', key, params);
const keys = DEFAULT_HANDLING.keys;

describe('controlsHint', () => {
  it('practice, default keys: movement, hold, mute, restart and home', () => {
    expect(controlsHint(keys, { mode: 'practice' }, ko)).toBe(
      '← → 이동 · ↓ 소프트 드롭 · Space 하드 드롭 · ↑/X 회전 · Z 반대 회전 · C 홀드 · M 음소거 · R 다시 시작 · Esc 홈으로',
    );
  });

  it('follows rebound keys, several keys per action joined with a slash', () => {
    const rebound = { ...keys, hold: ['KeyV'], left: ['KeyA'], right: ['KeyD', 'Semicolon'], hardDrop: ['ArrowUp'] };
    const text = controlsHint(rebound, { mode: 'practice' }, ko);
    expect(text).toContain('A D/; 이동');
    expect(text).toContain('V 홀드');
    expect(text).toContain('↑ 하드 드롭');
    expect(text).not.toContain('C 홀드');
  });

  it('versus: target keys only for the modes the room allows', () => {
    const all = controlsHint(keys, { mode: 'versus', allowed: ['random', 'retaliate', 'manual'] }, ko);
    expect(all).toContain('1–5 상대 고르기 · 0 무작위 · 9 반격');
    expect(all).not.toContain('음소거');
    const manualOnly = controlsHint(keys, { mode: 'versus', allowed: ['manual'] }, ko);
    expect(manualOnly).toContain('1–5 상대 고르기');
    expect(manualOnly).not.toMatch(/무작위|반격/);
    const randomRetaliate = controlsHint(keys, { mode: 'versus', allowed: ['random', 'retaliate'] }, ko);
    expect(randomRetaliate).toContain('0 무작위 · 9 반격');
    expect(randomRetaliate).not.toContain('상대 고르기');
    expect(controlsHint(keys, { mode: 'versus', allowed: [] }, ko)).not.toMatch(/[019]/);
  });

  it('works in English too', () => {
    expect(controlsHint(keys, { mode: 'versus', allowed: ['manual', 'retaliate'] }, en)).toBe(
      '← → move · ↓ soft drop · Space hard drop · ↑/X rotate · Z rotate back · C hold · 1–5 pick a target · 9 retaliate',
    );
  });
});
