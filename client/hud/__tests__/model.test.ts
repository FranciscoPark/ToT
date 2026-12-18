import { describe, expect, it } from 'vitest';
import { COLS, VISIBLE_ROWS, decodeBoard } from '../../../shared/index.ts';
import { initialState, reduce, type ClientState } from '../../store/store.ts';
import { badgeOf, boardPath, elapsedMs, formatClock, heldOut, iAmOut, meterOf, opponents, overlayOf, railOpponents, resumeKeepsMe, sitOutReason, sitsOut, topBarOf } from '../model.ts';
import { scenario, stackBoard, type ScenarioOptions } from '../preview/fixtures.ts';

const NOW = 1_000_000;
const ident = (ms: number) => ms;

function stateOf(o: ScenarioOptions): ClientState {
  const sc = scenario({ now: NOW, ...o });
  let s = initialState();
  for (const m of sc.msgs) s = reduce(s, m, NOW);
  return { ...s, conn: sc.conn ?? { status: 'connected', rttMs: 42, deadline: null }, local: { ...s.local, ...sc.local } };
}

describe('opponent rails', () => {
  it('2 players: one opponent on the left, none on the right', () => {
    const s = stateOf({ players: 2 });
    expect(railOpponents(s, 'left').map((o) => o.id)).toEqual(['p2']);
    expect(railOpponents(s, 'right')).toEqual([]);
  });
  it('3 players: two on the left', () => {
    const s = stateOf({ players: 3 });
    expect(railOpponents(s, 'left').map((o) => o.id)).toEqual(['p2', 'p3']);
    expect(railOpponents(s, 'right')).toEqual([]);
  });
  it('6 players: 2 left, 3 right, keys 1-5 in seat order', () => {
    const s = stateOf({ players: 6 });
    expect(railOpponents(s, 'left').map((o) => [o.id, o.hotkey])).toEqual([['p2', 1], ['p3', 2]]);
    expect(railOpponents(s, 'right').map((o) => [o.id, o.hotkey])).toEqual([['p4', 3], ['p5', 4], ['p6', 5]]);
  });
  it('marks my target and who aims at me', () => {
    const s = stateOf({ players: 4, targets: { p1: 'p3', p2: 'p1', p3: 'p4', p4: 'p1' } });
    const byId = Object.fromEntries(opponents(s).map((o) => [o.id, o]));
    expect(byId.p3.isTarget).toBe(true);
    expect(byId.p2.isTarget).toBe(false);
    expect(byId.p2.targetsMe).toBe(true);
    expect(byId.p3.targetsMe).toBe(false);
    expect(byId.p4.targetsMe).toBe(true);
  });
  it('an eliminated opponent shows its place, no outline and no arrow', () => {
    const s = stateOf({ players: 3, out: { p2: 3 }, targets: { p1: 'p2', p2: 'p1', p3: 'p1' } });
    const p2 = opponents(s).find((o) => o.id === 'p2')!;
    expect(p2.place).toBe(3);
    expect(p2.isTarget).toBe(false);
    expect(p2.targetsMe).toBe(false);
  });
  it('shows a disconnected opponent as offline', () => {
    const s = stateOf({ players: 3, disconnected: ['p3'] });
    expect(opponents(s).find((o) => o.id === 'p3')!.connected).toBe(false);
  });
  it('spectator: no rails, every player is listed without keys', () => {
    const s = stateOf({ players: 4, spectator: true });
    expect(railOpponents(s, 'left')).toEqual([]);
    expect(railOpponents(s, 'right')).toEqual([]);
    expect(opponents(s).map((o) => [o.id, o.hotkey])).toEqual([['p1', null], ['p2', null], ['p3', null], ['p4', null]]);
  });
  it('a player who joined mid-round (not in the round) is not drawn', () => {
    const s = stateOf({ players: 3 });
    const joined = { ...s, round: { ...s.round!, players: ['p1', 'p2'] } };
    expect(opponents(joined).map((o) => o.id)).toEqual(['p2']);
  });
});

