// Invite page: a friend who only wants to watch can say so up front, with free seats, and is never seated.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const newPage = async () => (await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage());

const host = await newPage();
let link;
await test('host opens a room with free seats', async () => {
  await host.goto(app.url);
  await host.fill('[data-testid="name-input"]', 'Mira');
  await host.click('[data-testid="create"]');
  await host.waitForSelector('[data-testid="room"]');
  link = await host.inputValue('[data-testid="invite-url"]');
});

const guest = await newPage();
await test('invite page offers "Just watch" under the join button, reachable by keyboard; name is still required', async () => {
  await guest.goto(link);
  await guest.waitForSelector('[data-testid="join-spectator"]', { timeout: 3000 });
  await screenshot(guest, 'lobby-invite-watch');
  await guest.click('[data-testid="join-spectator"]');
  assert((await guest.locator('[data-testid="name-error"][role="alert"]').count()) === 1, 'empty name is refused like a normal join');
  assert((await guest.locator('[data-testid="room"]').count()) === 0, 'still on the invite');
  await guest.fill('[data-testid="name-input"]', 'Jun');
  await guest.focus('[data-testid="join"]');
  await guest.keyboard.press('Tab');
  const focused = await guest.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  assert(focused === 'join-spectator', `Tab from join lands on watch, got ${focused}`);
  await guest.keyboard.press('Enter');
  await guest.waitForSelector('[data-testid="room"]');
});

await test('the guest is listed under spectators and takes no seat, for both sides', async () => {
  for (const p of [host, guest]) {
    await p.waitForFunction(() => /Jun/.test(document.querySelector('[data-testid="spectators"]')?.textContent ?? ''));
    assert((await p.locator('[data-testid="seat"]').count()) === 1, 'seat count unchanged');
    assert((await p.locator('[data-testid="seat"][data-name="Jun"]').count()) === 0, 'Jun has no seat');
  }
});
await done();
