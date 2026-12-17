import { SUDDEN_DEATH_START_MS, type Handicap } from '../shared/index.ts';
import { parseSkill, type Skill, SKILLS } from './bot.ts';
import { FAULT_PRESETS, type FaultPlan, makeRng } from './faults.ts';
import { type MatchConfig, type MatchResult, type PlayerSpec, runMatch } from './harness.ts';

/*
 * Balance runs: a deterministic line-up per seed, run in a shard (`--shard i/n` takes the seeds with
 * (seed - first) % n == i - 1), and a summary that merges any number of shard files. Raw matches are kept in the
 * shard file so the merged numbers (percentiles, histograms) are exact, not averages of averages.
 */

export interface RunOptions {
  /** First seed and how many. */
  from: number;
  seeds: number;
  shard?: { i: number; n: number };
  /** Fixed player count; default: drawn per seed from 2-6. */
  players?: number;
  /** Fixed skills (cycled over the seats); default: drawn per player. */
  skills?: string[];
  /** Fixed line-up for every seed: comma list of `skill[+s][+r][@target]`, e.g. `high+s,low+r` (s = send half, r = receive half, target random|retaliate|manual). */
  lineup?: string;
  /** Target mode for every bot, or `mixed` for a random one per player. */
  targeting?: 'random' | 'retaliate' | 'manual' | 'mixed';
  /** Chance per player of each handicap half (send / receive); 0 = none. */
  handicapRate?: number;
  /** Step used by the random handicaps: 0.5 (default) or 0.75 (docs/BALANCE.md 4.5, 7.1). */
  handicapStep?: 0.5 | 0.75;
  winsToMatch?: number;
  faults?: FaultPlan;
  server?: 'real' | 'mock';
  onMatch?: (r: MatchResult, seed: number) => void;
}

export function parseShard(s: string | undefined): { i: number; n: number } | undefined {
  if (!s) return undefined;
  const m = /^(\d+)\/(\d+)$/.exec(s);
  const i = Number(m?.[1]);
  const n = Number(m?.[2]);
  if (!m || !(n >= 1 && i >= 1 && i <= n)) throw new Error(`bad --shard "${s}" (use i/n, 1-based, e.g. 2/4)`);
  return { i, n };
}

/** The match for a seed: who plays, at which skill, with which handicap. */
type Targets = 'random' | 'retaliate' | 'manual';

function parseLineup(spec: string): PlayerSpec[] {
  return spec.split(',').map((item, i) => {
    const [head, target] = item.split('@');
    const [skill, ...flags] = head.split('+');
    if (target && !['random', 'retaliate', 'manual'].includes(target)) throw new Error(`bad target "${target}" in --lineup`);
    // +s / +r halve what the player sends / receives; +s75 / +r75 scale by 0.75 (only a server that allows it accepts that).
    const mult = (k: 's' | 'r') => (flags.includes(k) ? 0.5 : flags.includes(`${k}75`) ? 0.75 : 1);
    for (const f of flags) if (!['s', 'r', 's75', 'r75'].includes(f)) throw new Error(`bad handicap flag "+${f}" in --lineup (use +s, +r, +s75, +r75)`);
    return { name: `P${i + 1}`, skill: parseSkill(skill), handicap: { send: mult('s'), receive: mult('r') } as Handicap, target: target as Targets | undefined };
  });
}

export function lineup(seed: number, o: Pick<RunOptions, 'players' | 'skills' | 'handicapRate' | 'handicapStep' | 'winsToMatch' | 'faults' | 'server' | 'lineup' | 'targeting'>): MatchConfig {
  const rnd = makeRng(seed * 2654435761 + 17);
  if (o.lineup) return { seed, players: parseLineup(o.lineup), settings: { winsToMatch: o.winsToMatch ?? 3 }, faults: o.faults, server: o.server };
  let n = o.players;
  if (!n) {
    const r = rnd();
    n = r < 0.15 ? 2 : r < 0.35 ? 3 : r < 0.6 ? 4 : r < 0.8 ? 5 : 6;
  }
  const pool: Skill[] = ['low', 'mid', 'high'].map((k) => SKILLS[k]);
  const rate = o.handicapRate ?? 0.25;
  const step = o.handicapStep ?? 0.5;
  const players = Array.from({ length: n }, (_, i) => {
    const skill = o.skills?.length ? parseSkill(o.skills[i % o.skills.length]) : pool[Math.floor(rnd() * pool.length)];
    const handicap: Handicap = { send: rnd() < rate ? step : 1, receive: rnd() < rate ? step : 1 };
    const target: Targets | undefined = o.targeting === 'mixed' ? (['random', 'retaliate', 'manual'] as const)[Math.floor(rnd() * 3)] : o.targeting;
    return { name: `P${i + 1}`, skill, handicap, target };
  });
  return { seed, players, settings: { winsToMatch: o.winsToMatch ?? 3 }, faults: o.faults, server: o.server };
}

