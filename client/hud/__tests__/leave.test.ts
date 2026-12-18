import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { store } from '../../store/store.ts';
import { TopBar } from '../TopBar.tsx';
import { LeaveDialog } from '../LeaveDialog.tsx';
import { blockWhileOpen, escapeOpensLeave, isLeaveOpen, onLeaveOpen, RepeatGate, setLeaveOpen } from '../leave.ts';
import { leaveKind, overlayOf } from '../model.ts';
import { OverlayView } from '../RoundOverlay.tsx';
import { initialState, reduce } from '../../store/store.ts';
import { translate } from '../../i18n/index.ts';
import { applyScenario, scenario, type ScenarioOptions } from '../preview/fixtures.ts';
import type { RoomPhase, ServerMsg } from '../../../shared/index.ts';

function load(o: ScenarioOptions) {
  applyScenario(store, scenario({ ...o, now: Date.now() }));
}
const kindNow = () => {
  const s = store.get();
  return leaveKind({ me: s.me, places: s.places, local: { dead: s.local.dead }, room: s.room, round: s.round });
};
const key = (o: Partial<KeyboardEvent> & { target?: unknown } = {}) =>
  ({ key: 'Escape', repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: null, ...o }) as Parameters<typeof escapeOpensLeave>[0];

afterEach(() => setLeaveOpen(false));

describe('escapeOpensLeave', () => {
  it('a plain Escape opens the dialog when none is open', () => {
    expect(escapeOpensLeave(key(), false)).toBe(true);
  });
  it('not when the dialog is already open (that Escape closes it)', () => {
    expect(escapeOpensLeave(key(), true)).toBe(false);
  });
  it('not for other keys, a held Escape, a modifier, or typing in a field', () => {
    expect(escapeOpensLeave(key({ key: ' ' }), false)).toBe(false);
    expect(escapeOpensLeave(key({ key: 'Enter' }), false)).toBe(false);
    expect(escapeOpensLeave(key({ repeat: true }), false)).toBe(false);
    expect(escapeOpensLeave(key({ ctrlKey: true }), false)).toBe(false);
    expect(escapeOpensLeave(key({ shiftKey: true }), false)).toBe(false);
    expect(escapeOpensLeave(key({ target: { tagName: 'INPUT' } }), false)).toBe(false);
    expect(escapeOpensLeave(key({ target: { tagName: 'BUTTON' } }), false)).toBe(true);
  });
});

describe('leave dialog state', () => {
  it('tells listeners about each change once', () => {
    const fn = vi.fn();
    const off = onLeaveOpen(fn);
    setLeaveOpen(true);
    setLeaveOpen(true);
    setLeaveOpen(false);
    off();
    setLeaveOpen(true);
    expect(fn.mock.calls).toEqual([[true], [false]]);
    expect(isLeaveOpen()).toBe(true);
  });
});

describe('blockWhileOpen', () => {
  const inDialog = { closest: (sel: string) => (sel === '[data-testid="leave-dialog"]' ? {} : null) };
  const outside = { closest: () => null };
  it('cancels game keys aimed at the page (no scrolling behind the dialog)', () => {
    for (const code of ['ArrowDown', 'ArrowLeft', 'Space', 'Enter']) expect(blockWhileOpen(code, outside as never)).toBe(true);
    expect(blockWhileOpen('Space', null)).toBe(true);
  });
  it('lets Space, Enter and Tab reach the dialog buttons; arrows there are still cancelled', () => {
    for (const code of ['Space', 'Enter', 'NumpadEnter', 'Tab']) expect(blockWhileOpen(code, inDialog as never)).toBe(false);
    expect(blockWhileOpen('ArrowDown', inDialog as never)).toBe(true);
  });
});

describe('RepeatGate', () => {
  it('drops nothing until armed', () => {
    expect(new RepeatGate().drop('Space', true)).toBe(false);
  });
  it('after the dialog closes, drops auto-repeats of a key held from before until it is pressed anew', () => {
    const g = new RepeatGate();
    g.arm();
    expect(g.drop('ArrowLeft', true)).toBe(true);
    expect(g.drop('Space', true)).toBe(true);
    expect(g.drop('ArrowLeft', false)).toBe(false); // fresh press
    expect(g.drop('ArrowLeft', true)).toBe(false); // its own repeats count again
    expect(g.drop('Space', true)).toBe(true);
    g.arm(); // closed again: start over
    expect(g.drop('ArrowLeft', true)).toBe(true);
  });
});

