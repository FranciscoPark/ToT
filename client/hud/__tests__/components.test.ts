import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '../../store/store.ts';
import { GarbageMeter } from '../GarbageMeter.tsx';
import { OpponentCard, OpponentRail } from '../OpponentRail.tsx';
import { OverlayView, RoundOverlay } from '../RoundOverlay.tsx';
import { SpectatorView } from '../SpectatorView.tsx';
import { TopBar } from '../TopBar.tsx';
import { overlayOf } from '../model.ts';
import { applyScenario, scenario, type ScenarioOptions } from '../preview/fixtures.ts';
import { tr, translate } from '../../i18n/index.ts';

// The components read the app's one store, so each case loads a fake state into it through its real reducer.
function load(o: ScenarioOptions) {
  applyScenario(store, scenario({ ...o, now: Date.now() }));
}
const rail = (side: 'left' | 'right') => renderToStaticMarkup(createElement(OpponentRail, { side }));
const count = (s: string, needle: string) => s.split(needle).length - 1;

beforeEach(() => load({ players: 2 }));

describe('opponent rails (rendered)', () => {
  it('2 players: 1 card, 3 players: 2 cards, 6 players: 2 + 3', () => {
    load({ players: 2 });
    expect(count(rail('left'), 'class="opp"')).toBe(1);
    expect(count(rail('right'), 'class="opp"')).toBe(0);
    load({ players: 3 });
    expect(count(rail('left'), 'class="opp"')).toBe(2);
    load({ players: 6 });
    expect(count(rail('left'), 'class="opp"')).toBe(2);
    expect(count(rail('right'), 'class="opp"')).toBe(3);
  });
  it('shows nickname, wins, key number, outline flag and arrow', () => {
    load({ players: 4, targets: { p1: 'p3', p2: 'p1', p3: 'p1', p4: 'p1' } });
    const left = rail('left');
    expect(left).toContain('민준');
    expect(left).toContain('1승'); // p2 has 1 win
    expect(left).toContain('<kbd class="opp-key">1</kbd>');
    expect(left).toContain('data-testid="opp-서연" data-target="true"');
    expect(count(left, 'data-testid="arrow"')).toBe(2); // p2 and p3 aim at me
    expect(count(rail('right'), 'data-testid="arrow"')).toBe(1);
  });
  it('eliminated opponent is dimmed and shows its rank', () => {
    load({ players: 3, out: { p3: 3 } });
    const left = rail('left');
    expect(left).toContain('data-out="true"');
    expect(left).toContain('KO');
    expect(left).toContain('3위');
  });
  it('spectator has no rails', () => {
    load({ players: 4, spectator: true });
    expect(count(rail('left'), 'class="opp"')).toBe(0);
    expect(count(rail('right'), 'class="opp"')).toBe(0);
  });
});

describe('spectator view', () => {
  it('draws every board and no own board, with aim labels and ranks', () => {
    load({ players: 6, spectator: true, out: { p6: 6 }, targets: { p1: 'p2', p2: 'p3', p3: 'p1', p4: 'p1', p5: 'p1', p6: null } });
    const v = renderToStaticMarkup(createElement(SpectatorView));
    expect(count(v, '<figure')).toBe(6);
    expect(v).toContain('→ 민준');
    expect(v).toContain('6위');
    expect(v).toContain('data-testid="spectator-view"');
  });
});

describe('garbage meter', () => {
  const meter = (pending: number) => {
    store.setLocal({ pending });
    return renderToStaticMarkup(createElement(GarbageMeter));
  };
  it('is calm at 8 and red at 9, with the number', () => {
    expect(meter(8)).toContain('data-danger="false"');
    const m = meter(9);
    expect(m).toContain('data-danger="true"');
    expect(m).toContain('aria-valuenow="9"');
    expect(meter(0)).toContain('aria-valuenow="0"');
  });
});

