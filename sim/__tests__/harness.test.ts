import { describe, expect, it } from 'vitest';
import { SKILLS } from '../bot.ts';
import { FAULT_PRESETS } from '../faults.ts';
import { type MatchConfig, runMatch } from '../harness.ts';

const cast = (n: number): MatchConfig['players'] => ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, n).map((name, i) => ({ name, skill: [SKILLS.mid, SKILLS.high, SKILLS.low][i % 3] }));

describe('runMatch (in process, virtual clock)', () => {
  it('plays a full 3-player match and every invariant holds', async () => {
    const r = await runMatch({ seed: 1, server: 'mock', players: cast(3), settings: { winsToMatch: 2 } });
    expect(r.violations).toEqual([]);
    expect(r.ended).toBe(true);
    expect(r.rounds.length).toBeGreaterThanOrEqual(2);
    expect(r.rounds.every((x) => x.winner)).toBe(true);
    expect(r.players.filter((p) => p.matchWinner)).toHaveLength(1);
    // Fifteen virtual minutes in well under a real minute.
    expect(r.wallMs).toBeLessThan(20_000);
  });

  it('is deterministic for a seed', async () => {
    const run = () => runMatch({ seed: 9, server: 'mock', players: cast(4), settings: { winsToMatch: 1 } });
    const [a, b] = [await run(), await run()];
    expect(a.rounds).toEqual(b.rounds);
    expect(a.players.map((p) => p.sent)).toEqual(b.players.map((p) => p.sent));
  });

  it('applies handicaps through the server', async () => {
    const players = cast(2).map((p, i) => ({ ...p, handicap: i === 0 ? { send: 0.5 as const, receive: 1 as const } : undefined }));
    const r = await runMatch({ seed: 2, server: 'mock', players, settings: { winsToMatch: 1 } });
    expect(r.violations).toEqual([]);
    expect(r.players[0].halfSend).toBe(true);
  });

  for (const preset of ['lag', 'lossy', 'flaky', 'brutal'] as const) {
    it(`keeps delivery exact under "${preset}" faults`, async () => {
      for (const seed of [3, 4]) {
        const r = await runMatch({ seed, server: 'mock', players: cast(6), faults: FAULT_PRESETS[preset], settings: { winsToMatch: 1 } });
        expect(r.violations, `seed ${seed}`).toEqual([]);
        expect(r.ended).toBe(true);
      }
    });
  }

  it('really cuts and resumes connections under flaky faults', async () => {
    const r = await runMatch({ seed: 6, server: 'mock', players: cast(4), faults: FAULT_PRESETS.flaky, settings: { winsToMatch: 2 } });
    expect(r.faults.disconnects).toBeGreaterThan(5);
    expect(r.faults.resumes).toBeGreaterThan(0);
    expect(r.violations).toEqual([]);
  });
});

describe('a match that cannot finish', () => {
  it('is reported, not hidden', async () => {
    const r = await runMatch({ seed: 1, server: 'mock', players: cast(2), settings: { winsToMatch: 5 }, maxMatchMs: 20_000 });
    expect(r.ended).toBe(false);
    expect(r.violations.some((v) => /did not end/.test(v))).toBe(true);
  });
});
