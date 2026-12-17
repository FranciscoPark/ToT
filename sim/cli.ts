import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanCode, realClock, WS_PATH } from '../shared/index.ts';
import { parseSkill } from './bot.ts';
import { BotClient } from './botClient.ts';
import { FAULT_PRESETS, type FaultPlan, makeRng, withFaults } from './faults.ts';
import { type MatchResult, runMatch } from './harness.ts';
import { lineup, parseShard, renderSummary, runShard, summarize } from './report.ts';
import { wsClientTransport } from './wsClient.ts';

const HELP = `ToT simulator

  npm run sim -- run   [--seeds 50] [--from 1] [--shard 1/4] [--jobs 4] [--players 2-6] [--skills low,mid,high]
                       [--lineup high+s,low+r@manual] [--targeting random|retaliate|manual|mixed]
                       [--faults none|lag|lossy|flaky|brutal|longcut] [--wins 3] [--handicap-rate 0.25] [--handicap-step 0.5|0.75] [--server real|mock] [--out file.json] [--json]
      Balance report over many seeded matches, in process on a virtual clock. --jobs n runs n shards in parallel
      processes and merges them; --shard i/n runs one shard (write it with --out, merge with "merge").
      Exits 1 if any invariant is violated.
  npm run sim -- merge file.json [file.json ...] [--json]
      Merge shard files into one summary.
  npm run sim -- play  --url ws://host:port/ws [--players 3] [--skills mid] [--faults lag] [--wins 1] [--seed 1]
      One match against a running server over real WebSockets, in real time, with the same invariant checks.
  npm run sim -- soak  --url ws://host:port/ws [--rooms 3] [--minutes 10] [--players 6] [--faults flaky] [--wins 1]
      Soak: several rooms of bots play back to back over real WebSockets for the given wall-clock minutes; every match is
      checked. Exits 1 on any violation or match that does not end.
  npm run bots -- --room ABCD --count 5 --skill mid [--host localhost:5173] [--faults lag] [--create]
      Fill seats of a room with bots (so one human can test a 6-player room). They ready up, play, and rematch
      until you press Ctrl+C. --create makes the room and prints its code instead of joining one.
`;

function parseArgs(argv: string[]): { cmd: string; flags: Map<string, string>; rest: string[] } {
  const [cmd = 'help', ...tail] = argv;
  const flags = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < tail.length; i++) {
    const a = tail[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = tail[i + 1];
      if (next === undefined || next.startsWith('--')) flags.set(k, 'true');
      else {
        flags.set(k, next);
        i++;
      }
    } else rest.push(a);
  }
  return { cmd, flags, rest };
}

function faultsOf(name: string | undefined): FaultPlan | undefined {
  if (!name) return undefined;
  const p = FAULT_PRESETS[name];
  if (!p) throw new Error(`unknown --faults "${name}" (${Object.keys(FAULT_PRESETS).join(', ')})`);
  return p;
}

