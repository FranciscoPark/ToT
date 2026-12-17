// Two players through the lobby UI: create, join, ready, start, play with real key presses, one tops out, the round
// result shows, the next round starts by itself, the match ends, rematch starts a new match.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, ds, joinRoom, readyAndStart, setup, setWins, waitPlaying, waitResult } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const host = await newPlayer('Mira');
const guest = await newPlayer('Jun');
let code;

await test('create, join by link, ready, start (2 wins to take the match)', async () => {
  code = await createRoom(host, app);
  await joinRoom(guest, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  await setWins(host, 2);
  await readyAndStart(host, [host, guest]);
  await waitPlaying(host);
  await waitPlaying(guest);
  assert((await ds(host, 'seed')) === (await ds(guest, 'seed')), 'both boards use the same seed');
  await screenshot(host.page, 'versus-match-round1');
});

async function playRound(loser, winner, n) {
  await dieFast(loser);
  await waitResult(winner);
  await waitResult(loser);
  if (n === 1) {
    // Round 1 of a 2-win match: the result overlay names a ranking and the next round follows on its own.
    const rows = await winner.page.locator('[data-testid="ranking"] tr').count();
    assert(rows >= 2, `ranking rows ${rows}`);
    await screenshot(winner.page, 'versus-match-round-result');
  }
}

await test('round 1: guest tops out, host wins, the next round starts by itself', async () => {
  await playRound(guest, host, 1);
  await host.page.waitForFunction(() => document.querySelector('[data-testid="playfield"]')?.dataset.pieces === '0' && !document.querySelector('[data-testid="round-result"]'), null, { timeout: 15000 });
  await waitPlaying(host);
  await waitPlaying(guest);
  assert((await ds(guest, 'dead')) === 'false', 'guest is alive again in round 2');
});

await test('round 2: guest tops out again, host has 2 wins, the match ends', async () => {
  await dieFast(guest);
  await host.page.waitForSelector('[data-testid="results"]', { timeout: 30000 });
  await guest.page.waitForSelector('[data-testid="results"]', { timeout: 30000 });
  assert((await host.page.locator('[data-testid="winner"]').innerText()).includes('Mira'), 'winner is Mira');
  const rows = await host.page.locator('[data-testid="result-row"]').evaluateAll((els) => els.map((e) => e.dataset.name));
  assert(rows[0] === 'Mira' && rows[1] === 'Jun', `standings ${rows}`);
  await screenshot(host.page, 'versus-match-results');
});

await test('rematch: both press "play again" and a fresh match starts', async () => {
  await host.page.click('[data-testid="rematch"]');
  await guest.page.click('[data-testid="rematch"]');
  await waitPlaying(host, 20000);
  await waitPlaying(guest, 20000);
  assert((await ds(host, 'pieces')) === '0' && (await ds(host, 'dead')) === 'false', 'fresh board');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