describe('a seated player sitting the round out', () => {
  it('late joiner: watches every round player, no rails, no mode switch, "next round" note', () => {
    const s = stateOf({ players: 3, sitOut: 'late' });
    expect(sitsOut(s)).toBe(true);
    expect(sitOutReason(s)).toBe('nextRound');
    expect(opponents(s).map((o) => [o.id, o.hotkey])).toEqual([['p1', null], ['p2', null], ['p3', null]]);
    expect(railOpponents(s, 'left')).toEqual([]);
    expect(topBarOf(s, 0).modes).toEqual([]);
  });
  it('not ready at the match start: "this match" note', () => {
    const s = stateOf({ players: 2, sitOut: 'match' });
    expect(sitOutReason(s)).toBe('match');
  });
  it('a round player or a spectator does not sit out', () => {
    expect(sitsOut(stateOf({ players: 3 }))).toBe(false);
    expect(sitOutReason(stateOf({ players: 3 }))).toBeNull();
    expect(sitsOut(stateOf({ players: 3, spectator: true }))).toBe(false);
    expect(topBarOf(stateOf({ players: 3 }), 0).modes.length).toBeGreaterThan(1);
  });
  it('a round player whose page reloaded (no round until the resume lands) keeps its own field', () => {
    const s = stateOf({ players: 3 });
    const reloaded = { ...s, round: null };
    expect(sitsOut(reloaded)).toBe(false);
    expect(sitOutReason(reloaded)).toBeNull();
  });
  it('a waiting late joiner with no snapshot (joined during a round result) sits out', () => {
    const s = stateOf({ players: 3, sitOut: 'late' });
    expect(sitsOut({ ...s, round: null })).toBe(true);
    expect(sitsOut({ ...stateOf({ players: 3, sitOut: 'match' }), round: null })).toBe(false);
  });
  it('a mid-round resume snapshot leaves my own board empty when I am not in the round', () => {
    const s = stateOf({ players: 2, sitOut: 'late', phase: 'lobby' });
    const r = s.round!;
    const next = reduce(s, {
      t: 'resume',
      round: { round: 4, seed: 1, startAt: NOW - 5000, players: r.players, settings: r.settings, alive: r.players, boards: { p1: { cells: '', pending: 0, pieces: 3, hold: null, gid: 0 } }, targets: {}, places: {} },
    }, NOW);
    expect(next.round!.round).toBe(4);
    expect(next.ownBoard).toBeNull();
    expect(next.round!.resumed).toBe(false);
    expect(sitsOut(next)).toBe(true);
    // A round player's resume restores its own board.
    expect(reduce({ ...next, me: { id: 'p1', spectator: false } }, { t: 'resume', round: { round: 4, seed: 1, startAt: NOW - 5000, players: r.players, settings: r.settings, alive: r.players, boards: {}, targets: {}, places: {} } }, NOW).round!.resumed).toBe(true);
  });
});

describe('mini board path', () => {
  it('is empty for no board and draws merged row runs', () => {
    expect(boardPath(null)).toBe('');
    const cells = decodeBoard(stackBoard(2, 0))!;
    const d = boardPath(cells);
    expect(d.startsWith('M')).toBe(true);
    // Bottom row (svg row 19) has its gap at x=0: one run x=1..9. The next row has a gap at x=3: two runs.
    expect(d).toBe(`M1 ${VISIBLE_ROWS - 1}h9v1h-9zM0 ${VISIBLE_ROWS - 2}h3v1h-3zM4 ${VISIBLE_ROWS - 2}h6v1h-6z`);
    expect(COLS).toBe(10);
  });
});

describe('meter', () => {
  it('turns red only above 8', () => {
    expect(meterOf(8).danger).toBe(false);
    expect(meterOf(9).danger).toBe(true);
    expect(meterOf(0).fill).toBe(0);
    expect(meterOf(40).fill).toBe(1);
    expect(meterOf(-3).pending).toBe(0);
  });
});

