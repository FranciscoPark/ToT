import { describe, expect, it } from 'vitest';
import {
  COUNTDOWN_MS,
  encodeBoard,
  LOBBY_SEAT_HOLD_MS,
  MAX_ABSENT_ROUNDS,
  MAX_PLAYERS,
  RECONNECT_GRACE_MS,
  ROUND_RESULT_MS,
} from '../../shared/index.ts';
import { topBarOf } from '../../client/hud/model.ts';
import { getTally, resetTally, tallyOn } from '../../client/lobby/tally.ts';
import { EMPTY_ROOM_MS, MATCH_END_MS, ROUND_SETTLE_MS } from '../rooms/room.ts';
import { Bot, type BotOptions, seeded, server } from './rooms-harness.ts';

/*
 * The room state machine end to end: Hub + room service on a fake clock, players are the real client Connection
 * driven by scripts (rooms-harness.ts). Stability tests with faults live in rooms-stability.test.ts.
 */

type Srv = ReturnType<typeof server>;

/** Host creates, the others join; nobody auto-readies unless asked. */
function room(srv: Srv, n: number, opts: BotOptions = {}) {
  const rnd = seeded(99);
  const bots: Bot[] = [];
  const host = new Bot(srv.hub, srv.clock, 'P0', { random: rnd, autoReady: false, ...opts });
  host.conn.create('P0');
  srv.clock.advance(50);
  const code = host.room!.code;
  bots.push(host);
  for (let i = 1; i < n; i++) {
    const b = new Bot(srv.hub, srv.clock, `P${i}`, { random: rnd, autoReady: false, ...opts });
    b.conn.join(code, `P${i}`);
    srv.clock.advance(20);
    bots.push(b);
  }
  srv.clock.advance(100);
  return { bots, host, code, r: srv.registry.room(code)! };
}

function readyAll(srv: Srv, bots: Bot[]) {
  for (const b of bots) b.send({ t: 'ready', ready: true });
  srv.clock.advance(100);
}

describe('rooms: lobby', () => {
  it('create gives a 4-character code without 0 O 1 I L; join by code; names unique (case-insensitive)', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{4}$/);
    expect(bots[1].room!.players.map((p) => p.name)).toEqual(['P0', 'P1']);
    const dup = new Bot(srv.hub, srv.clock, 'p1');
    dup.conn.join(code, 'p1');
    srv.clock.advance(50);
    expect(dup.of('error').map((e) => e.code)).toEqual(['nameTaken']);
    // The member is connected: nothing says the seat is held.
    expect(dup.of('error')[0].detail).toBeUndefined();
    const nf = new Bot(srv.hub, srv.clock, 'X');
    nf.conn.join('ZZZZ', 'X');
    srv.clock.advance(50);
    expect(nf.of('error').map((e) => e.code)).toEqual(['roomNotFound']);
  });

  it('7th joiner is a spectator; spectate on/off in the lobby moves between seat and spectators', () => {
    const srv = server();
    const { bots, code } = room(srv, MAX_PLAYERS);
    const seventh = new Bot(srv.hub, srv.clock, 'S');
    seventh.conn.join(code, 'S');
    srv.clock.advance(50);
    expect(seventh.of('welcome')[0].spectator).toBe(true);
    expect(seventh.room!.spectators.map((s) => s.name)).toEqual(['S']);
    seventh.send({ t: 'spectate', on: false });
    srv.clock.advance(50);
    expect(seventh.of('error').map((e) => e.code)).toEqual(['roomFull']);
    bots[2].send({ t: 'spectate', on: true });
    srv.clock.advance(50);
    seventh.send({ t: 'spectate', on: false });
    srv.clock.advance(50);
    const v = seventh.room!;
    expect(v.players.find((p) => p.name === 'S')!.seat).toBe(2);
    expect(v.spectators.map((s) => s.name)).toEqual(['P2']);
  });

  it('host-only settings and handicap; start needs two ready players', () => {
    const srv = server();
    const { bots, host } = room(srv, 3);
    bots[1].send({ t: 'settings', settings: { winsToMatch: 1 } });
    srv.clock.advance(50);
    expect(bots[1].of('error').map((e) => e.code)).toEqual(['notHost']);
    host.send({ t: 'settings', settings: { winsToMatch: 5, allowedTargeting: ['manual'], tspinBonus: true } });
    host.send({ t: 'handicap', player: bots[2].id, handicap: { send: 0.5, receive: 1 } });
    srv.clock.advance(50);
    const v = bots[2].room!;
    expect(v.settings).toEqual({ winsToMatch: 5, allowedTargeting: ['manual'], tspinBonus: true });
    expect(v.players[2].handicap).toEqual({ send: 0.5, receive: 1 });
    expect(v.players.every((p) => p.targetMode === 'manual')).toBe(true);
    host.send({ t: 'ready', ready: true });
    host.send({ t: 'start' });
    srv.clock.advance(50);
    expect(host.of('error').map((e) => e.code)).toEqual(['notEnoughPlayers']);
  });
});

