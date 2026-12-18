import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_HANDLING, loadHandling, saveHandling } from '../../settings/handling.ts';
import { clampSound, DEFAULT_SOUND, effectiveVolume, loadSound, saveSound } from '../../settings/sound.ts';
import { bindKey, clampHandling, isReservedKey, keyLabel, MAX_KEYS_PER_ACTION, RANGES, resetHandling, resetKeys, setNumber, unbindKey } from '../handlingForm.ts';
import { loadName, saveName } from '../prefs.ts';
import type { ServerMsg } from '../../../shared/index.ts';
import { addRound, getTally, resetTally, tallyOn, type Tally } from '../tally.ts';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('settings persistence', () => {
  const g = globalThis as { localStorage?: Storage };
  beforeEach(() => {
    g.localStorage = memoryStorage();
  });
  afterEach(() => {
    delete g.localStorage;
  });

  it('handling round-trips through localStorage', () => {
    expect(loadHandling()).toEqual(DEFAULT_HANDLING);
    const h = setNumber(loadHandling(), 'dasMs', 120);
    const bound = bindKey({ ...h, keys: { ...h.keys, hold: ['KeyC'] } }, 'hold', 'ShiftLeft');
    if (!bound.ok) throw new Error('bind failed');
    saveHandling(bound.handling);
    const back = loadHandling();
    expect(back.dasMs).toBe(120);
    expect(back.keys.hold).toEqual(['KeyC', 'ShiftLeft']);
    expect(back.keys.left).toEqual(DEFAULT_HANDLING.keys.left);
  });

  it('saved bindings with reserved keys are cleaned on load', () => {
    g.localStorage!.setItem(
      'tot.handling',
      JSON.stringify({ dasMs: 120, keys: { hold: ['KeyM'], cw: ['Digit9', 'KeyX'], left: ['Digit0', 'Escape'] } }),
    );
    const h = loadHandling();
    expect(h.keys.hold).toEqual(DEFAULT_HANDLING.keys.hold);
    expect(h.keys.cw).toEqual(['KeyX']);
    expect(h.keys.left).toEqual(DEFAULT_HANDLING.keys.left);
    expect(h.dasMs).toBe(120);
  });

  it('a default key another action already holds is not handed out twice on load', () => {
    g.localStorage!.setItem('tot.handling', JSON.stringify({ keys: { hold: ['KeyM'], cw: ['KeyC'] } }));
    const h = loadHandling();
    const all = Object.values(h.keys).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(h.keys).toEqual(DEFAULT_HANDLING.keys);
  });

  it('a corrupt stored value falls back to defaults', () => {
    g.localStorage!.setItem('tot.handling', '{nope');
    expect(loadHandling()).toEqual(DEFAULT_HANDLING);
    g.localStorage!.setItem('tot.sound', '[1');
    expect(loadSound()).toEqual(DEFAULT_SOUND);
  });

  it('sound is clamped and persisted', () => {
    saveSound({ volume: 3, muted: true });
    expect(loadSound()).toEqual({ volume: 1, muted: true });
    expect(clampSound({ volume: -1 })).toEqual({ volume: 0, muted: false });
    expect(clampSound({ volume: NaN }).volume).toBe(DEFAULT_SOUND.volume);
    expect(effectiveVolume({ volume: 0.8, muted: true })).toBe(0);
    expect(effectiveVolume({ volume: 0.8, muted: false })).toBe(0.8);
  });

  it('the nickname is remembered and cut to 12 characters', () => {
    expect(loadName()).toBe('');
    saveName('미라');
    expect(loadName()).toBe('미라');
    g.localStorage!.setItem('tot.name', 'x'.repeat(40));
    expect(loadName()).toHaveLength(12);
  });

  it('storage that throws or is missing is survived', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadSound(broken)).toEqual(DEFAULT_SOUND);
    expect(() => saveSound(DEFAULT_SOUND, broken)).not.toThrow();
    expect(loadName(broken)).toBe('');
    expect(loadName(null)).toBe('');
  });
});

describe('handling ranges', () => {
  it('clamps DAS, ARR and SDF into range', () => {
    const h = clampHandling({ ...DEFAULT_HANDLING, dasMs: 5, arrMs: 900, sdf: 1000 });
    expect(h.dasMs).toBe(RANGES.dasMs.min);
    expect(h.arrMs).toBe(RANGES.arrMs.max);
    expect(h.sdf).toBe(RANGES.sdf.max);
  });
  it('allows ARR 0 (instant)', () => expect(setNumber(DEFAULT_HANDLING, 'arrMs', 0).arrMs).toBe(0));
  it('garbage input falls back to the default', () => expect(setNumber(DEFAULT_HANDLING, 'dasMs', 'abc').dasMs).toBe(DEFAULT_HANDLING.dasMs));
});

