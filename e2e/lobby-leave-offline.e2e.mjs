// A player presses 나가기 while the network is down (owner decision 2026-12-18): once it is back, the leave reaches
// the server on a socket of its own and the seat is freed at once, instead of held for the rest of the match. The
// room view does not flash back on the leaving player's screen, and the name is free for a new player.
import { assert, done, screenshot, test } from './lib.mjs';
import { blockSocket, createRoom, cutSocket, joinRoom, setup, sleep } from './versus-helpers.mjs';

const { app, newPlayer, problems } = await setup();
const host = await newPlayer('Mira');
const bob = await newPlayer('Bob');
const seats = (p) => p.page.$$eval('[data-testid="seat"]', (els) => els.map((e) => `${e.dataset.name}${e.classList.contains('off') ? ':off' : ''}`).sort());

let code;
await test('two players in a room; Bob loses the network and presses leave', async () => {
  code = await createRoom(host, app);
  await joinRoom(bob, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  await blockSocket(bob, true);
  await cutSocket(bob);
  await host.page.waitForSelector('[data-testid="seat"][data-name="Bob"].off', { timeout: 10_000 });
  await bob.page.click('[data-testid="leave"]');
  await bob.page.waitForSelector('[data-testid="home"]');
  const pending = await bob.page.evaluate(() => JSON.parse(localStorage.getItem('tot.leaves') ?? '[]'));
  assert(pending.length === 1 && pending[0].code === code, `pending leave stored: ${JSON.stringify(pending)}`);
  await sleep(1500);
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Bob:off', 'Mira']), `seat still held while offline: ${await seats(host)}`);
});

await test('the network is back: the seat disappears for the host, Bob stays home', async () => {
  // Watch Bob's page for any room screen while the leave is delivered (it must not flash back).
  await bob.page.evaluate(() => {
    window.__roomSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="room"]')) window.__roomSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await blockSocket(bob, false);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 1, null, { timeout: 10_000 });
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Mira']), `only the host left: ${await seats(host)}`);
  await bob.page.waitForFunction(() => !localStorage.getItem('tot.leaves'), null, { timeout: 5000 });
  assert((await bob.page.locator('[data-testid="home"]').count()) === 1, 'Bob is still on the home screen');
  assert(!(await bob.page.evaluate(() => window.__roomSeen)), 'no room screen on Bob\'s page while the leave went out');
  await screenshot(host.page, 'lobby-leave-offline');
});

await test('the name is free again: a new player called Bob gets a seat', async () => {
  const bob2 = await newPlayer('Bob');
  await joinRoom(bob2, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Bob', 'Mira']), `new Bob seated: ${await seats(host)}`);
  assert(problems.length === 0, problems.join('\n'));
});
await done();
