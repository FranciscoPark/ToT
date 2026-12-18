// One full match through the real browser client against the real room service: create, join, a spectator, host
// settings and handicap, ready, start, countdown, a player tops out (hard drops), round result, match result,
// rematch into a new countdown. The multi-browser versus suite (e2e/versus-*) covers the game screens in depth.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());

const problems = [];
async function newPlayer(label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_/.test(m.text()) && problems.push(`${label} console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message}`));
  return page;
}

const host = await newPlayer('host');
const guest = await newPlayer('guest');
const watcher = await newPlayer('watcher');
let code;

await test('lobby: create, join, spectator, wins 1, handicap, ready', async () => {
  await host.goto(app.url);
  await host.fill('[data-testid="name-input"]', 'Mira');
  await host.click('[data-testid="create"]');
  await host.waitForSelector('[data-testid="room"]');
  code = (await host.locator('[data-testid="room-code"]').first().innerText()).trim();
  await guest.goto(`${app.url}/r/${code}`);
  await guest.fill('[data-testid="name-input"]', 'Jun');
  await guest.click('[data-testid="join"]');
  await guest.waitForSelector('[data-testid="room"]');
  await watcher.goto(`${app.url}/r/${code}`);
  await watcher.fill('[data-testid="name-input"]', 'Sora');
  await watcher.click('[data-testid="join"]');
  await watcher.waitForSelector('[data-testid="room"]');
  await watcher.click('[data-testid="to-spectate"]');
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  await host.waitForFunction(() => document.querySelector('[data-testid="spectators"]')?.textContent?.includes('Sora'));
  await host.click('[data-testid="wins-1"]');
  await host.locator('[data-testid="seat"][data-name="Jun"] [data-testid="handicap-send"]').selectOption('0.75');
  await guest.waitForFunction(() => document.querySelector('[data-testid="wins-1"]')?.getAttribute('aria-checked') === 'true');
  await host.waitForFunction(() => document.querySelector('[data-testid="seat"][data-name="Jun"] [data-testid="handicap-send"]')?.value === '0.75');
  await host.click('[data-testid="ready"]');
  await guest.click('[data-testid="ready"]');
  await host.waitForFunction(() => !document.querySelector('[data-testid="start"]').disabled);
  await screenshot(host, 'server-fullmatch-lobby');
});

await test('start: countdown then playing on every screen, the spectator watches', async () => {
  await host.click('[data-testid="start"]');
  for (const p of [host, guest]) await p.waitForSelector('[data-testid="playfield"]', { timeout: 10_000 });
  await watcher.waitForSelector('[data-testid="spectator-view"], [data-testid="spectating"]', { timeout: 10_000 });
  // Countdown 3 s, then play.
  await host.waitForTimeout(3500);
  await screenshot(host, 'server-fullmatch-playing');
  await screenshot(watcher, 'server-fullmatch-spectator');
});

await test('a player tops out: round result, then the match result (first to 1 win)', async () => {
  await guest.locator('[data-testid="playfield"]').click().catch(() => {});
  for (let i = 0; i < 80; i++) {
    await guest.keyboard.press('Space');
    await guest.waitForTimeout(40);
    if (await guest.locator('[data-testid="round-result"]').count()) break;
  }
  await host.waitForSelector('[data-testid="round-result"]', { timeout: 15_000 });
  await screenshot(host, 'server-fullmatch-round-result');
  // 5 s result, then the final results screen.
  for (const p of [host, guest, watcher]) await p.waitForSelector('[data-testid="results"]', { timeout: 15_000 });
  const winner = await host.locator('[data-testid="result-row"].winner').getAttribute('data-name');
  assert(winner === 'Mira', `winner ${winner}`);
  await screenshot(host, 'server-fullmatch-results');
});

await test('rematch: both ask, a new match starts at round 1 (not 2: the round id carries on, the shown number does not)', async () => {
  await host.click('[data-testid="rematch"]');
  await guest.click('[data-testid="rematch"]');
  for (const p of [host, guest]) await p.waitForSelector('[data-testid="playfield"]', { timeout: 10_000 });
  await host.waitForSelector('[data-testid="countdown"], [data-testid="go"]', { timeout: 5000 }).catch(() => {});
  await screenshot(host, 'server-fullmatch-rematch');
  for (const p of [host, guest, watcher]) {
    const shown = await p.locator('[data-testid="round"]').innerText();
    assert(shown.match(/\d+/)?.[0] === '1', `rematch round shown as "${shown}"`);
  }
});

await test('no unexpected console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
await done();
