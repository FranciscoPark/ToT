// Results screen with three players: the "back to the lobby in N s" countdown ticks down, a rematch press shows on every
// screen, and the host can start right away from here once two players asked (the third one watches the next match).
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, ds, joinRoom, readyAndStart, setup, setWins, waitPlaying } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const host = await newPlayer('Mira');
const guest = await newPlayer('Jun');
const third = await newPlayer('Sol');
let code;

await test('a one-win match among three ends with Mira as the winner', async () => {
  code = await createRoom(host, app);
  await joinRoom(guest, app, code);
  await joinRoom(third, app, code);
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
  await setWins(host, 1);
  await readyAndStart(host, [host, guest, third]);
  for (const p of [host, guest, third]) await waitPlaying(p);
  await dieFast(guest);
  await dieFast(third);
  for (const p of [host, guest, third]) await p.page.waitForSelector('[data-testid="results"]', { timeout: 30000 });
});

const seconds = (p) => p.page.$eval('[data-testid="results-countdown"]', (el) => Number(el.dataset.seconds));

await test('the countdown names the seconds left and decreases', async () => {
  const a = await seconds(host);
  assert(a > 0 && a <= 15, `countdown starts within 15 s, got ${a}`);
  const txt = await host.page.locator('[data-testid="results-countdown"]').innerText();
  assert(/\d/.test(txt), `countdown text "${txt}"`);
  await host.page.waitForFunction((n) => Number(document.querySelector('[data-testid="results-countdown"]')?.dataset.seconds) < n, a, { timeout: 4000 });
  await screenshot(host.page, 'lobby-results-countdown');
});

await test('start now is off until two would play; a press shows on every screen', async () => {
  assert((await guest.page.locator('[data-testid="results-start"]').count()) === 0, 'only the host has start');
  assert(await host.page.locator('[data-testid="results-start"]').isDisabled(), 'disabled with nobody asking');
  await guest.page.click('[data-testid="rematch"]');
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="asked"]').length === 1);
  // The host has not pressed "play again": pressing start now counts as their own press, so two will play.
  assert(!(await host.page.locator('[data-testid="results-start"]').isDisabled()), 'enabled: one asked plus the host');
  await screenshot(host.page, 'lobby-results-asked');
});

await test('host start now (without play again) plays the new match, the third player watches', async () => {
  await host.page.click('[data-testid="results-start"]');
  await waitPlaying(host, 20000);
  await waitPlaying(guest, 20000);
  assert((await ds(host, 'pieces')) === '0' && (await ds(host, 'dead')) === 'false', 'fresh board');
  await host.page.keyboard.press('Space');
  await host.page.waitForFunction(() => Number(document.querySelector('[data-testid="playfield"]')?.dataset.pieces) > 0, null, { timeout: 5000 });
  assert((await third.page.locator('[data-testid="results"]').count()) === 0, 'Sol left the results screen');
  assert((await host.page.locator('[data-testid="toast"]').count()) === 0, 'no error toast');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
