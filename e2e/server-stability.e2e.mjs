// Server stability over real WebSockets: many rooms of scripted 6-player matches through a fault-injecting proxy
// (latency, jitter, sockets killed at random), a player gone past the 10 s grace, the host killed mid-round, and a
// flood of malformed frames from raw sockets. The books must balance: every attack reached the room service exactly
// once and in order, and garbage routed == garbage received with no duplicate ids.
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { browserSocket } from '../client/net/connection.ts';
import { wsTransport } from '../server/app.ts';
import { Hub } from '../server/hub.ts';
import { createRoomService } from '../server/rooms/index.ts';
import { Bot, seeded } from '../server/__tests__/rooms-harness.ts';
import { MAX_MESSAGE_BYTES, PROTOCOL_VERSION, realClock, RECONNECT_GRACE_MS, WS_PATH } from '../shared/index.ts';
import { assert, done, onExit, test } from './lib.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));

// --- The game server, with a wiretap on the room service ------------------------------------------------------
const logs = [];
const attacksSeen = new Map();
let hub;
const registry = createRoomService(() => hub, (l) => logs.push(l));
hub = new Hub({
  rooms: {
    ...registry,
    handle(s, msg) {
      if (msg.t === 'attack') {
        if (!attacksSeen.has(s.id)) attacksSeen.set(s.id, []);
        attacksSeen.get(s.id).push(msg.seq);
      }
      registry.handle(s, msg);
    },
  },
  log: (l) => logs.push(l),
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
function newBot(name, opts = {}) {
  return new Bot(null, realClock, name, { random: rnd, connect: () => browserSocket(url), attackEveryMs: 300, dieAfterMs: [2500, 7000], rematch: false, ...opts });
}

async function openRoom(i, winsToMatch = 1) {
  const host = newBot(`H${i}`);
  host.conn.create(`H${i}`);
  for (let t = 0; t < 100 && !host.room; t++) await sleep(50);
  assert(host.room, `room ${i} created`);
  host.send({ t: 'settings', settings: { winsToMatch } });
  const bots = [host];
  for (let k = 1; k < 6; k++) {
    const b = newBot(`B${k}`);
    b.conn.join(host.room.code, `B${k}`);
    bots.push(b);
  }
  for (let t = 0; t < 100 && !bots.every((b) => b.me?.ready); t++) await sleep(50);
  assert(bots.every((b) => b.me?.ready), `room ${i}: everyone ready`);
  host.send({ t: 'start' });
  return { host, bots, code: host.room.code };
}

const waitFor = async (cond, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
};

function books(bots) {
  let received = 0;
  for (const b of bots) {
    const seen = attacksSeen.get(b.id) ?? [];
    assert(JSON.stringify(seen) === JSON.stringify(b.sentSeqs), `${b.name} (${b.id}): server saw ${seen.length} attacks, client sent ${b.sentSeqs.length}`);
    assert(b.dupGarbage === 0, `${b.name}: duplicate garbage`);
    received += b.garbageLines;
  }
  return received;
}

const ROOMS = 12;
const report = {};

await test(`${ROOMS} rooms x 6 players over real sockets with latency, jitter and random socket kills`, async () => {
  const rooms = await Promise.all(Array.from({ length: ROOMS }, (_, i) => openRoom(i)));
  assert(registry.roomCount === ROOMS, `rooms: ${registry.roomCount}`);
  let kills = 0;
  const killer = setInterval(() => {
    const list = [...pairs];
    if (list.length === 0) return;
    list[Math.floor(rnd() * list.length)].kill();
    kills++;
  }, 150);
  try {
    const t0 = Date.now();
    const endedAt = new Map();
    await waitFor(() => {
      for (const r of rooms) if (!endedAt.has(r.code) && r.bots.some((b) => b.matchEnds > 0)) endedAt.set(r.code, Date.now() - t0);
      return rooms.every((r) => r.bots.every((b) => b.matchEnds > 0));
    }, 90_000, 'every match to end');
    report.matchEndMs = [...endedAt.values()].sort((a, b) => a - b);
    report.roundsPerRoom = rooms.map((r) => r.bots[0].roundEnds);
  } finally {
    clearInterval(killer);
  }
  const everyone = rooms.flatMap((r) => r.bots);
  for (const b of everyone) b.halt();
  await waitFor(() => everyone.every((b) => b.conn.state.status === 'connected'), 15_000, 'everyone reconnected');
  await sleep(3000);
  const received = books(everyone);
  const t = registry.totals();
  assert(received === t.garbageLines, `garbage routed ${t.garbageLines} != received ${received}`);
  for (const r of rooms) {
    const ids = new Set(r.bots.map((b) => b.id));
    for (const b of r.bots) for (const g of b.of('garbage')) assert(ids.has(g.from), 'garbage from another room');
    const winners = new Set(r.bots.map((b) => b.of('matchEnd')[0].winner));
    assert(winners.size === 1, `room ${r.code}: everyone agrees on the winner`);
  }
  const resumes = everyone.reduce((n, b) => n + b.of('welcome').filter((w) => w.resumed).length, 0);
  Object.assign(report, { rooms: ROOMS, players: everyone.length, kills, resumes, rounds: t.rounds, attacks: t.attacks, garbageMsgs: t.garbageMsgs, garbageLines: t.garbageLines, received });
  for (const b of everyone) b.conn.leave();
  await waitFor(() => registry.roomCount === 0 && hub.sessionCount === 0, 15_000, 'rooms and sessions gone after everyone left');
});

await test('past the 10 s grace over real sockets: out for the round, back for the next; host killed mid-round migrates', async () => {
  const { bots, host } = await openRoom('G', 2);
  for (const b of bots) b.halt();
  // Nobody dies on their own: the round only ends when we say so.
  await waitFor(() => host.room?.phase === 'playing', 10_000, 'playing');
  const gone = bots[2];
  gone.goOffline();
  host.goOffline();
  await sleep(RECONNECT_GRACE_MS + 1500);
  // The earliest joiner still connected (lowest seat: seats follow join order) is the new host.
  const firstSeat = bots[3].room.players.filter((p) => p.id !== host.id && p.id !== gone.id).sort((a, b) => a.seat - b.seat)[0];
  const other = bots.find((b) => b.id === firstSeat.id);
  assert(other.room.hostId === other.id, `host migrated to ${other.room.hostId}, expected ${other.id}`);
  assert(other.of('dead').some((d) => d.player === gone.id), 'the lapsed player was eliminated');
  const resumesBefore = gone.of('resume').length;
  gone.goOnline();
  await waitFor(() => gone.of('resume').length > resumesBefore, 10_000, 'lapsed player back');
  assert(gone.of('welcome').at(-1).resumed, 'resumed the same seat');
  assert(gone.of('resume').at(-1).round?.alive.includes(gone.id) === false, 'resume snapshot shows it out');
  // End the round: everyone still alive but `other` tops out.
  for (const b of bots) if (b !== other && b !== gone && b !== host) b.send({ t: 'dead', at: 1 });
  await waitFor(() => other.of('roundEnd').length > 0, 10_000, 'round end');
  assert(other.of('roundEnd')[0].winner === other.id, 'last one standing won');
  await waitFor(() => gone.of('start').length >= 2, 15_000, 'next round');
  assert(gone.of('start').at(-1).players.includes(gone.id), 'the lapsed player plays the next round');
  for (const b of bots) b.conn.leave();
});

await test('malformed flood from raw sockets never crashes the server or reaches a room', async () => {
  const { bots } = await openRoom('F');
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
    await waitFor(() => bots.every((b) => b.matchEnds > 0), 40_000, 'the match under the flood to end');
  } finally {
    clearInterval(flood);
  }
  for (const b of bots) b.halt();
  await sleep(2500);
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