describe('top bar', () => {
  it('formats the clock', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(59_999)).toBe('0:59');
    expect(formatClock(125_000)).toBe('2:05');
    expect(formatClock(-5)).toBe('0:00');
  });
  it('sudden-death stage appears after 2:00 and steps every 30 s', () => {
    const at = (ms: number) => topBarOf(stateOf({ players: 3 }), ms).stage;
    expect(at(119_999)).toBe(0);
    expect(at(120_000)).toBe(1);
    expect(at(150_000)).toBe(2);
    expect(at(210_000)).toBe(4);
  });
  it('elapsed time counts from startAt, is 0 in the countdown and freezes at the round end', () => {
    expect(elapsedMs(stateOf({ players: 3, elapsedMs: 40_000 }), NOW, ident)).toBe(40_000);
    expect(elapsedMs(stateOf({ players: 3, phase: 'countdown' }), NOW, ident)).toBe(0);
    expect(elapsedMs(stateOf({ players: 3, phase: 'roundEnd' }), NOW + 3000, ident)).toBe(90_000);
  });
  it('offers the mode switch only with several allowed modes, and not to spectators or the eliminated', () => {
    expect(topBarOf(stateOf({ players: 3 }), 0).modes).toEqual(['random', 'retaliate', 'manual']);
    expect(topBarOf(stateOf({ players: 3, allowed: ['random'] }), 0).modes).toEqual([]);
    expect(topBarOf(stateOf({ players: 3, spectator: true }), 0).modes).toEqual([]);
    expect(topBarOf(stateOf({ players: 3, out: { p1: 3 } }), 0).modes).toEqual([]);
    expect(topBarOf(stateOf({ players: 3, myMode: 'retaliate' }), 0).mode).toBe('retaliate');
  });
});

describe('connection badge', () => {
  const s = (conn: ClientState['conn']) => ({ ...stateOf({ players: 2 }), conn });
  it('shows ping quality', () => {
    expect(badgeOf(s({ status: 'connected', rttMs: 30, deadline: null }), NOW)).toEqual({ kind: 'ok', rttMs: 30, quality: 'good' });
    expect(badgeOf(s({ status: 'connected', rttMs: 150, deadline: null }), NOW)).toMatchObject({ quality: 'fair' });
    expect(badgeOf(s({ status: 'connected', rttMs: 400, deadline: null }), NOW)).toMatchObject({ quality: 'poor' });
  });
  it('counts down the reconnect grace and then says lost', () => {
    expect(badgeOf(s({ status: 'reconnecting', rttMs: 0, deadline: NOW + 7200 }), NOW)).toEqual({ kind: 'reconnecting', seconds: 8 });
    expect(badgeOf(s({ status: 'reconnecting', rttMs: 0, deadline: NOW - 50 }), NOW)).toEqual({ kind: 'reconnecting', seconds: 0 });
    expect(badgeOf(s({ status: 'lost', rttMs: 0, deadline: null }), NOW)).toEqual({ kind: 'lost' });
  });
});

describe('held out of the round past the reconnect grace', () => {
  const me = { id: 'p1', spectator: false };
  const at = (conn: ClientState['conn'], places: Record<string, number> = {}, who = me) => ({ conn, me: who, places });
  const down = (deadline: number): ClientState['conn'] => ({ status: 'reconnecting', rttMs: 0, deadline });
  const up: ClientState['conn'] = { status: 'connected', rttMs: 30, deadline: null };
  it('plays on inside the grace, stops when the badge reaches 0 s', () => {
    expect(heldOut(false, at(down(NOW + 1)), NOW)).toBe(false);
    expect(heldOut(false, at(down(NOW)), NOW)).toBe(true);
    expect(badgeOf({ conn: down(NOW) }, NOW)).toEqual({ kind: 'reconnecting', seconds: 0 });
    expect(badgeOf({ conn: down(NOW + 1) }, NOW)).toEqual({ kind: 'reconnecting', seconds: 1 });
  });
  it('stays held when the link comes back, until a resume of this round lists me alive', () => {
    expect(heldOut(true, at(up), NOW)).toBe(true);
    const snap = (round: number, alive: string[]) => ({ round: { round, alive } });
    expect(resumeKeepsMe(snap(4, ['p1', 'p2']), 4, 'p1')).toBe(true);
    expect(resumeKeepsMe(snap(4, ['p2']), 4, 'p1')).toBe(false);
    // No round (it is over) or another round: says nothing about mine, stay held until the next start.
    expect(resumeKeepsMe({ round: null }, 4, 'p1')).toBe(false);
    expect(resumeKeepsMe(snap(5, ['p1', 'p2']), 4, 'p1')).toBe(false);
    // After an unholding resume the latch restarts from false and the (empty) places decide.
    expect(heldOut(false, at(up, {}), NOW)).toBe(false);
  });
  it('held when the server counted me out, whatever the link', () => {
    expect(heldOut(false, at(up, { p1: 2 }), NOW)).toBe(true);
    expect(heldOut(false, at(up, { p2: 2 }), NOW)).toBe(false);
  });
  it('never for a spectator', () => {
    expect(heldOut(true, at(down(NOW - 5000), { p1: 2 }, { id: 'p1', spectator: true }), NOW)).toBe(false);
  });
});