describe('rooms: rounds', () => {
  it('start -> countdown 3 s with a shared seed and startAt -> playing; unready players watch', () => {
    const srv = server();
    const { bots, host } = room(srv, 3);
    bots[0].send({ t: 'ready', ready: true });
    bots[1].send({ t: 'ready', ready: true });
    srv.clock.advance(50);
    const t0 = srv.clock.now();
    host.send({ t: 'start' });
    srv.clock.advance(20);
    const starts = bots.map((b) => b.of('start')[0]);
    expect(new Set(starts.map((s) => s.seed)).size).toBe(1);
    expect(starts[0].players).toEqual([bots[0].id, bots[1].id]);
    expect(starts[0].startAt).toBeGreaterThanOrEqual(t0 + COUNTDOWN_MS);
    expect(starts[0].startAt).toBeLessThanOrEqual(t0 + COUNTDOWN_MS + 20);
    expect(bots[2].room!.phase).toBe('countdown');
    expect(bots[2].room!.phaseEndsAt).toBe(starts[0].startAt);
    srv.clock.advance(COUNTDOWN_MS);
    expect(bots[2].room!.phase).toBe('playing');
  });

  it('attack routing: two alive always hit each other; garbage has one hole column; handicaps multiply with carry', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    host.send({ t: 'handicap', player: bots[0].id, handicap: { send: 0.5, receive: 1 } });
    host.send({ t: 'handicap', player: bots[1].id, handicap: { send: 1, receive: 0.5 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 100);
    const targets = bots[1].of('targets').at(-1)!.targets;
    expect(targets).toEqual({ [bots[0].id]: bots[1].id, [bots[1].id]: bots[0].id });
    // P0 sends 4: x0.5 (send) -> 2, x0.5 (receive) -> 1. Then 1: 0.5 -> carry 0.5... see scaleWithCarry.
    bots[0].send({ t: 'attack', lines: 4, seq: 1 });
    bots[0].send({ t: 'attack', lines: 1, seq: 2 });
    bots[0].send({ t: 'attack', lines: 1, seq: 3 });
    bots[1].send({ t: 'attack', lines: 3, seq: 1 });
    srv.clock.advance(100);
    const g1 = bots[1].of('garbage');
    // 4 -> 2 -> 1; 1 -> 0 (carry .5) ; 1 -> 1 (carry 0) -> .5 + receive carry 0 -> 0 (carry .5)... total check below
    const sent0 = [4, 1, 1];
    let sc = 0;
    let rc = 0;
    let expected = 0;
    for (const l of sent0) {
      const a = l * 0.5 + sc;
      const ao = Math.floor(a + 1e-9);
      sc = a - ao;
      const b = ao * 0.5 + rc;
      const bo = Math.floor(b + 1e-9);
      rc = b - bo;
      expected += bo;
    }
    expect(g1.reduce((n, g) => n + g.lines, 0)).toBe(expected);
    for (const g of g1) {
      expect(g.from).toBe(bots[0].id);
      expect(g.hole).toBeGreaterThanOrEqual(0);
      expect(g.hole).toBeLessThan(10);
    }
    expect(bots[0].of('garbage')).toMatchObject([{ lines: 3, from: bots[1].id }]);
  });

  it('the 75% step: the server accepts it and scales with a carry per player and direction', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    host.send({ t: 'handicap', player: bots[0].id, handicap: { send: 0.75, receive: 1 } });
    host.send({ t: 'handicap', player: bots[1].id, handicap: { send: 1, receive: 0.75 } });
    srv.clock.advance(50);
    host.send({ t: 'handicap', player: bots[1].id, handicap: { send: 1, receive: 0.6 as 0.75 } }); // not a step: ignored
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 100);
    for (let seq = 1; seq <= 8; seq++) bots[0].send({ t: 'attack', lines: 4, seq });
    srv.clock.advance(100);
    // 8 attacks of 4: x0.75 -> 3 each (24), then x0.75 on 3 -> 2.25 per attack: 8 x 2.25 = 18 exactly.
    expect(bots[1].of('garbage').reduce((n, g) => n + g.lines, 0)).toBe(18);
  });

  it('targeting with three or more alive: manual, retaliate, and fallback to random when the target is out', () => {
    const srv = server();
    const { bots, host } = room(srv, 4, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 100);
    const [a, b, c, d] = bots;
    a.send({ t: 'target', mode: 'manual', player: c.id });
    b.send({ t: 'target', mode: 'retaliate' });
    srv.clock.advance(50);
    let t = d.of('targets').at(-1)!.targets;
    expect(t[a.id]).toBe(c.id);
    // b retaliates against whoever hit it last.
    d.send({ t: 'target', mode: 'manual', player: b.id });
    srv.clock.advance(50);
    d.send({ t: 'attack', lines: 2, seq: 1 });
    srv.clock.advance(50);
    t = d.of('targets').at(-1)!.targets;
    expect(t[b.id]).toBe(d.id);
    a.send({ t: 'attack', lines: 2, seq: 1 });
    srv.clock.advance(50);
    expect(c.of('garbage').map((g) => g.from)).toEqual([a.id]);
    // c tops out: a's manual target falls back to someone alive.
    c.send({ t: 'dead', at: 1000 });
    srv.clock.advance(50);
    t = d.of('targets').at(-1)!.targets;
    expect(t[c.id]).toBeNull();
    expect([b.id, d.id]).toContain(t[a.id]);
    expect(d.of('dead')).toMatchObject([{ player: c.id, place: 4 }]);
    // Random mode pre-rolls a target among the alive others.
    expect(t[b.id]).toBe(d.id);
  });

  it('elimination, ranking, round winner, 5 s result, next round; match to N wins; then rematch', () => {
    const srv = server();
    const { bots, host } = room(srv, 3, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rematch: false });
    host.send({ t: 'settings', settings: { winsToMatch: 2 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    const [a, b, c] = bots;
    for (let round = 1; round <= 2; round++) {
      srv.clock.advance(COUNTDOWN_MS + 500);
      b.send({ t: 'dead', at: 400 });
      srv.clock.advance(100);
      c.send({ t: 'dead', at: 500 });
      srv.clock.advance(ROUND_SETTLE_MS + 100);
      const re = a.of('roundEnd').at(-1)!;
      expect(re.round).toBe(round);
      expect(re.winner).toBe(a.id);
      expect(re.standings.map((s) => [s.player, s.place])).toEqual([
        [a.id, 1],
        [c.id, 2],
        [b.id, 3],
      ]);
      expect(re.wins[a.id]).toBe(round);
      expect(re.matchOver).toBe(round === 2);
      expect(a.room!.phase).toBe('roundEnd');
      srv.clock.advance(ROUND_RESULT_MS);
    }
    expect(a.of('matchEnd')).toMatchObject([{ winner: a.id, wins: { [a.id]: 2, [b.id]: 0, [c.id]: 0 } }]);
    expect(a.room!.phase).toBe('matchEnd');
    // Everyone seated asks for a rematch: a new match starts at once, wins reset.
    for (const x of bots) x.send({ t: 'rematch' });
    srv.clock.advance(100);
    expect(a.room!.phase).toBe('countdown');
    expect(a.room!.players.every((p) => p.wins === 0)).toBe(true);
    expect(a.of('start').length).toBe(3);
  });

  it('after a rematch the first round shows as round 1 again; the round id and the match tally carry on', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rematch: false });
    const [a, b] = bots;
    resetTally();
    tallyOn(a.conn);
    const shown = () => topBarOf({ room: a.room, round: null, me: null, places: {}, local: { dead: false } }, 0).round;
    const playRound = (loser: Bot) => {
      srv.clock.advance(COUNTDOWN_MS + 400);
      loser.send({ t: 'dead', at: 400 });
      srv.clock.advance(ROUND_SETTLE_MS + 100);
    };
    host.send({ t: 'settings', settings: { winsToMatch: 2 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(100);
    expect(shown()).toBe(1);
    playRound(b);
    srv.clock.advance(ROUND_RESULT_MS);
    expect(shown()).toBe(2);
    playRound(a);
    srv.clock.advance(ROUND_RESULT_MS);
    expect(shown()).toBe(3);
    playRound(b);
    srv.clock.advance(ROUND_RESULT_MS);
    expect(a.room!.phase).toBe('matchEnd');
    expect(getTally().rounds).toBe(3);
    // Rematch straight from matchEnd (no lobby in between).
    for (const x of bots) x.send({ t: 'rematch' });
    srv.clock.advance(100);
    expect(a.room!.phase).toBe('countdown');
    expect(shown()).toBe(1);
    expect(a.room!.round).toBe(4);
    expect(a.of('start').at(-1)!.round).toBe(4);
    playRound(b);
    expect(a.of('roundEnd').at(-1)!.round).toBe(4);
    expect(shown()).toBe(1);
    // The new match's tally holds its round 1 (not dropped, not mixed with the last match).
    expect(getTally().rounds).toBe(1);
    expect(getTally().places[a.id]).toEqual([1]);
    srv.clock.advance(ROUND_RESULT_MS);
    expect(shown()).toBe(2);
    // A match after a trip to the lobby starts at 1 too.
    playRound(b);
    srv.clock.advance(ROUND_RESULT_MS + MATCH_END_MS);
    expect(a.room!.phase).toBe('lobby');
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(100);
    expect(shown()).toBe(1);
    expect(a.room!.round).toBe(6);
    resetTally();
  });

  it('matchEnd goes back to the lobby after MATCH_END_MS; a simultaneous top-out is a draw (no winner)', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rematch: false });
    host.send({ t: 'settings', settings: { winsToMatch: 1 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 500);
    bots[0].send({ t: 'dead', at: 500 });
    bots[1].send({ t: 'dead', at: 501 });
    srv.clock.advance(ROUND_SETTLE_MS + 100);
    const re = bots[0].of('roundEnd')[0];
    expect(re.winner).toBeNull();
    expect(re.standings.every((s) => s.place === 2)).toBe(true);
    expect(re.matchOver).toBe(false);
    srv.clock.advance(ROUND_RESULT_MS + COUNTDOWN_MS + 500);
    bots[1].send({ t: 'dead', at: 500 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    expect(bots[0].of('matchEnd')[0].winner).toBe(bots[0].id);
    srv.clock.advance(MATCH_END_MS);
    expect(bots[0].room!.phase).toBe('lobby');
  });

  it('mid-game joiner sits waiting and plays from the next round', () => {
    const srv = server();
    const { bots, host, code } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 100);
    const late = new Bot(srv.hub, srv.clock, 'Late', { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    late.conn.join(code, 'Late');
    srv.clock.advance(50);
    expect(late.of('welcome')[0].spectator).toBe(false);
    expect(late.me).toMatchObject({ waiting: true, alive: false });
    bots[1].send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    expect(late.of('start').at(-1)!.players).toContain(late.id);
    expect(late.me).toMatchObject({ waiting: false, alive: true });
  });

  it('mid-round joiners (seat or spectator) get the round snapshot right after the welcome', () => {
    const srv = server();
    const { bots, host, code } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 300 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 1000);
    const startAt = host.of('start')[0].startAt;
    const late = new Bot(srv.hub, srv.clock, 'Late', { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    late.conn.join(code, 'Late');
    const watcher = new Bot(srv.hub, srv.clock, 'Watcher', { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    watcher.conn.join(code, 'Watcher', true);
    srv.clock.advance(50);
    for (const b of [late, watcher]) {
      expect(b.got.map((m) => m.t).filter((t) => t !== 'room').slice(0, 2)).toEqual(['welcome', 'resume']);
      const snap = b.of('resume')[0].round!;
      expect(snap).toMatchObject({ round: 1, startAt, players: bots.map((x) => x.id), alive: bots.map((x) => x.id) });
      expect(Object.keys(snap.boards).sort()).toEqual(bots.map((x) => x.id).sort());
      expect(snap.players).not.toContain(b.id);
    }
    expect(watcher.of('welcome')[0].spectator).toBe(true);
  });

  it('a join in the lobby gets no resume', () => {
    const srv = server();
    const { bots } = room(srv, 2);
    expect(bots[1].of('resume')).toEqual([]);
  });
});

describe('rooms: connections', () => {
  it('reconnect inside 10 s: same seat, resume snapshot with every board, game goes on', () => {
    const srv = server();
    const { bots, host } = room(srv, 3, { dieAfterMs: [1e9, 1e9], attackEveryMs: 300 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 2000);
    const b = bots[1];
    b.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS - 3000);
    expect(bots[0].room!.players[1]).toMatchObject({ connected: false, alive: true });
    b.goOnline();
    srv.clock.advance(2500);
    const resume = b.of('resume').at(-1)!;
    expect(resume.round).not.toBeNull();
    expect(resume.round!.alive).toContain(b.id);
    expect(Object.keys(resume.round!.boards).sort()).toEqual(bots.map((x) => x.id).sort());
    expect(bots[0].room!.players[1]).toMatchObject({ connected: true, alive: true });
    expect(b.of('dead').length).toBe(0);
  });

  it('past 10 s: out for that round only; seat, name and wins held; back with the token plays the next round', () => {
    const srv = server();
    const { bots, host, code } = room(srv, 3, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    host.send({ t: 'settings', settings: { winsToMatch: 3 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    const [a, b, c] = bots;
    // Round 1: b wins, so it has a win to keep.
    srv.clock.advance(COUNTDOWN_MS + 500);
    a.send({ t: 'dead', at: 100 });
    c.send({ t: 'dead', at: 200 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    srv.clock.advance(COUNTDOWN_MS + 500);
    const id = b.id;
    b.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 4500);
    expect(a.of('dead').at(-1)).toMatchObject({ player: id, place: 3 });
    const held = a.room!.players.find((p) => p.id === id)!;
    expect(held).toMatchObject({ connected: false, wins: 1, alive: false, name: 'P1' });
    // Only watching under the held name is refused (a plain join takes the seat over: rooms-takeover.test.ts).
    const dup = new Bot(srv.hub, srv.clock, 'P1');
    dup.conn.join(code, 'P1', true);
    srv.clock.advance(50);
    expect(dup.of('error').map((e) => e.code)).toEqual(['nameTaken']);
    // ...and the refusal says it is held for a disconnected player, so the UI can explain.
    expect(dup.of('error')[0].detail).toBe('held');
    // The client never gave up: back online, same seat, watching the current round.
    expect(b.conn.state.status).toBe('reconnecting');
    b.goOnline();
    srv.clock.advance(3000);
    expect(b.id).toBe(id);
    expect(b.of('welcome').at(-1)!.resumed).toBe(true);
    expect(b.of('resume').at(-1)!.round!.alive).not.toContain(id);
    expect(b.me).toMatchObject({ connected: true, wins: 1 });
    c.send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    expect(b.of('start').at(-1)!.players).toContain(id);
    expect(b.of('start').at(-1)!.round).toBe(3);
    expect(b.me!.wins).toBe(1);
  });

  it('a held-but-absent player never stalls a round; the match still ends', () => {
    const srv = server();
    const { bots, host } = room(srv, 3, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rematch: false });
    host.send({ t: 'settings', settings: { winsToMatch: 2 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    const [a, b, c] = bots;
    srv.clock.advance(COUNTDOWN_MS + 500);
    c.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 4500);
    b.send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    // Round 2: c is still away and out at the start; a and b play it out.
    expect(a.of('start').at(-1)!.players).toContain(c.id);
    srv.clock.advance(COUNTDOWN_MS + 100);
    expect(a.of('dead').filter((d) => d.place === 3).length).toBe(2);
    b.send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + ROUND_RESULT_MS + 100);
    expect(a.of('matchEnd')).toMatchObject([{ winner: a.id }]);
  });

  it('two players: the absent one loses rounds and its seat is released after MAX_ABSENT_ROUNDS absent rounds', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9, rejoin: false });
    host.send({ t: 'settings', settings: { winsToMatch: 5 } });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    const [a, b] = bots;
    srv.clock.advance(COUNTDOWN_MS + 500);
    const bId = b.id;
    b.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 1000);
    // Round 1 (dropped in it) and round 2 (away the whole time) go to a; then the seat is released.
    srv.clock.advance(ROUND_RESULT_MS + COUNTDOWN_MS + ROUND_SETTLE_MS + ROUND_RESULT_MS + 2000);
    expect(a.of('roundEnd').map((e) => e.winner)).toEqual(Array(MAX_ABSENT_ROUNDS).fill(a.id));
    expect(a.room!.players.map((p) => p.id)).toEqual([a.id]);
    expect(a.room!.phase).toBe('lobby');
    expect(srv.logs.some((l) => l.includes(`${bId} seat released`))).toBe(true);
    // The released client hears badToken on its next attempt and offers a rejoin.
    b.goOnline();
    srv.clock.advance(3000);
    expect(b.conn.state.status).toBe('lost');
    expect(b.conn.lostRoom?.name).toBe('P1');
  });

  it('host leaves mid-round: host moves to the earliest joiner, the round goes on', () => {
    const srv = server();
    const { bots, host } = room(srv, 4, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 1000);
    host.conn.leave();
    srv.clock.advance(200);
    const v = bots[3].room!;
    expect(v.hostId).toBe(bots[1].id);
    expect(v.players.map((p) => p.name)).toEqual(['P1', 'P2', 'P3']);
    expect(v.phase).toBe('playing');
    expect(bots[3].of('dead')).toMatchObject([{ player: host.id }]);
  });

  it('host killed (link gone for good): host moves after the grace; last players out end the match', () => {
    const srv = server();
    const { bots, host } = room(srv, 3, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 1000);
    host.goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 5000);
    expect(bots[1].room!.hostId).toBe(bots[1].id);
    expect(bots[1].room!.phase).toBe('playing');
    bots[2].send({ t: 'dead', at: 100 });
    srv.clock.advance(ROUND_SETTLE_MS + 100);
    expect(bots[1].of('roundEnd')[0].winner).toBe(bots[1].id);
  });

  it('spectators can become host only when no seated player is left', () => {
    const srv = server();
    const { bots, host, code } = room(srv, 1);
    const s = new Bot(srv.hub, srv.clock, 'S');
    s.conn.join(code, 'S', true);
    srv.clock.advance(50);
    const p = new Bot(srv.hub, srv.clock, 'Q');
    p.conn.join(code, 'Q');
    srv.clock.advance(50);
    host.conn.leave();
    srv.clock.advance(100);
    expect(s.room!.hostId).toBe(p.id);
    p.conn.leave();
    srv.clock.advance(100);
    expect(s.room!.hostId).toBe(s.id);
    expect(bots.length).toBe(1);
  });

  it('empty room: removed 10 s after the last connection drops; a resume inside keeps it', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    for (const b of bots) b.goOffline();
    srv.clock.advance(EMPTY_ROOM_MS - 2000);
    expect(srv.registry.room(code)).toBeDefined();
    bots[0].goOnline();
    srv.clock.advance(4000);
    expect(srv.registry.room(code)).toBeDefined();
    bots[0].goOffline();
    srv.clock.advance(EMPTY_ROOM_MS + 5000);
    expect(srv.registry.roomCount).toBe(0);
    expect(srv.hub.sessionCount).toBe(0);
  });

  it('lobby: a dropped player keeps the seat and name for LOBBY_SEAT_HOLD_MS, the host role moves at 10 s', () => {
    const srv = server();
    const { bots, code } = room(srv, 2);
    bots[0].goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 2000);
    expect(bots[1].room!.hostId).toBe(bots[1].id);
    expect(bots[1].room!.players.map((p) => p.name)).toEqual(['P0', 'P1']);
    const held = new Bot(srv.hub, srv.clock, 'p0');
    held.conn.join(code, 'p0', true);
    srv.clock.advance(50);
    expect(held.of('error')).toMatchObject([{ code: 'nameTaken', detail: 'held' }]);
    srv.clock.advance(LOBBY_SEAT_HOLD_MS);
    expect(bots[1].room!.players.map((p) => p.name)).toEqual(['P1']);
    const again = new Bot(srv.hub, srv.clock, 'P0');
    again.conn.join(code, 'P0');
    srv.clock.advance(50);
    expect(again.of('welcome').length).toBe(1);
  });

  it('a held seat counts toward the six seats', () => {
    const srv = server();
    const { bots, code } = room(srv, MAX_PLAYERS);
    bots[3].goOffline();
    srv.clock.advance(RECONNECT_GRACE_MS + 2000);
    const late = new Bot(srv.hub, srv.clock, 'Late');
    late.conn.join(code, 'Late');
    srv.clock.advance(50);
    expect(late.of('welcome')[0].spectator).toBe(true);
  });
});

describe('rooms: abuse', () => {
  it('board relays are capped per player per second', () => {
    const srv = server();
    const { bots, host } = room(srv, 2, { dieAfterMs: [1e9, 1e9], attackEveryMs: 1e9 });
    readyAll(srv, bots);
    host.send({ t: 'start' });
    srv.clock.advance(COUNTDOWN_MS + 100);
    let relayed = 0;
    bots[1].conn.on('board', () => relayed++);
    const cells = encodeBoard(Array.from({ length: 200 }, () => 0));
    for (let i = 0; i < 200; i++) bots[0].send({ t: 'board', cells, pending: 0, pieces: i, hold: null });
    srv.clock.advance(100);
    expect(relayed).toBeGreaterThan(0);
    expect(relayed).toBeLessThanOrEqual(60);
  });
});