describe('leaveKind', () => {
  it('a player alive in the round (countdown or playing): the round is lost', () => {
    for (const phase of ['countdown', 'playing'] as RoomPhase[]) {
      load({ players: 3, phase });
      expect(kindNow()).toBe('round');
    }
  });
  it('already out, or between rounds: only the seat goes', () => {
    load({ players: 3, out: { p1: 3 } });
    expect(kindNow()).toBe('match');
    load({ players: 3, phase: 'roundEnd' });
    expect(kindNow()).toBe('match');
    load({ players: 3 });
    store.setLocal({ dead: true });
    expect(kindNow()).toBe('match');
    store.setLocal({ dead: false });
  });
  it('a spectator only stops watching', () => {
    load({ players: 3, spectator: true });
    expect(kindNow()).toBe('watch');
  });
});

describe('leave UI (rendered)', () => {
  it('the top bar has the leave button, for players and spectators', () => {
    load({ players: 3 });
    expect(renderToStaticMarkup(createElement(TopBar))).toContain('data-testid="leave-open"');
    load({ players: 3, spectator: true });
    expect(renderToStaticMarkup(createElement(TopBar))).toContain('data-testid="leave-open"');
  });
  it('the dialog shows only while open', () => {
    load({ players: 3 });
    expect(renderToStaticMarkup(createElement(LeaveDialog))).toBe('');
    setLeaveOpen(true);
    const h = renderToStaticMarkup(createElement(LeaveDialog));
    expect(h).toContain('role="dialog"');
    expect(h).toContain('매치에서 나갈까요?');
    expect(h).toContain('이번 라운드는 탈락으로 처리돼요.');
    expect(h).toContain('계속하기');
    expect(h).toContain('나가기');
  });
  it('no "out of this round" sentence for a spectator', () => {
    load({ players: 3, spectator: true });
    setLeaveOpen(true);
    const h = renderToStaticMarkup(createElement(LeaveDialog));
    expect(h).toContain('관전을 그만두고 나갈까요?');
    expect(h).not.toContain('탈락');
  });
});

describe('a player who left mid-round, in the round results', () => {
  const ident = (ms: number) => ms;
  it('keeps the name from the round start (the room view no longer has it)', () => {
    load({ players: 3 });
    const s0 = store.get();
    const msgs: ServerMsg[] = [
      { t: 'dead', player: 'p3', place: 3, at: 5000 },
      { t: 'room', room: { ...s0.room!, players: s0.room!.players.filter((p) => p.id !== 'p3') } },
      {
        t: 'roundEnd',
        round: 3,
        winner: 'p1',
        standings: [
          { player: 'p1', place: 1, sent: 4, survivedMs: 9000 },
          { player: 'p2', place: 2, sent: 2, survivedMs: 8000 },
          { player: 'p3', place: 3, sent: 0, survivedMs: 5000 },
        ],
        wins: { p1: 1, p2: 0 },
        matchOver: false,
        nextAt: Date.now() + 4000,
      },
      { t: 'room', room: { ...s0.room!, phase: 'roundEnd', players: s0.room!.players.filter((p) => p.id !== 'p3') } },
    ];
    let s = s0;
    for (const m of msgs) s = reduce(s, m);
    const o = overlayOf(s, Date.now(), ident);
    expect(o.kind).toBe('round');
    if (o.kind !== 'round') return;
    expect(o.rows.map((r) => r.name)).toEqual(['나', '민준', '서연']);
  });
  it('a name never learnt shows as "(나감)" / "(left)", not "?"', () => {
    let s = initialState();
    const room = { code: 'K7M2', phase: 'roundEnd' as const, hostId: 'a', settings: store.get().room!.settings, players: [], spectators: [], round: 1, phaseEndsAt: null };
    s = reduce(s, { t: 'welcome', you: 'a', token: 't', spectator: false, room: { ...room, players: store.get().room!.players.slice(0, 1).map((p) => ({ ...p, id: 'a' })) }, serverNow: 0, lanUrls: [], resumed: false, ack: 0 });
    s = reduce(s, { t: 'start', round: 1, seed: 1, startAt: 0, players: ['a', 'x'], settings: room.settings });
    s = reduce(s, { t: 'roundEnd', round: 1, winner: 'a', standings: [{ player: 'a', place: 1, sent: 0, survivedMs: 1 }, { player: 'x', place: 2, sent: 0, survivedMs: 1 }], wins: { a: 1 }, matchOver: false, nextAt: Date.now() + 4000 });
    const o = overlayOf(s, Date.now(), ident);
    if (o.kind !== 'round') throw new Error(o.kind);
    expect(o.rows[1].name).toBeNull();
    const ko = renderToStaticMarkup(createElement(OverlayView, { o, t: (k, v) => translate('ko', k, v) }));
    expect(ko).toContain('(나감)');
    expect(ko).not.toContain('>?<');
    expect(renderToStaticMarkup(createElement(OverlayView, { o, t: (k, v) => translate('en', k, v) }))).toContain('(left)');
  });
});