describe('overlays', () => {
  it('countdown shows 3, 2, 1 then nothing', () => {
    const s = stateOf({ players: 3, phase: 'countdown' });
    const at = (t: number) => overlayOf(s, t, ident);
    const start = s.round!.startAt;
    expect(at(start - 2900)).toEqual({ kind: 'countdown', n: 3 });
    expect(at(start - 1500)).toEqual({ kind: 'countdown', n: 2 });
    expect(at(start - 100)).toEqual({ kind: 'countdown', n: 1 });
    expect(at(start)).toEqual({ kind: 'none' });
  });
  it('"go" flashes right after the start, but not after a resume', () => {
    const s = stateOf({ players: 3, elapsedMs: 200 });
    expect(overlayOf(s, NOW, ident).kind).toBe('go');
    expect(overlayOf(stateOf({ players: 3, elapsedMs: 5000 }), NOW, ident).kind).toBe('none');
    const resumed = { ...s, round: { ...s.round!, resumed: true } };
    expect(overlayOf(resumed, NOW, ident).kind).toBe('none');
  });
  it('round result ranks players with lines sent and counts down to the next round', () => {
    const s = stateOf({ players: 4, phase: 'roundEnd' });
    const o = overlayOf(s, NOW, ident);
    expect(o.kind).toBe('round');
    if (o.kind !== 'round') return;
    expect(o.winner).toBe('민준');
    expect(o.rows.map((r) => r.place)).toEqual([...o.rows.map((r) => r.place)].sort((a, b) => a - b));
    expect(o.rows[0]).toMatchObject({ id: 'p2', place: 1 });
    expect(o.rows.find((r) => r.me)!.id).toBe('p1');
    expect(o.nextInSec).toBe(4);
  });
  it('match result replaces the round result once the match ended', () => {
    let s = stateOf({ players: 3, phase: 'roundEnd' });
    s = reduce(s, { t: 'matchEnd', winner: 'p2', wins: { p1: 1, p2: 3, p3: 0 } }, NOW);
    const o = overlayOf(s, NOW, ident);
    expect(o).toMatchObject({ kind: 'match', winner: '민준' });
  });
  it('match result ranks by wins, then average placement, then lines sent (no shared rank 2)', () => {
    let s = stateOf({ players: 4, phase: 'roundEnd' });
    s = reduce(s, { t: 'matchEnd', winner: 'p2', wins: { p1: 0, p2: 3, p3: 0, p4: 0 } }, NOW);
    const history = { rounds: 3, sent: { p1: 1, p2: 9, p3: 4, p4: 4 }, places: { p1: [4, 4, 4], p2: [1, 1, 1], p3: [2, 3, 2], p4: [3, 2, 3] } };
    const o = overlayOf(s, NOW, ident, history);
    if (o.kind !== 'match') throw new Error('not match');
    expect(o.rows.map((r) => [r.id, r.place])).toEqual([['p2', 1], ['p3', 2], ['p4', 3], ['p1', 4]]);
  });
  it('detects my elimination from the server place or my own top-out', () => {
    expect(iAmOut(stateOf({ players: 3, out: { p1: 3 } }))).toBe(true);
    expect(iAmOut(stateOf({ players: 3 }))).toBe(false);
    const s = stateOf({ players: 3 });
    expect(iAmOut({ ...s, local: { ...s.local, dead: true } })).toBe(true);
    expect(iAmOut(stateOf({ players: 3, spectator: true }))).toBe(false);
  });
});