describe('key binding', () => {
  it('adds a key to an action', () => {
    const r = bindKey(DEFAULT_HANDLING, 'hold', 'ShiftLeft');
    expect(r.ok && r.handling.keys.hold).toEqual(['KeyC', 'ShiftLeft']);
  });
  it('a key another action has besides others moves over', () => {
    const r = bindKey(DEFAULT_HANDLING, 'hold', 'KeyX');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.stolenFrom).toBe('cw');
    expect(r.handling.keys.hold).toEqual(['KeyC', 'KeyX']);
    expect(r.handling.keys.cw).toEqual(['ArrowUp']);
    const all = Object.values(r.handling.keys).flat();
    expect(new Set(all).size).toBe(all.length);
  });
  it('the only key of another action is not taken away', () => {
    expect(bindKey(DEFAULT_HANDLING, 'hold', 'ArrowLeft')).toMatchObject({ ok: false, reason: 'taken', owner: 'left' });
  });
  it('refuses Escape and the target keys 1-5', () => {
    for (const code of ['Escape', 'Digit1', 'Digit5']) {
      expect(isReservedKey(code)).toBe(true);
      expect(bindKey(DEFAULT_HANDLING, 'hold', code)).toMatchObject({ ok: false, reason: 'reserved' });
    }
  });
  it('refuses M (mute) and 0/9 (target mode)', () => {
    for (const code of ['KeyM', 'Digit0', 'Digit9']) {
      expect(isReservedKey(code)).toBe(true);
      expect(bindKey(DEFAULT_HANDLING, 'hold', code)).toMatchObject({ ok: false, reason: 'reserved' });
    }
  });
  it('caps keys per action', () => {
    let h = DEFAULT_HANDLING;
    for (const c of ['KeyA', 'KeyB', 'KeyD']) {
      const r = bindKey(h, 'cw', c);
      if (r.ok) h = r.handling;
    }
    expect(h.keys.cw).toHaveLength(MAX_KEYS_PER_ACTION);
    expect(bindKey(h, 'cw', 'KeyQ')).toMatchObject({ ok: false, reason: 'full' });
  });
  it('rebinding the same key is a no-op', () => {
    const r = bindKey(DEFAULT_HANDLING, 'hold', 'KeyC');
    expect(r).toMatchObject({ ok: true, stolenFrom: null });
  });
  it('the last key of an action cannot be removed', () => {
    expect(unbindKey(DEFAULT_HANDLING, 'hold', 'KeyC').keys.hold).toEqual(['KeyC']);
    expect(unbindKey(DEFAULT_HANDLING, 'cw', 'KeyX').keys.cw).toEqual(['ArrowUp']);
  });
  it('resets', () => {
    const changed = { ...DEFAULT_HANDLING, dasMs: 100, keys: { ...DEFAULT_HANDLING.keys, hold: ['KeyV'] } };
    expect(resetKeys(changed).keys).toEqual(DEFAULT_HANDLING.keys);
    expect(resetKeys(changed).dasMs).toBe(100);
    expect(resetHandling()).toEqual(DEFAULT_HANDLING);
  });
  it('labels keys for humans', () => {
    expect(keyLabel('ArrowLeft')).toBe('←');
    expect(keyLabel('KeyX')).toBe('X');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('ShiftLeft')).toBe('Shift Left');
  });
});

describe('match tally', () => {
  it('sums lines sent over rounds', () => {
    let t: Tally = { sent: {}, places: {}, rounds: 0 };
    t = addRound(t, [{ player: 'a', place: 1, sent: 5, survivedMs: 1 }, { player: 'b', place: 2, sent: 2, survivedMs: 1 }]);
    t = addRound(t, [{ player: 'a', place: 2, sent: 1, survivedMs: 1 }, { player: 'b', place: 1, sent: 7, survivedMs: 1 }]);
    expect(t).toEqual({ sent: { a: 6, b: 9 }, places: { a: [1, 2], b: [2, 1] }, rounds: 2 });
  });

  it('a rematch without a lobby pass starts a fresh tally that keeps every round of the new match', () => {
    const handlers = new Map<string, ((m: ServerMsg) => void)[]>();
    const conn = { on: (t: string, fn: (m: ServerMsg) => void) => (handlers.set(t, [...(handlers.get(t) ?? []), fn]), () => {}) };
    const emit = (m: ServerMsg) => handlers.get(m.t)?.forEach((fn) => fn(m));
    const start = (round: number): ServerMsg => ({ t: 'start', round, seed: 1, startAt: 0, players: ['a', 'b'], settings: {} as never });
    const end = (round: number, aSent: number, bSent: number): ServerMsg => ({
      t: 'roundEnd',
      round,
      winner: 'a',
      standings: [{ player: 'a', place: 1, sent: aSent, survivedMs: 1 }, { player: 'b', place: 2, sent: bSent, survivedMs: 1 }],
      wins: {},
      matchOver: false,
      nextAt: null,
    });
    resetTally();
    tallyOn(conn as never);
    emit(start(1));
    emit(end(1, 4, 1));
    emit(start(2));
    emit(end(2, 3, 2));
    emit({ t: 'matchEnd', winner: 'a', wins: {} });
    expect(getTally().sent).toEqual({ a: 7, b: 3 });
    // Rematch: matchEnd -> start, no lobby room message. Round ids carry on (3, 4).
    emit(start(3));
    expect(getTally().rounds).toBe(0);
    emit(end(3, 2, 5));
    emit(end(3, 2, 5)); // the same result again (resent after a reconnect) counts once
    emit(start(4));
    emit(end(4, 1, 1));
    expect(getTally()).toEqual({ sent: { a: 3, b: 6 }, places: { a: [1, 1], b: [2, 2] }, rounds: 2 });
    resetTally();
  });
});
