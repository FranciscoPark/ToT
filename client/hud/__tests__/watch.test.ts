import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { tr } from '../../i18n/index.ts';
import { initialState, reduce, store, type ClientState } from '../../store/store.ts';
import { WatchBody, WatchLayer } from '../WatchView.tsx';
import { RoundOverlay } from '../RoundOverlay.tsx';
import { opponents, outThisRound, watchOrder } from '../model.ts';
import { applyScenario, emitTo, scenario, type ScenarioOptions } from '../preview/fixtures.ts';

const NOW = 1_000_000;
function stateOf(o: ScenarioOptions): ClientState {
  let s = initialState();
  for (const m of scenario({ now: NOW, ...o }).msgs) s = reduce(s, m, NOW);
  return s;
}
const asOut = (s: ClientState) => ({ room: s.room, me: s.me, places: s.places, local: s.local });

describe('watching state', () => {
  it('I am out while a round runs or its result shows, not before, not for others, not as a spectator', () => {
    expect(outThisRound(asOut(stateOf({ players: 6, out: { p1: 6 } })))).toBe(true);
    expect(outThisRound(asOut(stateOf({ players: 6, out: { p1: 6 }, phase: 'roundEnd' })))).toBe(true);
    expect(outThisRound(asOut(stateOf({ players: 6 })))).toBe(false);
    expect(outThisRound(asOut(stateOf({ players: 6, out: { p3: 5 } })))).toBe(false);
    expect(outThisRound(asOut(stateOf({ players: 6, spectator: true, out: { p3: 5 } })))).toBe(false);
  });
  it('a topped-out own board counts before the server place arrives', () => {
    const s = stateOf({ players: 4 });
    expect(outThisRound({ ...asOut(s), local: { ...s.local, dead: true } })).toBe(true);
  });
  it('the next round (start message) clears it: back to playing', () => {
    let s = stateOf({ players: 6, out: { p1: 6 } });
    expect(outThisRound(asOut(s))).toBe(true);
    s = reduce(s, { t: 'room', room: { ...s.room!, phase: 'countdown' } }, NOW);
    expect(outThisRound(asOut(s))).toBe(false);
    s = reduce(s, { t: 'start', round: 4, seed: 9, startAt: NOW + 3000, players: s.round!.players, settings: s.round!.settings }, NOW);
    expect(s.places).toEqual({});
    expect(outThisRound({ ...asOut(s), room: { ...s.room!, phase: 'playing' } })).toBe(false);
  });
  it('orders live players first (seat order), then the eliminated by place', () => {
    const s = stateOf({ players: 6, out: { p1: 6, p2: 3, p4: 5, p6: 4 } });
    expect(watchOrder(opponents(s)).map((o) => o.id)).toEqual(['p3', 'p5', 'p2', 'p6', 'p4']);
  });
});

describe('watching layout (rendered)', () => {
  beforeEach(() => applyScenario(store, scenario({ players: 2 })));
  const body = (o: ScenarioOptions) => {
    const s = stateOf(o);
    return renderToStaticMarkup(createElement(WatchBody, { list: watchOrder(opponents(s)), place: s.places.p1 ?? null, t: tr }));
  };
  it('shows every opponent big, dimmed with rank when out, who aims at whom, and my small card with my rank', () => {
    const h = body({ players: 6, out: { p1: 6, p3: 4 }, targets: { p1: null, p2: 'p4', p3: null, p4: 'p1', p5: 'p4', p6: 'p1' } });
    expect((h.match(/<figure/g) ?? []).length).toBe(6); // 5 opponents + my card
    expect(h).toContain('data-testid="own-card"');
    expect(h).toContain('6위');
    expect(h).toContain('4위'); // p3
    expect(h).toContain('→ 하준'); // p2 (민준) aims at p4 (하준)
    expect(h).toContain('data-targets-me="true"');
    expect(h.indexOf('spec-서연')).toBeGreaterThan(h.indexOf('spec-하준')); // eliminated p3 after live p4
  });
  it('works for 2 players (one opponent) up to 6', () => {
    for (const n of [2, 3, 4, 5, 6]) expect((body({ players: n, out: { p1: n }, phase: 'playing' }).match(/<figure/g) ?? []).length).toBe(n);
  });
  it('the KO beat shows first (the watching layout needs the timer), and nothing while I am alive', () => {
    applyScenario(store, scenario({ players: 6, out: { p1: 6 } }));
    const first = renderToStaticMarkup(createElement(WatchLayer));
    expect(first).toContain('data-testid="ko-beat"');
    expect(first).toContain('6위');
    expect(first).not.toContain('watch-view');
    applyScenario(store, scenario({ players: 6 }));
    expect(renderToStaticMarkup(createElement(WatchLayer))).toBe('');
    emitTo(store, { t: 'dead', player: 'p1', place: 2, at: NOW });
    expect(renderToStaticMarkup(createElement(RoundOverlay))).toContain('ko-beat');
  });
});
