// Server stability over real WebSockets: many rooms of scripted 6-player matches through a fault-injecting proxy
// (latency, jitter, sockets killed at random), drops inside and past the 10 s grace, a host that never comes back, and a
// flood of malformed frames from raw sockets. The books must balance: every attack reached the room service exactly
// once and in order, and garbage routed == garbage received with no duplicate ids.
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { browserSocket } from '../client/net/connection.ts';
import { wsTransport } from '../server/app.ts';
import { Bot, checkBooks, seeded, server } from '../server/__tests__/rooms-harness.ts';
import { MAX_MESSAGE_BYTES, PROTOCOL_VERSION, realClock, WS_PATH } from '../shared/index.ts';
import { assert, done, onExit, test } from './lib.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));

// --- The game server (real clock), with a wiretap on the room service (rooms-harness.ts) ------------------------
// Short phase lengths: the tests bound the work (attack budgets, explicit round ends), not the time, so a slow or busy
// machine only makes them slower, never wrong. The rule numbers are covered on fake time in server/__tests__.
// Long enough that a socket dropped for 1 s is surely back inside it (reconnect backoff + proxy latency + load).
const GRACE_MS = 8000;
const { hub, registry, tap, logs } = server({
  clock: realClock,
  seed: 11,
  timings: { countdownMs: 400, roundResultMs: 400, settleMs: 100, graceMs: GRACE_MS, matchEndMs: 3000, lobbyHoldMs: 10_000, emptyRoomMs: 3000 },
});
const http = createServer();
const wss = new WebSocketServer({ server: http, path: WS_PATH, maxPayload: MAX_MESSAGE_BYTES * 2 });
wss.on('connection', (ws) => hub.connect(wsTransport(ws)));
const port = await listen(http);
onExit(() => {
  hub.stop();
  for (const c of wss.clients) c.terminate();
  wss.close();
  http.close();
});

