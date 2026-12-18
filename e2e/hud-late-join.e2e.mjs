// Seated players with no part in the round on screen (PLAN 3 "게임 도중 입장"): a player who joins while a round runs
// and a seated player who did not press ready before the start. Both get the spectators' board wall with a note
// saying why (no own board, no target-mode switch) and a running clock; the late joiner plays from the next round.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, joinRoom, readyAndStart, setup, setWins, waitPlaying, waitResult } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const host = await newPlayer('Mira');
const guest = await newPlayer('Jun');
const idle = await newPlayer('Sol');
const late = await newPlayer('Late');

/** The sit-out screen: wall with the round's live boards, the note, no playfield, no mode switch. */
async function checkWatching(p, reason, names = ['Jun', 'Mira']) {
  await p.page.waitForSelector(`[data-testid="sit-out-note"][data-reason="${reason}"]`, { timeout: 10000 });
  await p.page.waitForFunction((n) => document.querySelector('[data-testid="spectator-view"]')?.dataset.count === String(n), names.length, { timeout: 10000 });
  const s = await p.page.evaluate(() => ({
    playfield: document.querySelectorAll('[data-testid="playfield"]').length,
    canvases: document.querySelectorAll('.game-center canvas').length,
    modeSwitch: document.querySelectorAll('[data-testid="mode-switch"], [data-testid="mode-cycle"]').length,
    walls: [...document.querySelectorAll('[data-testid^="spec-"]')].map((e) => e.dataset.testid).sort(),
    note: document.querySelector('[data-testid="sit-out-note"]')?.textContent ?? '',
    scroll: document.documentElement.scrollHeight - innerHeight,
  }));
  assert(s.playfield === 0 && s.canvases === 0, `${p.name}: no own board (playfield ${s.playfield}, canvases ${s.canvases})`);
  assert(s.modeSwitch === 0, `${p.name}: no target-mode switch`);
  const want = names.map((x) => `spec-${x}`).sort().join();
  assert(s.walls.join() === want, `${p.name}: wall shows ${want}, got ${s.walls}`);
  assert(s.note.trim().length > 0, `${p.name}: note has text`);
  assert(s.scroll <= 0, `${p.name}: the game screen fits the window (overflow ${s.scroll}px)`);
  // Every live board is drawn: cells come from the snapshot / board messages.
  await p.page.waitForFunction(() => [...document.querySelectorAll('[data-testid^="spec-"] .opp-frame')].every((f) => f.getBoundingClientRect().height > 100), null, { timeout: 5000 });
  // The clock runs from the round start (not stuck at 0:00).
  await p.page.waitForFunction(() => /^\d+:\d\d$/.test(document.querySelector('[data-testid="clock"]')?.textContent ?? '') && document.querySelector('[data-testid="clock"]').textContent !== '0:00', null, { timeout: 5000 });
}

await test('Mira and Jun start a 2-win match; Sol is seated but not ready', async () => {
  const code = await createRoom(host, app);
  await joinRoom(guest, app, code);
  await joinRoom(idle, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
  await setWins(host, 2);
  await readyAndStart(host, [host, guest]);
  await waitPlaying(host);
  await waitPlaying(guest);
  late.code = code;
});

await test('Sol (not ready at the start) watches this match with a note', async () => {
  await checkWatching(idle, 'match');
});

await test('Late joins mid-round: watch wall with both live boards, "next round" note, the clock running', async () => {
  // Let the clock pass a second first, so a joiner that only knows "now" would read 0:00.
  await host.page.waitForTimeout(1500);
  await late.page.goto(`${app.url}/r/${late.code}`);
  await late.page.fill('[data-testid="name-input"]', late.name);
  await late.page.click('[data-testid="join"]');
  await late.page.waitForSelector('[data-testid="top-bar"]', { timeout: 10000 });
  await checkWatching(late, 'nextRound');
  await screenshot(late.page, 'hud-late-join-watching');
});

await test('next round: Late plays (own board, clock running); Sol still watches', async () => {
  await dieFast(guest);
  await waitResult(host);
  await waitPlaying(late, 20000);
  const n = await late.page.locator('[data-testid="sit-out-note"]').count();
  assert(n === 0, 'Late: no note once playing');
  await checkWatching(idle, 'match', ['Jun', 'Late', 'Mira']);
  await screenshot(late.page, 'hud-late-join-playing');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
