import { describe, expect, it } from 'vitest';
import { lineup, parseShard, runShard, summarize } from '../report.ts';

describe('handicap step option', () => {
  it('random handicaps use the chosen step (default 0.5, or 0.75)', () => {
    const steps = (o: Parameters<typeof lineup>[1]) => new Set(Array.from({ length: 30 }, (_, s) => lineup(s + 1, { handicapRate: 1, ...o }).players.flatMap((p) => [p.handicap!.send, p.handicap!.receive])).flat());
    expect([...steps({})]).toEqual([0.5]);
    expect([...steps({ handicapStep: 0.75 })]).toEqual([0.75]);
  });
});

describe('lineup', () => {
  it('is deterministic per seed and varies across seeds', () => {
    const a = lineup(5, {});
    expect(lineup(5, {})).toEqual(a);
    const sizes = new Set(Array.from({ length: 40 }, (_, s) => lineup(s + 1, {}).players.length));
    expect(sizes.size).toBeGreaterThan(2);
    expect([...sizes].every((n) => n >= 2 && n <= 6)).toBe(true);
  });

  it('honours fixed players and skills', () => {
    const c = lineup(1, { players: 4, skills: ['low', 'high'], handicapRate: 0 });
    expect(c.players.map((p) => p.skill.name)).toEqual(['low', 'high', 'low', 'high']);
    expect(c.players.every((p) => p.handicap?.send === 1 && p.handicap?.receive === 1)).toBe(true);
  });
});

describe('shards', () => {
  it('parses i/n and rejects nonsense', () => {
    expect(parseShard('2/4')).toEqual({ i: 2, n: 4 });
    expect(() => parseShard('0/4')).toThrow();
    expect(() => parseShard('5/4')).toThrow();
    expect(() => parseShard('x')).toThrow();
  });

  it('shards partition the seeds and merge to the whole run', async () => {
    const base = { from: 1, seeds: 4, players: 2, skills: ['mid'], server: 'mock' as const, winsToMatch: 1 };
    const whole = await runShard(base);
    const s1 = await runShard({ ...base, shard: { i: 1, n: 2 } });
    const s2 = await runShard({ ...base, shard: { i: 2, n: 2 } });
    expect(s1.map((m) => m.seed)).toEqual([1, 3]);
    expect(s2.map((m) => m.seed)).toEqual([2, 4]);
    const merged = summarize([...s1, ...s2].sort((a, b) => a.seed - b.seed));
    const direct = summarize(whole);
    expect(merged.roundLengthS).toEqual(direct.roundLengthS);
    expect(merged.bySkill).toEqual(direct.bySkill);
    expect(direct.violations).toEqual([]);
  }, 60_000);
});

describe('summarize', () => {
  it('reports lengths, sudden-death share and win rates', async () => {
    const ms = await runShard({ from: 10, seeds: 6, players: 3, server: 'mock', winsToMatch: 1 });
    const s = summarize(ms);
    expect(s.finished).toBe(6);
    expect(s.roundLengthS.n).toBe(s.roundsPlayed);
    expect(s.suddenDeathShare).toBeGreaterThanOrEqual(0);
    expect(s.suddenDeathShare).toBeLessThanOrEqual(1);
    expect(s.roundLengthHist.reduce((a, h) => a + h.count, 0)).toBe(s.roundsPlayed);
    // Every finished match has exactly one winner, so match wins across all seats equal matches.
    expect(s.bySkill.reduce((a, g) => a + g.matchWins, 0)).toBe(6);
    expect(s.byHandicap.reduce((a, g) => a + g.seats, 0)).toBe(18);
  }, 60_000);
});

describe('--lineup', () => {
  it('parses skill, handicap flags and target mode', () => {
    const c = lineup(1, { lineup: 'high+s,1.0:0.1+r@manual,mid+s75+r75' });
    expect(c.players.map((p) => p.skill.name)).toEqual(['high', '1.0:0.1', 'mid']);
    expect(c.players[0].handicap).toEqual({ send: 0.5, receive: 1 });
    expect(c.players[1]).toMatchObject({ handicap: { send: 1, receive: 0.5 }, target: 'manual' });
    expect(c.players[2].handicap).toEqual({ send: 0.75, receive: 0.75 });
  });

  it('rejects unknown flags and targets', () => {
    expect(() => lineup(1, { lineup: 'high+x' })).toThrow(/handicap flag/);
    expect(() => lineup(1, { lineup: 'high@sideways' })).toThrow(/target/);
  });

  it('plays a fixed line-up against the real server and reports garbage and targeting', async () => {
    const ms = await runShard({ from: 3, seeds: 2, lineup: 'mid@retaliate,mid@manual,low', winsToMatch: 1, server: 'real' });
    const s = summarize(ms);
    expect(s.violations).toEqual([]);
    expect(s.byTarget.map((g) => g.key).sort()).toEqual(['manual', 'random', 'retaliate']);
    expect(s.garbage.received).toBeGreaterThanOrEqual(s.garbage.cancelled);
  }, 60_000);
});
