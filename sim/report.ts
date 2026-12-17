import { SUDDEN_DEATH_START_MS, type Handicap } from '../shared/index.ts';
import { parseSkill, type Skill, SKILLS } from './bot.ts';
import { FAULT_PRESETS, type FaultPlan, makeRng } from './faults.ts';
import { type MatchConfig, type MatchResult, runMatch } from './harness.ts';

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
  /** Chance per player of each handicap half (send / receive); 0 = none. */
  handicapRate?: number;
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
export function lineup(seed: number, o: Pick<RunOptions, 'players' | 'skills' | 'handicapRate' | 'winsToMatch' | 'faults' | 'server'>): MatchConfig {
  const rnd = makeRng(seed * 2654435761 + 17);
  let n = o.players;
  if (!n) {
    const r = rnd();
    n = r < 0.15 ? 2 : r < 0.35 ? 3 : r < 0.6 ? 4 : r < 0.8 ? 5 : 6;
  }
  const pool: Skill[] = ['low', 'mid', 'high'].map((k) => SKILLS[k]);
  const rate = o.handicapRate ?? 0.25;
  const players = Array.from({ length: n }, (_, i) => {
    const skill = o.skills?.length ? parseSkill(o.skills[i % o.skills.length]) : pool[Math.floor(rnd() * pool.length)];
    const handicap: Handicap = { send: rnd() < rate ? 0.5 : 1, receive: rnd() < rate ? 0.5 : 1 };
    return { name: `P${i + 1}`, skill, handicap };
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
  const handKey = (s: Seat) => (s.p.halfSend && s.p.halfReceive ? 'send½ + receive½' : s.p.halfSend ? 'send½' : s.p.halfReceive ? 'receive½' : 'none');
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
    byHandicap: groupBy(seats, handKey, ['none', 'send½', 'receive½', 'send½ + receive½']),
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
  L.push('By player count');
  for (const p of s.byPlayers) L.push(`  ${p.players} players: ${p.matches} matches, mean round ${f1(p.roundLengthS)}s, sudden death ${pct(p.suddenDeathShare)}`);
  if (s.faults.disconnects) L.push('', `Faults: ${s.faults.disconnects} disconnects, ${s.faults.resumes} resumes, ${s.faults.resent} resent frames`);
  return L.join('\n');
}

export { FAULT_PRESETS };