// --- A fault proxy: real sockets both sides, frames delayed (ordered, like TCP), pairs killed on demand ---------
const pairs = new Set();
const proxyHttp = createServer();
const proxy = new WebSocketServer({ server: proxyHttp });
const rnd = seeded(2026);
const LATENCY = 40;
const JITTER = 60;
proxy.on('connection', (down) => {
  const up = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`);
  const pair = { up, down };
  pairs.add(pair);
  const queue = [];
  const pipe = (from, to) => {
    let lastAt = 0;
    from.on('message', (data, isBinary) => {
      const at = Math.max(lastAt, Date.now() + LATENCY + rnd() * JITTER);
      lastAt = at;
      setTimeout(() => {
        // Frames from the client before the upstream socket opens wait for it.
        if (to === up && to.readyState === WebSocket.CONNECTING) queue.push([data, isBinary]);
        else if (to.readyState === WebSocket.OPEN) to.send(data, { binary: isBinary });
      }, at - Date.now());
    });
  };
  up.on('open', () => {
    for (const [d, isBinary] of queue.splice(0)) up.send(d, { binary: isBinary });
  });
  pipe(up, down);
  pipe(down, up);
  const kill = () => {
    pairs.delete(pair);
    up.terminate();
    down.terminate();
  };
  pair.kill = kill;
  up.on('close', kill);
  down.on('close', kill);
  up.on('error', kill);
  down.on('error', kill);
});
const proxyPort = await listen(proxyHttp);
onExit(() => {
  for (const p of pairs) p.kill();
  proxy.close();
  proxyHttp.close();
});
const url = `ws://127.0.0.1:${proxyPort}`;

// --- Scripted players over real sockets -----------------------------------------------------------------------
const BUDGET = 8;
/** A scripted player: BUDGET attacks per round, then it waits (alive); the test decides who tops out. */
function newBot(name, opts = {}) {
  return new Bot(null, realClock, name, { random: rnd, connect: () => browserSocket(url), attackEveryMs: 150, attackBudget: BUDGET, dieAfterMs: [1e9, 1e9], rematch: false, ...opts });
}

/** End the round on purpose: everyone but `winner` tops out (no draws, no timing races). A reliable message, so a
 * player that is reconnecting right now sends it on resume. */
function endRound(bots, winner) {
  for (const b of bots) if (b !== winner && b.alive) b.send({ t: 'dead', at: 1 });
}

/**
 * Play every room to its match end: once a round is under way and every player has spent its budget, one alive,
 * connected player is kept and the rest top out. Repeats if a round still ends without a winner (say the kept one
 * lapsed meanwhile), so it ends on work done, never on a clock.
 */
async function playToEnd(rooms, what, ms = 120_000) {
  const ended = new Map();
  await waitFor(() => {
    for (const r of rooms) {
      if (r.bots.some((b) => b.matchEnds > 0)) continue;
      const round = Math.max(...r.bots.map((b) => b.round));
      if (ended.get(r) === round || !r.bots.every((b) => b.round === round && b.budgetDone)) continue;
      const keep = r.bots.find((b) => b.alive && b.conn.state.status === 'connected');
      if (!keep) continue;
      endRound(r.bots, keep);
      ended.set(r, round);
    }
    return rooms.every((r) => r.bots.every((b) => b.matchEnds > 0));
  }, ms, what).catch((e) => {
    const stuck = rooms.filter((r) => !r.bots.every((b) => b.matchEnds > 0));
    const show = (r) => ({ phase: r.bots[0].room?.phase, ended: ended.get(r), bots: r.bots.map((b) => [b.round, b.budgetDone, b.alive, b.conn.state.status, b.matchEnds, b.roundEnds]) });
    throw new Error(`${e.message}: ${JSON.stringify(stuck.map(show))}`);
  });
}

async function openRoom(i, winsToMatch = 1, botOpts = {}) {
  const host = newBot(`H${i}`, botOpts);
  host.conn.create(`H${i}`);
  await waitFor(() => host.room, 30_000, `room ${i} created`);
  host.send({ t: 'settings', settings: { winsToMatch } });
  const bots = [host];
  for (let k = 1; k < 6; k++) {
    const b = newBot(`B${k}`, botOpts);
    b.conn.join(host.room.code, `B${k}`);
    bots.push(b);
  }
  await waitFor(() => bots.every((b) => b.me?.ready), 30_000, `room ${i}: everyone ready`);
  host.send({ t: 'start' });
  return { host, bots, code: host.room.code };
}

// Generous limits: they only catch a hang; normal runs finish in a fraction (work is bounded, not time).
const waitFor = async (cond, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
};

const books = (bots) => checkBooks(tap, registry.totals().garbageLines, bots);

const ROOMS = 12;
const report = {};

await test(`${ROOMS} rooms x 6 players over real sockets with latency, jitter and random socket kills`, async () => {
  // A bigger budget here: about 6 s of attacks per player while a socket is killed every 100 ms.
  const rooms = await Promise.all(Array.from({ length: ROOMS }, (_, i) => openRoom(i, 1, { attackBudget: 30 })));
  assert(registry.roomCount === ROOMS, `rooms: ${registry.roomCount}`);
  let kills = 0;
  const killer = setInterval(() => {
    const list = [...pairs];
    if (list.length === 0) return;
    list[Math.floor(rnd() * list.length)].kill();
    kills++;
  }, 100);
  const t0 = Date.now();
  try {
    // The work: every player spends its attack budget while sockets die around it.
    await waitFor(() => rooms.every((r) => r.bots.every((b) => b.budgetDone)), 120_000, 'every attack budget spent');
  } finally {
    clearInterval(killer);
  }
  report.workMs = Date.now() - t0;
  // Then each room ends on purpose.
  await playToEnd(rooms, 'every match to end');
  report.matchMs = Date.now() - t0;
  const everyone = rooms.flatMap((r) => r.bots);
  for (const b of everyone) b.halt();
  await waitFor(() => everyone.every((b) => b.conn.state.status === 'connected'), 30_000, 'everyone reconnected');
  await sleep(1500); // resends settle (RESEND_MS 1 s)
  const b = books(everyone);
  const t = registry.totals();
  for (const r of rooms) {
    const ids = new Set(r.bots.map((b) => b.id));
    for (const b of r.bots) for (const g of b.of('garbage')) assert(ids.has(g.from), 'garbage from another room');
    const winners = new Set(r.bots.map((b) => b.of('matchEnd')[0].winner));
    assert(winners.size === 1, `room ${r.code}: everyone agrees on the winner`);
  }
  const resumes = everyone.reduce((n, b) => n + b.of('welcome').filter((w) => w.resumed).length, 0);
  Object.assign(report, { rooms: ROOMS, players: everyone.length, kills, resumes, rounds: t.rounds, attacks: t.attacks, garbageMsgs: t.garbageMsgs, garbageLines: t.garbageLines, received: b.receivedLines, lapsedSeats: b.lapsedSeats });
  for (const b of everyone) b.conn.leave();
  await waitFor(() => registry.roomCount === 0 && hub.sessionCount === 0, 15_000, 'rooms and sessions gone after everyone left');
});

await test('real sockets: back inside the grace keeps playing; past the grace out for the round, back next round with wins intact; never back is released', async () => {
  const { bots, host } = await openRoom('G', 3);
  for (const b of bots) b.halt();
  const until = (cond, what, ms = 20_000) => waitFor(cond, ms, what);
  const finishRound = async (winner, n) => {
    for (const b of bots) if (b !== winner && b.conn.state.status === 'connected') b.send({ t: 'dead', at: 1 });
    await until(() => winner.roundEnds >= n, `round ${n} end`);
  };
  const [, x, y] = bots;
  // Round 1: x wins (so it has a win to keep).
  await until(() => host.room?.phase === 'playing', 'round 1 playing');
  await finishRound(x, 1);
  assert(x.of('roundEnd')[0].winner === x.id, 'x won round 1');
  // Round 2: x drops 3 s (inside the grace): same seat, still alive.
  await until(() => x.of('start').length >= 2 && x.room?.phase === 'playing', 'round 2 playing');
  const xId = x.id;
  const round2 = x.of('start').at(-1).round;
  x.goOffline();
  await sleep(1000);
  x.goOnline();
  await until(() => x.conn.state.status === 'connected', 'x back inside the grace');
  assert(x.id === xId && x.of('welcome').at(-1).resumed, 'same seat');
  assert(!y.of('dead').some((d) => d.player === xId), 'not eliminated inside the grace');
  // x drops past the grace; the host drops and never comes back.
  x.goOffline();
  host.goOffline();
  const droppedAt = Date.now();
  // Timed on the server's own clock: from the close it saw to the lapse it logged (the test's Date.now() around a
  // proxied socket is only an upper bound on when the server noticed the drop).
  await until(() => tap.lapsedAt.has(xId) && tap.lapsedAt.has(host.id), 'x and the host lapsed on the server');
  for (const [who, id] of [['x', xId], ['host', host.id]]) {
    const grace = tap.lapsedAt.get(id) - tap.closedAt.get(id);
    assert(grace >= GRACE_MS - 5, `${who} out ${grace} ms after the server saw the drop (grace ${GRACE_MS}); test dropped it ${tap.closedAt.get(id) - droppedAt} ms before the server saw it`);
  }
  await until(() => y.of('dead').some((d) => d.player === xId) && y.room.hostId !== host.id, 'y sees x out for this round and the host role moved');
  const held = y.room.players.find((p) => p.id === xId);
  assert(held && !held.connected && held.wins === 1, `x seat and wins held: ${JSON.stringify(held)}`);
  assert(y.room.hostId !== host.id, 'host role moved at the grace');
  assert(x.conn.state.status === 'reconnecting', `x client still trying (${x.conn.state.status})`);
  const resumes = x.of('resume').length;
  x.goOnline();
  await until(() => x.of('resume').length > resumes, 'x back past the grace');
  assert(x.id === xId && x.of('welcome').at(-1).resumed, 'x resumed the same seat');
  // The snapshot that answered this reconnect (not whatever came last): round 2, with x not alive. Round 2 cannot
  // have ended yet: four players are alive and nobody tops out until finishRound below.
  const snap = x.of('resume')[resumes].round;
  assert(snap && snap.round === round2 && !snap.alive.includes(xId), `x watches the rest of round 2: ${JSON.stringify(snap && { round: snap.round, alive: snap.alive })}, round 2 is ${round2}`);
  await finishRound(y, 2);
  // Round 3: x plays with its win intact; the absent host loses it at once.
  await until(() => x.of('start').length >= 3, 'round 3');
  assert(x.of('start').at(-1).players.includes(xId), 'x plays round 3');
  assert(x.me.wins === 1, `x wins intact: ${x.me.wins}`);
  await until(() => x.room?.phase === 'playing', 'round 3 playing');
  await finishRound(y, 3);
  // Round 4: the host was away two whole rounds: its seat is released.
  await until(() => x.of('start').length >= 4, 'round 4');
  assert(!x.of('start').at(-1).players.includes(host.id), 'released host does not play');
  assert(!x.room.players.some((p) => p.id === host.id), 'host seat released');
  assert(logs.some((l) => l.includes(`${host.id} seat released`)), 'released in the log');
  for (const b of bots) b.conn.leave();
});

await test('malformed flood from raw sockets never crashes the server or reaches a room', async () => {
  const { bots, host } = await openRoom('F', 1, { attackBudget: 30 });
  const raws = await Promise.all(
    Array.from({ length: 8 }, () => new Promise((ok) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`);
      ws.on('open', () => ok(ws));
      ws.on('error', () => {});
    })),
  );
  let frames = 0;
  const code = bots[0].room.code;
  const junk = [
    () => 'x'.repeat(5000),
    () => '{"m":',
    () => JSON.stringify({ m: { t: 'join', code, name: '', v: PROTOCOL_VERSION } }),
    () => JSON.stringify({ m: { t: 'join', code, name: 'Z', v: PROTOCOL_VERSION, token: 'nope', ack: 1 } }),
    () => JSON.stringify({ s: 1, m: { t: 'attack', lines: 4, seq: 1 } }),
    () => JSON.stringify({ m: { t: 'create', name: 'n', v: 999 } }),
    () => Buffer.from([0, 1, 2, 255]),
    () => JSON.stringify({ s: 1e15, a: -1, m: { t: 'start' } }),
  ];
  const flood = setInterval(() => {
    for (const ws of raws) {
      for (let i = 0; i < 25; i++) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        ws.send(junk[Math.floor(rnd() * junk.length)]());
        frames++;
      }
    }
  }, 20);
  try {
    // The work under the flood: a whole round of attacks, then the round is ended on purpose.
    await playToEnd([{ bots, host }], 'the match under the flood to end');
    // While the flood still runs: no room was made by it, nothing threw.
    assert(registry.roomCount === 1, `rooms during the flood: ${registry.roomCount}`);
  } finally {
    clearInterval(flood);
  }
  for (const b of bots) b.halt();
  await sleep(1500);
  books(bots);
  // A tokenless "create" with a bad version or empty names never made a room.
  assert(registry.roomCount === 1, `rooms: ${registry.roomCount}`);
  assert(!logs.some((l) => l.includes('threw')), logs.filter((l) => l.includes('threw')).join('\n'));
  for (const ws of raws) ws.terminate();
  report.floodFrames = frames;
  for (const b of bots) b.conn.leave();
});

console.log('  report', JSON.stringify(report));
await done();