export async function runShard(o: RunOptions): Promise<MatchResult[]> {
  const out: MatchResult[] = [];
  for (let k = 0; k < o.seeds; k++) {
    if (o.shard && k % o.shard.n !== o.shard.i - 1) continue;
    const seed = o.from + k;
    const r = await runMatch(lineup(seed, o));
    out.push(r);
    o.onMatch?.(r, seed);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

export interface Dist {
  n: number;
  mean: number;
  p10: number;
  p50: number;
  p90: number;
  p99: number;
  min: number;
  max: number;
}

export interface Group {
  key: string;
  /** Seats played in finished matches. */
  seats: number;
  matchWins: number;
  /** matchWins / seats. */
  matchWinRate: number;
  /** What an even field would give: mean of 1/players over the seats. */
  fairShare: number;
  roundWins: number;
  roundsPlayed: number;
  roundWinRate: number;
  /** Lines sent per minute survived. */
  attackPerMin: number;
  survivalS: number;
}

export interface Summary {
  matches: number;
  finished: number;
  /** Which room services produced these matches. */
  servers: Record<string, number>;
  violations: { seed: number; text: string }[];
  roundsPlayed: number;
  draws: number;
  roundLengthS: Dist;
  /** Round length histogram, 15 s buckets; the last bucket is everything above. */
  roundLengthHist: { fromS: number; count: number }[];
  matchLengthS: Dist;
  roundsPerMatch: Dist;
  suddenDeathShare: number;
  attackPerMin: number;
  bySkill: Group[];
  byHandicap: Group[];
  /** Lines cancelled against the own queue / lines received; lines that rose into the field. */
  garbage: { received: number; cancelled: number; rose: number; cancelShare: number; grossPerMin: number };
  byTarget: Group[];
  /** Two-player matches by line-up (strongest listed first), win rate of the first. */
  byMatchup: { key: string; matches: number; firstWinRate: number; meanRoundS: number }[];
  byPlayers: { players: number; matches: number; roundLengthS: number; suddenDeathShare: number }[];
  faults: { disconnects: number; resumes: number; resent: number };
}

function dist(xs: number[]): Dist {
  if (xs.length === 0) return { n: 0, mean: 0, p10: 0, p50: 0, p90: 0, p99: 0, min: 0, max: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, mean: s.reduce((a, b) => a + b, 0) / s.length, p10: q(0.1), p50: q(0.5), p90: q(0.9), p99: q(0.99), min: s[0], max: s[s.length - 1] };
}

type Seat = { match: MatchResult; p: MatchResult['players'][number]; roundsPlayed: number; roundWins: number };

function groupBy(seats: Seat[], keyOf: (s: Seat) => string, order: string[]): Group[] {
  const map = new Map<string, Seat[]>();
  for (const s of seats) {
    const k = keyOf(s);
    map.set(k, [...(map.get(k) ?? []), s]);
  }
  return [...map.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([key, ss]) => {
      const wins = ss.filter((s) => s.p.matchWinner).length;
      const rw = ss.reduce((a, s) => a + s.roundWins, 0);
      const rp = ss.reduce((a, s) => a + s.roundsPlayed, 0);
      const sent = ss.reduce((a, s) => a + s.p.sent, 0);
      const ms = ss.reduce((a, s) => a + s.p.survivedMs, 0);
      return {
        key,
        seats: ss.length,
        matchWins: wins,
        matchWinRate: wins / ss.length,
        fairShare: ss.reduce((a, s) => a + 1 / s.match.players.length, 0) / ss.length,
        roundWins: rw,
        roundsPlayed: rp,
        roundWinRate: rp ? rw / rp : 0,
        attackPerMin: ms ? sent / (ms / 60_000) : 0,
        survivalS: ss.length ? ms / 1000 / ss.length : 0,
      };
    });
}

function matchups(ms: MatchResult[]): Summary['byMatchup'] {
  const tag = (p: MatchResult['players'][number]) => `${p.skill}${p.halfSend ? ' send½' : ''}${p.halfReceive ? ' recv½' : ''}${p.sendMult && p.sendMult !== 1 && p.sendMult !== 0.5 ? ` send${p.sendMult}` : ''}${p.recvMult && p.recvMult !== 1 && p.recvMult !== 0.5 ? ` recv${p.recvMult}` : ''}`;
  const map = new Map<string, { wins: number; n: number; len: number; rounds: number }>();
  for (const m of ms.filter((x) => x.players.length === 2)) {
    const [a, b] = [...m.players].sort((x, y) => y.pps - x.pps || tag(x).localeCompare(tag(y)));
    const key = `${tag(a)} vs ${tag(b)}`;
    const e = map.get(key) ?? { wins: 0, n: 0, len: 0, rounds: 0 };
    e.n++;
    e.wins += a.matchWinner ? 1 : 0;
    e.len += m.rounds.reduce((t, r) => t + r.lengthMs, 0);
    e.rounds += m.rounds.length;
    map.set(key, e);
  }
  return [...map.entries()].map(([key, e]) => ({ key, matches: e.n, firstWinRate: e.wins / e.n, meanRoundS: e.rounds ? e.len / e.rounds / 1000 : 0 }));
}

export function summarize(matches: MatchResult[]): Summary {
  const finished = matches.filter((m) => m.ended && m.players.length > 0);
  const rounds = finished.flatMap((m) => m.rounds.map((r) => ({ m, r })));
  const lens = rounds.map((x) => x.r.lengthMs / 1000);
  const hist: { fromS: number; count: number }[] = [];
  const bucket = 15;
  const buckets = 21;
  for (let b = 0; b < buckets; b++) hist.push({ fromS: b * bucket, count: 0 });
  for (const l of lens) hist[Math.min(buckets - 1, Math.floor(l / bucket))].count++;

  const seats: Seat[] = finished.flatMap((m) =>
    m.players.map((p) => ({
      match: m,
      p,
      roundsPlayed: m.rounds.filter((r) => r.standings.some((s) => s.name === p.name)).length,
      roundWins: m.rounds.filter((r) => r.winner === p.name).length,
    })),
  );
  // 1 = none, 0.75 = "75%", 0.5 = "½" (older result files without sendMult fall back to the half flags).
  const stepLabel = (m: number | undefined, half: boolean) => (m === 0.75 ? '75%' : m === 0.5 || (m === undefined && half) ? '½' : '');
  const handKey = (s: Seat) => {
    const a = stepLabel(s.p.sendMult, s.p.halfSend);
    const b = stepLabel(s.p.recvMult, s.p.halfReceive);
    return a && b ? `send${a} + receive${b}` : a ? `send${a}` : b ? `receive${b}` : 'none';
  };
  const sent = seats.reduce((a, s) => a + s.p.sent, 0);
  const ms = seats.reduce((a, s) => a + s.p.survivedMs, 0);
  const sd = (rs: typeof rounds) => (rs.length ? rs.filter((x) => x.r.lengthMs >= SUDDEN_DEATH_START_MS).length / rs.length : 0);

  const byPlayers = [2, 3, 4, 5, 6]
    .map((n) => {
      const ms2 = finished.filter((m) => m.players.length === n);
      const rs = ms2.flatMap((m) => m.rounds.map((r) => ({ m, r })));
      return { players: n, matches: ms2.length, roundLengthS: rs.length ? rs.reduce((a, x) => a + x.r.lengthMs, 0) / rs.length / 1000 : 0, suddenDeathShare: sd(rs) };
    })
    .filter((x) => x.matches > 0);

  return {
    matches: matches.length,
    finished: finished.length,
    servers: matches.reduce<Record<string, number>>((a, m) => ((a[m.server] = (a[m.server] ?? 0) + 1), a), {}),
    violations: matches.flatMap((m) => m.violations.map((text) => ({ seed: m.seed, text }))),
    roundsPlayed: rounds.length,
    draws: rounds.filter((x) => x.r.winner === null).length,
    roundLengthS: dist(lens),
    roundLengthHist: hist,
    matchLengthS: dist(finished.map((m) => m.matchMs / 1000)),
    roundsPerMatch: dist(finished.map((m) => m.rounds.length)),
    suddenDeathShare: sd(rounds),
    attackPerMin: ms ? sent / (ms / 60_000) : 0,
    bySkill: groupBy(seats, (s) => s.p.skill, ['low', 'mid', 'high']),
    byHandicap: groupBy(seats, handKey, ['none', 'send75%', 'receive75%', 'send75% + receive75%', 'send½', 'receive½', 'send½ + receive½']),
    garbage: (() => {
      const received = seats.reduce((a, s) => a + s.p.garbageReceived, 0);
      const cancelled = seats.reduce((a, s) => a + s.p.cancelled, 0);
      return {
        received,
        cancelled,
        rose: seats.reduce((a, s) => a + s.p.garbageIn, 0),
        cancelShare: received ? cancelled / received : 0,
        grossPerMin: ms ? seats.reduce((a, s) => a + s.p.gross, 0) / (ms / 60_000) : 0,
      };
    })(),
    byTarget: groupBy(seats, (s) => s.p.target, ['random', 'retaliate', 'manual']),
    byMatchup: matchups(finished),
    byPlayers,
    faults: {
      disconnects: matches.reduce((a, m) => a + m.faults.disconnects, 0),
      resumes: matches.reduce((a, m) => a + m.faults.resumes, 0),
      resent: matches.reduce((a, m) => a + m.faults.resent, 0),
    },
  };
}

const f1 = (x: number) => x.toFixed(1);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function renderSummary(s: Summary): string {
  const L: string[] = [];
  const d = (name: string, x: Dist, unit = 's') => L.push(`  ${name.padEnd(16)} mean ${f1(x.mean)}${unit}  p10 ${f1(x.p10)}  p50 ${f1(x.p50)}  p90 ${f1(x.p90)}  p99 ${f1(x.p99)}  max ${f1(x.max)}  (n=${x.n})`);
  L.push(`Matches ${s.matches} (finished ${s.finished}), rounds ${s.roundsPlayed}, draws ${s.draws}, server: ${Object.entries(s.servers).map(([k, v]) => `${k} x${v}`).join(', ')}`);
  L.push(`Invariant violations: ${s.violations.length}`);
  for (const v of s.violations.slice(0, 20)) L.push(`  seed ${v.seed}: ${v.text}`);
  if (s.violations.length > 20) L.push(`  ... ${s.violations.length - 20} more`);
  L.push('');
  L.push('Lengths');
  d('round length', s.roundLengthS);
  d('match length', s.matchLengthS);
  d('rounds / match', s.roundsPerMatch, '');
  L.push(`  rounds reaching sudden death (>= ${SUDDEN_DEATH_START_MS / 1000}s): ${pct(s.suddenDeathShare)}`);
  L.push(`  attack per minute (lines sent / minute alive, all players): ${f1(s.attackPerMin)}`);
  L.push('');
  L.push('Round length histogram (15 s buckets)');
  const peak = Math.max(1, ...s.roundLengthHist.map((h) => h.count));
  for (const h of s.roundLengthHist) {
    const last = h === s.roundLengthHist[s.roundLengthHist.length - 1];
    L.push(`  ${String(h.fromS).padStart(3)}${last ? '+ ' : 's '} ${String(h.count).padStart(5)} ${'#'.repeat(Math.round((h.count / peak) * 40))}`);
  }
  L.push('');
  const table = (title: string, gs: Group[]) => {
    L.push(title);
    L.push('  ' + ['group'.padEnd(18), 'seats'.padStart(6), 'match win'.padStart(10), 'fair'.padStart(7), 'round win'.padStart(10), 'atk/min'.padStart(8), 'alive s'.padStart(8)].join(' '));
    for (const g of gs) L.push('  ' + [g.key.padEnd(18), String(g.seats).padStart(6), pct(g.matchWinRate).padStart(10), pct(g.fairShare).padStart(7), pct(g.roundWinRate).padStart(10), f1(g.attackPerMin).padStart(8), f1(g.survivalS).padStart(8)].join(' '));
    L.push('');
  };
  table('Win rate by skill (fair = what an even field would give)', s.bySkill);
  table('Win rate by handicap', s.byHandicap);
  table('Win rate by targeting mode', s.byTarget);
  const g = s.garbage;
  L.push(`Garbage: received ${g.received} lines, cancelled ${g.cancelled} (${pct(g.cancelShare)} of received), rose into the field ${g.rose}; gross attack ${f1(g.grossPerMin)} lines/min`);
  L.push('');
  if (s.byMatchup.length) {
    L.push('Two-player line-ups (win rate of the first listed)');
    for (const m of s.byMatchup) L.push(`  ${m.key.padEnd(34)} ${String(m.matches).padStart(4)} matches  first wins ${pct(m.firstWinRate).padStart(6)}  mean round ${f1(m.meanRoundS)}s`);
    L.push('');
  }
  L.push('By player count');
  for (const p of s.byPlayers) L.push(`  ${p.players} players: ${p.matches} matches, mean round ${f1(p.roundLengthS)}s, sudden death ${pct(p.suddenDeathShare)}`);
  if (s.faults.disconnects) L.push('', `Faults: ${s.faults.disconnects} disconnects, ${s.faults.resumes} resumes, ${s.faults.resent} resent frames`);
  return L.join('\n');
}

export { FAULT_PRESETS };