describe('garbage meter ticks, number and danger', () => {
  const wrap = (pending: number) => {
    store.setLocal({ pending });
    return renderToStaticMarkup(createElement(GarbageMeter));
  };
  it('has a tick layer, a fill of one row per line and the number at the top of the fill', () => {
    const h = wrap(5);
    expect(h).toContain('class="gm-ticks"');
    expect(h).toContain('--fill:0.25'); // 5 of the 20 visible rows
    expect(h).toContain('<span class="gm-n">5</span>');
    expect(h).not.toContain('gm-tag');
    expect(wrap(0)).not.toContain('gm-count');
  });
  it('above 8 the danger state adds stripes and a label, not only a colour', () => {
    expect(wrap(8)).not.toContain('gm-stripes');
    const h = wrap(9);
    expect(h).toContain('gm-stripes');
    expect(h).toContain('<span class="gm-tag">위험</span>');
    expect(h).toContain('data-danger="true"');
  });
  it('a hit from an opponent flashes that card (and only with a hit counter)', () => {
    const o = { id: 'p2', name: 'A', wins: 0, hotkey: 1, cells: null, pending: 0, connected: true, place: null, isTarget: false, targetsMe: true, aimsAt: null };
    const on = renderToStaticMarkup(createElement(OpponentCard, { o, t: tr, selectable: true, hitN: 3 }));
    const off = renderToStaticMarkup(createElement(OpponentCard, { o, t: tr, selectable: true }));
    expect(on).toContain('data-testid="opp-hit"');
    expect(on).toContain('data-hit="true"');
    expect(off).not.toContain('opp-hit');
  });
  it('English wins label reads "Wins N"', () => {
    expect(translate('en', 'hud.wins', { n: 0 })).toBe('Wins 0');
    expect(translate('ko', 'hud.wins', { n: 2 })).toBe('2승');
  });
});

describe('top bar (rendered)', () => {
  it('shows code, round, clock, ping, mode switch', () => {
    load({ players: 3, elapsedMs: 65_000, myMode: 'retaliate' });
    const h = renderToStaticMarkup(createElement(TopBar));
    expect(h).toContain('K7M2');
    expect(h).toContain('3라운드');
    expect(h).toContain('1:0'); // 1:05 (+ ticking)
    expect(h).toContain('42ms');
    expect(h).toContain('data-mode="retaliate"');
    expect(h).toMatch(/aria-pressed="true"[^>]*data-mode="retaliate"/);
    expect(h).not.toContain('data-testid="stage"');
  });
  it('shows the sudden-death level after 2:00', () => {
    load({ players: 3, elapsedMs: 155_000 });
    const h = renderToStaticMarkup(createElement(TopBar));
    expect(h).toContain('장기전 2단계');
    expect(h).toContain('2:35');
  });
  it('hides the mode switch when only one mode is allowed and for spectators', () => {
    load({ players: 3, allowed: ['random'] });
    expect(renderToStaticMarkup(createElement(TopBar))).not.toContain('mode-switch');
    load({ players: 3, spectator: true });
    const h = renderToStaticMarkup(createElement(TopBar));
    expect(h).not.toContain('mode-switch');
    expect(h).toContain('관전 중');
  });
  it('badge: reconnecting with seconds left, then lost', () => {
    load({ players: 3, conn: { status: 'reconnecting', rttMs: 40, deadline: Date.now() + 6500 } });
    let h = renderToStaticMarkup(createElement(TopBar));
    expect(h).toContain('data-kind="reconnecting"');
    expect(h).toMatch(/다시 연결 중… [67]초/);
    load({ players: 3, conn: { status: 'lost', rttMs: 0, deadline: null } });
    h = renderToStaticMarkup(createElement(TopBar));
    expect(h).toContain('data-kind="lost"');
    expect(h).toContain('연결이 끊겼습니다');
  });
});

describe('overlays (rendered)', () => {
  const overlay = () => renderToStaticMarkup(createElement(RoundOverlay));
  it('countdown', () => {
    load({ players: 3, phase: 'countdown' });
    expect(overlay()).toContain('data-testid="countdown"');
  });
  it('KO chip for me in the top bar, with my place, only while the round runs', () => {
    const bar = () => renderToStaticMarkup(createElement(TopBar));
    load({ players: 4, out: { p1: 4 } });
    const h = bar();
    expect(h).toContain('data-testid="ko"');
    expect(h).toContain('KO 4위');
    expect(overlay()).toContain('ko-beat');
    load({ players: 4 });
    expect(bar()).not.toContain('data-testid="ko"');
  });
  it('round result lists the ranking', () => {
    load({ players: 3, phase: 'roundEnd' });
    const h = overlay();
    expect(h).toContain('data-testid="round-result"');
    expect(h).toContain('민준 라운드 승리');
    expect(count(h, '<tr')).toBe(4); // header + 3
    expect(h).toContain('4초 뒤 다음 라운드');
  });
  it('OverlayView renders the match result and nothing for none', () => {
    const m = renderToStaticMarkup(createElement(OverlayView, { o: { kind: 'match', winner: '민준', rows: [{ id: 'p2', name: '민준', place: 1, sent: 12, wins: 3, me: false }] }, t: tr }));
    expect(m).toContain('data-testid="match-result"');
    expect(m).toContain('민준 매치 우승');
    expect(renderToStaticMarkup(createElement(OverlayView, { o: { kind: 'none' }, t: tr }))).toBe('');
    expect(overlayOf).toBeTypeOf('function');
  });
});
