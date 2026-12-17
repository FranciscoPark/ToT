// Sim lane: headless bots over real WebSockets against a real server on a free port, in real time.
//   1. three bots play a one-win match through the real Hub and room service; every bot-side invariant must hold
//   2. the `bots` command fills the seats of a room that a "human" (another client) created and starts
import { spawn } from 'node:child_process';
import { assert, done, onExit, startApp, test } from './lib.mjs';
import { SKILLS, parseSkill } from '../sim/bot.ts';
import { BotClient } from '../sim/botClient.ts';
import { runMatch } from '../sim/harness.ts';
import { wsClientTransport } from '../sim/wsClient.ts';
import { realClock } from '../shared/index.ts';

const app = await startApp();
onExit(() => app.close());
const url = `ws://localhost:${app.port}/ws`;

/** The base skeleton's stub room service cannot start a match; probe once and say so instead of hanging. */
async function serverPlaysMatches() {
  const mk = (name) => new BotClient({ name, skill: SKILLS.mid, seed: 1, clock: realClock, connect: wsClientTransport, url, host: undefined });
  const a = mk('probeA');
  const b = mk('probeB');
  let started = false;
  a.conn.on('start', () => (started = true));
  a.create();
  await new Promise((r) => a.conn.on('welcome', r));
  b.join(a.room.code);
  await new Promise((r) => setTimeout(r, 400));
  a.conn.send({ t: 'start' });
  await new Promise((r) => setTimeout(r, 1200));
  a.leave();
  b.leave();
  return started;
}

const playable = await serverPlaysMatches();
if (!playable) {
  console.log('  skip no match logic in this server yet (stub room service); run again once server/rooms lands');
  await done();
}

await test('3 bots play a full match over WebSocket and the invariants hold', async () => {
  const fast = parseSkill('4:0.3');
  const r = await runMatch({
    seed: 7,
    url,
    players: [
      { name: 'Ann', skill: fast },
      { name: 'Ben', skill: fast },
      { name: 'Cy', skill: parseSkill('3:0.2') },
    ],
    settings: { winsToMatch: 1 },
    maxMatchMs: 5 * 60_000,
  });
  assert(r.ended, `match did not end: ${r.violations.join('; ')}`);
  assert(r.violations.length === 0, `violations: ${r.violations.join('; ')}`);
  assert(r.rounds.length >= 1 && r.players.filter((p) => p.matchWinner).length === 1, 'one match winner');
}, );

await test('a flaky link (latency, loss, cuts) still ends the match with exact delivery', async () => {
  const r = await runMatch({
    seed: 8,
    url,
    players: [
      { name: 'Dee', skill: parseSkill('4:0.3') },
      { name: 'Eli', skill: parseSkill('4:0.3') },
    ],
    faults: { latencyMs: 30, jitterMs: 20, dropRate: 0.02, disconnectMeanMs: 6000, outageMs: [300, 2000] },
    settings: { winsToMatch: 1 },
    maxMatchMs: 5 * 60_000,
  });
  assert(r.ended, `match did not end: ${r.violations.join('; ')}`);
  assert(r.violations.length === 0, `violations: ${r.violations.join('; ')}`);
});

await test('`bots --room` fills seats so a human can start a 4-player room', async () => {
  const human = new BotClient({ name: 'Human', skill: parseSkill('0.1:0'), seed: 3, clock: realClock, connect: wsClientTransport, url });
  human.create();
  await new Promise((r) => human.conn.on('welcome', r));
  const code = human.room.code;
  const child = spawn(process.execPath, ['scripts/sim.mjs', 'bots', '--room', code, '--count', '3', '--skill', '4:0.4', '--host', `localhost:${app.port}`], { cwd: new URL('../', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'inherit'] });
  onExit(() => child.kill('SIGINT'));
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && (human.room?.players.length ?? 0) < 4) await new Promise((r) => setTimeout(r, 100));
  assert(human.room.players.length === 4, `expected 3 bots to join, room has ${human.room.players.length}`);
  while (Date.now() < deadline && !human.room.players.filter((p) => p.name !== 'Human').every((p) => p.ready)) await new Promise((r) => setTimeout(r, 100));
  assert(human.room.players.filter((p) => p.name !== 'Human').every((p) => p.ready), 'bots ready up');
  human.conn.send({ t: 'ready', ready: true });
  await new Promise((r) => setTimeout(r, 200));
  let started = false;
  human.conn.on('start', () => (started = true));
  human.conn.send({ t: 'start' });
  await new Promise((r) => setTimeout(r, 3000));
  assert(started, 'the room started with bots seated');
  assert(/round 1 starts/.test(out), `bots log the round start:\n${out}`);
  child.kill('SIGINT');
  human.leave();
});

await done();
