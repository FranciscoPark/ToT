import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, NO_HANDICAP, type PlayerView, type RoomView } from '../../../shared/index.ts';
import { canStart, handicapLabel, matchMinutes, checkCode, checkName, errorField, missingReady, rematchAsked, startNowCount, readyHintKey, startHint, watcherCount, normalizeCode, seatSlots, toggleTargeting } from '../forms.ts';

const player = (id: string, seat: number, ready: boolean): PlayerView => ({
  id,
  name: id,
  seat,
  ready,
  connected: true,
  alive: false,
  waiting: false,
  wins: 0,
  handicap: NO_HANDICAP,
  targetMode: 'random',
  manualTarget: null,
});
const room = (players: PlayerView[], phase: RoomView['phase'] = 'lobby'): RoomView => ({
  code: 'ABCD',
  phase,
  hostId: 'a',
  settings: DEFAULT_SETTINGS,
  players,
  spectators: [],
  round: 0,
  phaseEndsAt: null,
});

describe('nickname', () => {
  it('trims and squeezes spaces', () => expect(checkName('  Mi   ra ')).toEqual({ ok: true, name: 'Mi ra' }));
  it('rejects empty and whitespace-only', () => {
    expect(checkName('')).toEqual({ ok: false, reason: 'empty' });
    expect(checkName('   ')).toEqual({ ok: false, reason: 'empty' });
  });
  it('allows exactly 12 characters, counting Korean syllables as one', () => {
    expect(checkName('가나다라마바사아자차카타').ok).toBe(true);
    expect(checkName('abcdefghijkl').ok).toBe(true);
    expect(checkName('abcdefghijklm')).toEqual({ ok: false, reason: 'tooLong' });
  });
  it('rejects control characters', () => expect(checkName('a\u0007b')).toEqual({ ok: false, reason: 'invalid' }));
});

describe('room code', () => {
  it('upper-cases and keeps 4 characters', () => expect(normalizeCode('k7qm9x')).toBe('K7QM'));
  it('drops punctuation', () => expect(normalizeCode(' k7-q m')).toBe('K7QM'));
  it('pulls the code out of a pasted invite link', () => {
    expect(normalizeCode('http://192.168.0.5:5173/r/k7qm')).toBe('K7QM');
    expect(normalizeCode('http://localhost:5173/r/K7QM/')).toBe('K7QM');
  });
  it('checks against the alphabet (no 0 O 1 I L)', () => {
    expect(checkCode('k7qm')).toEqual({ ok: true, code: 'K7QM' });
    expect(checkCode('')).toEqual({ ok: false, reason: 'empty' });
    expect(checkCode('K7Q')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkCode('K7Q0')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkCode('ILO1')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('server errors map to fields', () => {
  it('routes them', () => {
    expect(errorField('nameTaken')).toBe('name');
    expect(errorField('nameInvalid')).toBe('name');
    expect(errorField('roomNotFound')).toBe('code');
    expect(errorField('roomFull')).toBe('form');
    expect(errorField('badVersion')).toBe('form');
  });
});

describe('start gating', () => {
  const two = [player('a', 0, true), player('b', 1, true)];
  it('needs two ready players', () => {
    expect(canStart(room([player('a', 0, true), player('b', 1, false)]), 'a')).toBe(false);
    expect(canStart(room(two), 'a')).toBe(true);
    expect(missingReady(room([player('a', 0, true)]))).toBe(1);
    expect(missingReady(room([player('a', 0, false)]))).toBe(2);
    expect(missingReady(room(two))).toBe(0);
  });
  it('only the host, only in the lobby', () => {
    expect(canStart(room(two), 'b')).toBe(false);
    expect(canStart(room(two, 'playing'), 'a')).toBe(false);
    expect(canStart(room(two), undefined)).toBe(false);
  });
});

describe('match length guide', () => {
  it('grows with the win count and is a plain range', () => {
    let prev = 0;
    for (const w of [1, 2, 3, 4, 5]) {
      const [lo, hi] = matchMinutes(w);
      expect(lo).toBeGreaterThan(0);
      expect(hi).toBeGreaterThan(lo);
      expect(lo).toBeGreaterThanOrEqual(prev);
      prev = lo;
    }
  });
  it('3 wins: about 9 to 14 minutes (docs/BALANCE.md 7.3)', () => expect(matchMinutes(3)).toEqual([9, 14]));
  it('out-of-range counts are clamped', () => {
    expect(matchMinutes(0)).toEqual(matchMinutes(1));
    expect(matchMinutes(9)).toEqual(matchMinutes(5));
  });
  it('handicap steps print as percentages', () => {
    expect([1, 0.75, 0.5].map(handicapLabel)).toEqual(['100%', '75%', '50%']);
  });
});

describe('seats', () => {
  it('places players by seat number with empty slots between', () => {
    const slots = seatSlots(room([player('a', 0, false), player('c', 2, false)]));
    expect(slots).toHaveLength(6);
    expect(slots.map((s) => s?.id ?? null)).toEqual(['a', null, 'c', null, null, null]);
  });
});

describe('targeting toggles', () => {
  const all = ['random', 'retaliate', 'manual'] as const;
  it('adds and removes in canonical order', () => {
    expect(toggleTargeting(['random', 'manual'], 'retaliate', all)).toEqual(['random', 'retaliate', 'manual']);
    expect(toggleTargeting(['random', 'retaliate', 'manual'], 'random', all)).toEqual(['retaliate', 'manual']);
  });
  it('never switches the last mode off', () => expect(toggleTargeting(['manual'], 'manual', all)).toEqual(['manual']));
});

describe('ready hints', () => {
  const mix = [player('a', 0, true), player('b', 1, true), player('c', 2, false), player('d', 3, false)];
  it('a seated player who is not ready is told they will watch; a ready one is not', () => {
    expect(readyHintKey({ ready: false })).toBe('room.readyHint');
    expect(readyHintKey({ ready: true })).toBeNull();
    expect(readyHintKey(undefined)).toBeNull();
  });
  it('counts the seated players who are not ready', () => {
    expect(watcherCount(room(mix))).toBe(2);
    expect(watcherCount(room([player('a', 0, true), player('b', 1, true)]))).toBe(0);
  });
  it('the host hears how many will watch, only once the match can start', () => {
    expect(startHint(room(mix), 'a')).toEqual({ key: 'room.canStartWatchers', n: 2 });
    expect(startHint(room([player('a', 0, true), player('b', 1, true)]), 'a')).toEqual({ key: 'room.canStart' });
    expect(startHint(room([player('a', 0, true), player('b', 1, false)]), 'a')).toEqual({ key: 'room.needReady', n: 1 });
  });
  it('a guest only waits for the host', () => {
    expect(startHint(room(mix), 'c')).toEqual({ key: 'room.waitHost' });
  });
});

describe('results: who the host starts with', () => {
  const off = (id: string, seat: number, ready: boolean): PlayerView => ({ ...player(id, seat, ready), connected: false });
  it('counts only ready players who are connected', () => {
    expect(rematchAsked(room([player('a', 0, true), off('b', 1, true), player('c', 2, false)], 'matchEnd'))).toBe(1);
  });
  it('start now counts the host who has not asked yet', () => {
    expect(startNowCount(room([player('a', 0, false), player('b', 1, true)], 'matchEnd'), 'a')).toBe(2);
    expect(startNowCount(room([player('a', 0, true), player('b', 1, true)], 'matchEnd'), 'a')).toBe(2);
    expect(startNowCount(room([player('a', 0, false), off('b', 1, true)], 'matchEnd'), 'a')).toBe(1);
  });
});
