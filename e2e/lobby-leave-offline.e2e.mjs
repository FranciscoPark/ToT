// A player presses 나가기 while the network is down (owner decision 2026-12-18): once it is back, the leave reaches
// the server on a socket of its own and the seat is freed at once, instead of held for the rest of the match. The
// room view does not flash back on the leaving player's screen, and the name is free for a new player.
import { assert, done, screenshot, test } from './lib.mjs';
import { blockSocket, createRoom, cutSocket, joinRoom, readyAndStart, setup, sleep, waitPlaying } from './versus-helpers.mjs';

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

let bob2;
await test('the name is free again: a new player called Bob gets a seat', async () => {
  bob2 = await newPlayer('Bob');
  await joinRoom(bob2, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Bob', 'Mira']), `new Bob seated: ${await seats(host)}`);
});

// The same from the game screen (leave button from #47): mid-round, offline, confirmed. Once the network is back the
// seat is freed at once (Bob is out of the round), not held to the end of the match.
await test('mid-round: Bob loses the network and leaves from the game screen; back online, his seat is gone', async () => {
  await readyAndStart(host, [host, bob2]);
  await waitPlaying(host);
  await waitPlaying(bob2);
  await blockSocket(bob2, true);
  await cutSocket(bob2);
  await host.page.waitForSelector('[data-testid="opp-Bob"][data-offline="true"]', { timeout: 10_000 });
  await bob2.page.click('[data-testid="leave-open"]');
  await bob2.page.click('[data-testid="leave-confirm"]');
  await bob2.page.waitForSelector('[data-testid="home"]');
  await sleep(1000);
  assert((await host.page.locator('[data-testid="opp-Bob"]').count()) === 1, 'held while offline');
  await blockSocket(bob2, false);
  // Out of the round at once (Mira wins it), and after the result the room has Mira alone.
  await host.page.waitForFunction(() => !document.querySelector('[data-testid="opp-Bob"]') || document.querySelector('[data-testid="opp-Bob"][data-out="true"]'), null, { timeout: 10_000 });
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 1, null, { timeout: 30_000 });
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Mira']), `only Mira: ${await seats(host)}`);
  assert((await bob2.page.locator('[data-testid="home"]').count()) === 1, 'Bob stays home');
  assert(problems.length === 0, problems.join('\n'));
});
// Owner decision: the leave wins. Kai leaves offline and joins again with the same name the moment the network is
// back: the join waits for the leave to land, then Kai is a new player in a fresh seat (no "name taken").
await test('rejoin by the same name right after an offline leave: one fresh seat, no name error', async () => {
  await host.page.waitForSelector('[data-testid="room"]', { timeout: 30_000 });
  const kai = await newPlayer('Kai');
  await joinRoom(kai, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  await blockSocket(kai, true);
  await cutSocket(kai);
  await host.page.waitForSelector('[data-testid="seat"][data-name="Kai"].off', { timeout: 10_000 });
  await kai.page.click('[data-testid="leave"]');
  await kai.page.waitForSelector('[data-testid="home"]');
  await sleep(1500);
  await blockSocket(kai, false);
  if (await kai.page.locator('[data-testid="code-input"]').count()) await kai.page.fill('[data-testid="code-input"]', code);
  await kai.page.fill('[data-testid="name-input"]', 'Kai');
  await kai.page.click('[data-testid="join"]');
  await kai.page.waitForSelector('[data-testid="room"]', { timeout: 10_000 });
  assert((await kai.page.locator('[data-testid="name-error"][role="alert"]').count()) === 0, 'no name error');
  assert((await kai.page.locator('[data-testid="retaken-notice"]').count()) === 0, 'a fresh seat, not the old one taken back');
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  assert(JSON.stringify(await seats(host)) === JSON.stringify(['Kai', 'Mira']), `Kai once, connected: ${await seats(host)}`);
  assert(!(await kai.page.evaluate(() => localStorage.getItem('tot.leaves'))), 'pending leave cleared');
  assert(problems.length === 0, problems.join('\n'));
});
await done();
