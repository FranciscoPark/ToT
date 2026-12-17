import { describe, expect, it } from 'vitest';
import type { BotClient, RoundLog } from '../botClient.ts';
import type { MatchConfig, MatchResult } from '../harness.ts';
import { checkInvariants, type DeliveryTap } from '../invariants.ts';

const log = (round: number, o: Partial<RoundLog> = {}): RoundLog => ({ round, startedAt: 0, attackSent: 0, attacks: 0, garbageReceived: 0, garbageMsgs: 0, duplicates: 0, pieces: 0, gross: 0, cancelled: 0, garbageIn: 0, diedAt: null, standings: null, winner: undefined, ...o });

function fakeBot(name: string, id: string, logs: RoundLog[], extra: Partial<Record<string, unknown>> = {}): BotClient {
  return { name, me: id, rounds: new Map(logs.map((l) => [l.round, l])), errors: [], matchEnds: 1, matchWinner: 'a', wins: { a: 1, b: 0 }, conn: { state: { status: 'connected' } }, ...extra } as unknown as BotClient;
}

const cfg = { seed: 1, players: [], settings: { winsToMatch: 1 } } as unknown as MatchConfig;
const nameOf = (id: string | null | undefined) => id ?? null;
const standings = [
  { player: 'a', place: 1, sent: 3, survivedMs: 1000 },
  { player: 'b', place: 2, sent: 0, survivedMs: 800 },
];
const result = (o: Partial<MatchResult> = {}): MatchResult => ({
  seed: 1,
  players: [
    { name: 'a', skill: 'mid', pps: 1, halfSend: false, halfReceive: false, sendMult: 1, recvMult: 1, seat: 0, roundWins: 1, matchWinner: true, sent: 3, survivedMs: 1000, garbageReceived: 0, attackSent: 3, gross: 3, cancelled: 0, garbageIn: 0, target: 'random' },
    { name: 'b', skill: 'mid', pps: 1, halfSend: false, halfReceive: false, sendMult: 1, recvMult: 1, seat: 1, roundWins: 0, matchWinner: false, sent: 0, survivedMs: 800, garbageReceived: 3, attackSent: 0, gross: 0, cancelled: 0, garbageIn: 3, target: 'random' },
  ],
  rounds: [{ round: 1, lengthMs: 1000, winner: 'a', standings: [{ name: 'a', place: 1, sent: 3, survivedMs: 1000 }, { name: 'b', place: 2, sent: 0, survivedMs: 800 }] }],
  matchMs: 1000,
  ended: true,
  violations: [],
  faults: { disconnects: 0, resumes: 0, framesDelivered: 0, resent: 0 },
  wallMs: 1,
  ...o,
});

function setup(over: { aLog?: Partial<RoundLog>; bLog?: Partial<RoundLog>; tap?: DeliveryTap | null; res?: Partial<MatchResult> } = {}) {
  const a = fakeBot('a', 'a', [log(1, { attacks: 2, attackSent: 3, standings, winner: 'a', ...over.aLog })]);
  const b = fakeBot('b', 'b', [log(1, { garbageMsgs: 2, garbageReceived: 3, standings, winner: 'a', ...over.bLog })], { matchWinner: 'a' });
  const tap: DeliveryTap | null =
    over.tap === undefined
      ? { attacksHandled: new Map([['a', { msgs: 2, lines: 3 }]]), garbageSent: new Map([['b', { msgs: 2, lines: 3 }]]) }
      : over.tap;
  return checkInvariants({ cfg, bots: [a, b], result: result(over.res), tap, graceMs: 10_000, nameOf });
}

describe('checkInvariants', () => {
  it('passes a clean run', () => {
    expect(setup()).toEqual([]);
  });

  it('flags garbage the server sent that the bot never got (sent != received)', () => {
    const v = setup({ bLog: { garbageMsgs: 1, garbageReceived: 1 } });
    expect(v.join('\n')).toMatch(/b: server sent 2 garbage messages \/ 3 lines, received 1 \/ 1/);
  });

  it('flags attacks the server received twice or never', () => {
    const v = setup({ tap: { attacksHandled: new Map([['a', { msgs: 3, lines: 4 }]]), garbageSent: new Map([['b', { msgs: 2, lines: 3 }]]) } });
    expect(v.join('\n')).toMatch(/a: sent 2 attacks \/ 3 lines, server received 3 \/ 4/);
  });

  it('flags duplicate garbage ids', () => {
    expect(setup({ bLog: { duplicates: 2 } }).join('\n')).toMatch(/2 duplicate garbage/);
  });

  it('flags garbage out of thin air even without a tap', () => {
    const v = setup({ tap: null, aLog: { attackSent: 0, attacks: 0 }, bLog: { garbageReceived: 50 } });
    expect(v.join('\n')).toMatch(/garbage created from nothing/);
  });

  it('flags two winners, a winner that is not first, and a match that did not end', () => {
    const two = [{ name: 'a', place: 1, sent: 0, survivedMs: 1 }, { name: 'b', place: 1, sent: 0, survivedMs: 1 }];
    expect(setup({ res: { rounds: [{ round: 1, lengthMs: 1, winner: 'a', standings: two }] } }).join('\n')).toMatch(/2 winners/);
    const wrong = [{ name: 'b', place: 1, sent: 0, survivedMs: 1 }, { name: 'a', place: 2, sent: 0, survivedMs: 1 }];
    expect(setup({ res: { rounds: [{ round: 1, lengthMs: 1, winner: 'a', standings: wrong }] } }).join('\n')).toMatch(/not first/);
    expect(setup({ res: { ended: false } }).join('\n')).toMatch(/did not end/);
  });

  it('counts a draw (no winner) as allowed, not a failure', () => {
    const draw = [{ name: 'a', place: 2, sent: 0, survivedMs: 1 }, { name: 'b', place: 2, sent: 0, survivedMs: 1 }];
    const v = setup({ res: { rounds: [{ round: 1, lengthMs: 1, winner: null, standings: draw }] } });
    expect(v.join('\n')).not.toMatch(/winners|first|gap/);
  });
});