function num(flags: Map<string, string>, k: string, d: number): number {
  const v = flags.get(k);
  if (v === undefined) return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${k} needs a number`);
  return n;
}

export async function main(argv: string[]): Promise<number> {
  const { cmd, flags, rest } = parseArgs(argv);
  try {
    switch (cmd) {
      case 'run':
        return await cmdRun(flags);
      case 'merge':
        return cmdMerge(flags, rest);
      case 'play':
        return await cmdPlay(flags);
      case 'soak':
        return await cmdSoak(flags);
      case 'bots':
        return await cmdBots(flags);
      default:
        console.log(HELP);
        return cmd === 'help' || flags.has('help') ? 0 : 2;
    }
  } catch (e) {
    console.error(`sim: ${(e as Error).message}`);
    return 2;
  }
}

function playersOf(flags: Map<string, string>): number | undefined {
  const p = flags.get('players');
  if (!p) return undefined;
  const n = Number(p);
  if (!(n >= 2 && n <= 6)) throw new Error('--players is 2-6');
  return n;
}

function handicapStepOf(v: string | undefined): 0.5 | 0.75 | undefined {
  if (v === undefined) return undefined;
  if (v === '0.5' || v === '50') return 0.5;
  if (v === '0.75' || v === '75') return 0.75;
  throw new Error('--handicap-step is 0.5 or 0.75');
}

async function cmdRun(flags: Map<string, string>): Promise<number> {
  const seeds = num(flags, 'seeds', 50);
  const from = num(flags, 'from', 1);
  const jobs = num(flags, 'jobs', 1);
  const opts = {
    from,
    seeds,
    players: playersOf(flags),
    skills: flags.get('skills')?.split(','),
    lineup: flags.get('lineup'),
    targeting: flags.get('targeting') as 'random' | 'retaliate' | 'manual' | 'mixed' | undefined,
    faults: faultsOf(flags.get('faults')),
    winsToMatch: num(flags, 'wins', 3),
    handicapRate: flags.has('handicap-rate') ? num(flags, 'handicap-rate', 0.25) : undefined,
    handicapStep: handicapStepOf(flags.get('handicap-step')),
    server: (flags.get('server') as 'real' | 'mock' | undefined) ?? undefined,
  };
  let matches: MatchResult[];
  if (jobs > 1 && !flags.has('shard')) {
    matches = await runParallel(jobs, flags);
  } else {
    const shard = parseShard(flags.get('shard'));
    let done = 0;
    matches = await runShard({
      ...opts,
      shard,
      onMatch: (r, seed) => {
        done++;
        if (flags.has('verbose')) console.error(`seed ${seed}: ${r.ended ? 'ok' : 'NOT ENDED'} ${r.rounds.length} rounds ${(r.matchMs / 1000).toFixed(0)}s ${r.wallMs}ms${r.violations.length ? ' VIOLATIONS' : ''}`);
        else if (done % 10 === 0) process.stderr.write(`\r${done} matches...`);
      },
    });
    if (!flags.has('verbose')) process.stderr.write('\r');
  }
  const out = flags.get('out');
  if (out) writeFileSync(out, JSON.stringify({ version: 1, matches }));
  if (!flags.has('out') || flags.has('summary')) report(matches, flags);
  return summarize(matches).violations.length === 0 ? 0 : 1;
}

function report(matches: MatchResult[], flags: Map<string, string>) {
  const s = summarize(matches);
  console.log(flags.has('json') ? JSON.stringify(s, null, 2) : renderSummary(s));
}

function cmdMerge(flags: Map<string, string>, files: string[]): number {
  if (files.length === 0) throw new Error('merge needs shard files');
  const matches: MatchResult[] = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).matches as MatchResult[]);
  matches.sort((a, b) => a.seed - b.seed);
  report(matches, flags);
  return summarize(matches).violations.length === 0 ? 0 : 1;
}

async function runParallel(jobs: number, flags: Map<string, string>): Promise<MatchResult[]> {
  const dir = mkdtempSync(join(tmpdir(), 'tot-sim-'));
  const script = fileURLToPath(new URL('../scripts/sim.mjs', import.meta.url));
  const passthrough: string[] = [];
  for (const [k, v] of flags) if (!['jobs', 'shard', 'out', 'json', 'summary'].includes(k)) passthrough.push(`--${k}`, v);
  try {
    const files = Array.from({ length: jobs }, (_, k) => join(dir, `shard-${k + 1}.json`));
    await Promise.all(
      files.map(
        (file, k) =>
          new Promise<void>((resolve, reject) => {
            const child = spawn(process.execPath, [script, 'run', ...passthrough, '--shard', `${k + 1}/${jobs}`, '--out', file], { stdio: ['ignore', 'ignore', 'inherit'] });
            child.on('exit', (code) => (code === 0 || code === 1 ? resolve() : reject(new Error(`shard ${k + 1}/${jobs} exited with ${code}`))));
            child.on('error', reject);
          }),
      ),
    );
    const all = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).matches as MatchResult[]);
    return all.sort((a, b) => a.seed - b.seed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function wsUrl(flags: Map<string, string>): string {
  const u = flags.get('url');
  if (u) return u;
  const host = flags.get('host') ?? 'localhost:5173';
  return `ws://${host}${WS_PATH}`;
}

async function cmdPlay(flags: Map<string, string>): Promise<number> {
  const url = wsUrl(flags);
  const seed = num(flags, 'seed', 1);
  const cfg = lineup(seed, { players: playersOf(flags) ?? 3, skills: flags.get('skills')?.split(','), faults: faultsOf(flags.get('faults')), winsToMatch: num(flags, 'wins', 1), handicapRate: 0 });
  console.error(`playing ${cfg.players.length} bots on ${url} (real time, first to ${cfg.settings?.winsToMatch} wins)...`);
  const r = await runMatch({ ...cfg, url, maxMatchMs: num(flags, 'max-minutes', 20) * 60_000 });
  console.log(renderSummary(summarize([r])));
  return r.violations.length === 0 && r.ended ? 0 : 1;
}

