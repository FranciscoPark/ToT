// Six players in one room plus a seventh who becomes a spectator; a full round to a single winner with ranks.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, joinRoom, readyAndStart, setup, setWins, waitPlaying } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const names = ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo'];
const players = [];
for (const n of names) players.push(await newPlayer(n, { viewport: { width: 1280, height: 720 } }));
const watcher = await newPlayer('Gus');
const [host, ...rest] = players;
let code;

await test('six players join and the seventh comes in as a spectator', async () => {
  code = await createRoom(host, app);
  for (const p of rest) await joinRoom(p, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 6);
  await joinRoom(watcher, app, code);
  await host.page.waitForFunction(() => /Gus/.test(document.querySelector('[data-testid="spectators"]')?.textContent ?? ''), null, { timeout: 5000 });
  assert((await host.page.locator('[data-testid="seat"]').count()) === 6, 'still six seats');
  await screenshot(host.page, 'versus-six-lobby');
});

await test('start: six boards run, the spectator sees the spectator view', async () => {
  await setWins(host, 1);
  await readyAndStart(host, players);
  for (const p of players) await waitPlaying(p);
  await watcher.page.waitForSelector('[data-testid="spectator-view"]', { timeout: 10000 });
  assert((await host.page.locator('.opponent-rail .opp').count()) === 5, 'five opponent cards around the host');
  await screenshot(host.page, 'versus-six-round');
  await screenshot(watcher.page, 'versus-six-spectator');
});

await test('five players top out one after another; the idle sixth wins; ranks are 1..6', async () => {
  const winner = players[5];
  for (const p of players.slice(0, 5)) {
    await dieFast(p);
    await new Promise((r) => setTimeout(r, 150));
  }
  for (const p of [...players, watcher]) await p.page.waitForSelector('[data-testid="results"], [data-testid="match-result"]', { timeout: 30000 });
  await host.page.waitForSelector('[data-testid="results"]', { timeout: 30000 });
  const rows = await host.page.locator('[data-testid="result-row"]').evaluateAll((els) => els.map((e) => e.dataset.name));
  assert(rows.length === 6, `${rows.length} rows`);
  assert(rows[0] === winner.name, `winner first: ${rows}`);
  assert(new Set(rows).size === 6, 'six different names');
  // Ranks are 1..6 (five players with no wins were once all shown as 2): order by wins, then placements, then lines sent.
  const ranks = await host.page.locator('[data-testid="result-row"] td:first-child').allInnerTexts();
  assert(ranks.join() === '1,2,3,4,5,6', `ranks ${ranks}`);
  assert(rows.slice(1).join() === players.slice(0, 5).reverse().map((p) => p.name).join(), `last to die ranks lower: ${rows}`);
  assert((await host.page.locator('[data-testid="winner"]').innerText()).includes(winner.name), 'winner banner');
  await screenshot(host.page, 'versus-six-results');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