async function cmdSoak(flags: Map<string, string>): Promise<number> {
  const url = wsUrl(flags);
  const rooms = num(flags, 'rooms', 3);
  const minutes = num(flags, 'minutes', 10);
  const players = playersOf(flags) ?? 6;
  const plan = faultsOf(flags.get('faults'));
  const wins = num(flags, 'wins', 1);
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: MatchResult[] = [];
  const stamp = () => `${((Date.now() - t0) / 60_000).toFixed(1)}m`;
  console.error(`soak: ${rooms} rooms x ${players} bots on ${url} for ${minutes} min${plan ? ` (faults ${flags.get('faults')})` : ''}`);
  await Promise.all(
    Array.from({ length: rooms }, async (_, room) => {
      for (let k = 0; Date.now() < deadline; k++) {
        const seed = 1000 * (room + 1) + k;
        const cfg = lineup(seed, { players, faults: plan, winsToMatch: wins, targeting: 'mixed' });
        const r = await runMatch({ ...cfg, url, maxMatchMs: 10 * 60_000 });
        results.push(r);
        console.error(`${stamp()} room ${room + 1} seed ${seed}: ${r.ended ? 'ended' : 'NOT ENDED'}, ${r.rounds.length} round(s), ${(r.matchMs / 1000).toFixed(0)}s, cuts ${r.faults.disconnects}/${r.faults.resumes} resumed${r.violations.length ? `, VIOLATIONS: ${r.violations.join('; ')}` : ''}`);
      }
    }),
  );
  const s = summarize(results);
  console.log(`soak done after ${stamp()}: ${s.matches} matches, ${s.roundsPlayed} rounds, ${s.faults.disconnects} cuts, ${s.faults.resumes} resumes, ${s.violations.length} violations, ${s.matches - s.finished} unfinished`);
  for (const v of s.violations) console.log(`  seed ${v.seed}: ${v.text}`);
  return s.violations.length === 0 && s.finished === s.matches ? 0 : 1;
}

async function cmdBots(flags: Map<string, string>): Promise<number> {
  const url = wsUrl(flags);
  const count = num(flags, 'count', 1);
  const skill = parseSkill(flags.get('skill') ?? 'mid');
  const plan = faultsOf(flags.get('faults')) ?? {};
  const create = flags.has('create');
  const room = flags.get('room');
  const code = room ? cleanCode(room) : null;
  if (!create && !code) throw new Error('give --room ABCD (or --create to make one)');
  if (room && !code) throw new Error(`"${room}" is not a room code`);
  const rnd = makeRng(Date.now());
  const tag = Math.floor(rnd() * 90 + 10);
  const bots: BotClient[] = [];
  const say = (b: BotClient, s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${b.name.padEnd(8)} ${s}`);
  let roomCode = code;

  const make = (i: number) => {
    const initial = /^[a-z]/.test(skill.name) ? skill.name[0].toUpperCase() : 'C';
    const name = `${initial}Bot${tag}${i + 1}`.slice(0, 12);
    let settled = false;
    const b = new BotClient({
      name,
      skill,
      seed: Date.now() + i,
      clock: realClock,
      rematch: true,
      connect: (u) => {
        const raw = wsClientTransport(u);
        settled = false;
        return plan.latencyMs || plan.dropRate ? withFaults(raw, plan, realClock, rnd, () => settled) : raw;
      },
      url,
    });
    b.conn.on('welcome', (m) => {
      settled = true;
      say(b, `in room ${m.room.code} as ${m.you}${m.resumed ? ' (resumed)' : ''}`);
    });
    b.conn.on('start', (m) => say(b, `round ${m.round} starts`));
    b.conn.on('roundEnd', (m) => say(b, `round ${m.round} over, winner ${m.winner ?? 'none'}`));
    b.conn.on('matchEnd', (m) => say(b, `match over, winner ${m.winner}; asking for a rematch`));
    b.conn.on('error', (m) => say(b, `server error: ${m.code}`));
    return b;
  };

  for (let i = 0; i < count; i++) {
    const b = make(i);
    bots.push(b);
    if (create && i === 0) {
      b.create();
      await new Promise<void>((res) => b.conn.on('welcome', (m) => (roomCode = m.room.code, res())));
      console.log(`\nRoom ${roomCode}. Join it in the browser, then press start. Ctrl+C stops the bots.\n`);
    } else b.join(roomCode!);
    await new Promise((r) => setTimeout(r, 150));
  }
  await new Promise<void>((resolve) => {
    const stop = () => {
      for (const b of bots) b.leave();
      setTimeout(resolve, 200);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return 0;
}
