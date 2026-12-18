// "Duplicate tab": Chrome copies sessionStorage, so the copy holds the same resume token. The copy takes the seat; the
// first tab must stop there (a message, no automatic resume) instead of taking it back, which made both tabs steal the
// seat from each other forever (54 WebSockets in 6 s). The first tab can take the seat back on purpose, once.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const first = await ctx.newPage();
const sockets = { first: 0, copy: 0 };
first.on('websocket', () => sockets.first++);

let copy;
await test('a duplicated tab takes the seat; the first tab says so and does not take it back by itself', async () => {
  await first.goto(app.url);
  await first.fill('[data-testid="name-input"]', 'Mira');
  await first.click('[data-testid="create"]');
  await first.waitForSelector('[data-testid="room"]');
  const storage = await first.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(sessionStorage))));
  copy = await ctx.newPage();
  copy.on('websocket', () => sockets.copy++);
  // What "Duplicate tab" does: the same URL with a copy of sessionStorage (only on the first load of that tab).
  await copy.addInitScript((s) => {
    if (sessionStorage.getItem('e2e.copied')) return;
    sessionStorage.setItem('e2e.copied', '1');
    for (const [k, v] of Object.entries(JSON.parse(s))) sessionStorage.setItem(k, v);
  }, storage);
  await copy.goto(first.url());
  await copy.waitForSelector('[data-testid="room"]');
  await first.waitForSelector('[data-testid="replaced-panel"]');
  const n = sockets.first + sockets.copy;
  await first.waitForTimeout(5000);
  const more = sockets.first + sockets.copy - n;
  assert(more === 0, `${more} new sockets in 5 s after the copy took the seat`);
  assert((await copy.locator('[data-testid="room"]').count()) === 1, 'the copy keeps the seat');
  assert((await first.locator('[data-testid="replaced-panel"]').count()) === 1, 'the first tab still shows why it left');
  await screenshot(first, 'lobby-replaced');
});

await test('a form that does not pass its check keeps the "continue here" offer', async () => {
  await first.fill('[data-testid="name-input"]', '');
  await first.click('[data-testid="create"]');
  await first.waitForSelector('[data-testid="name-error"][role="alert"]');
  assert((await first.locator('[data-testid="take-back"]').count()) === 1, 'offer still there');
  await first.fill('[data-testid="name-input"]', 'Mira');
});

await test('"continue here" takes the seat back once; now the copy stops', async () => {
  await first.click('[data-testid="take-back"]');
  await first.waitForSelector('[data-testid="room"]');
  await copy.waitForSelector('[data-testid="replaced-panel"]');
  const n = sockets.first + sockets.copy;
  await first.waitForTimeout(5000);
  assert(sockets.first + sockets.copy - n === 0, 'no more sockets after taking it back');
  assert((await first.locator('[data-testid="room"]').count()) === 1, 'first tab is in the room');
  // Still one player: the seat moved, nobody joined as new.
  assert((await first.locator('[data-testid="seat"]').count()) === 1, 'one seat');
});

await test('the notice is not shown again after leaving home and coming back', async () => {
  await copy.click('[data-testid="replaced-home"]');
  await copy.waitForSelector('[data-testid="replaced-panel"]', { state: 'detached' });
  await copy.click('[data-testid="open-settings"]');
  await copy.waitForSelector('[data-testid="settings"]');
  await copy.goBack();
  await copy.waitForSelector('[data-testid="home"]');
  assert((await copy.locator('[data-testid="replaced-panel"]').count()) === 0, 'no stale notice');
  assert((await copy.locator('[data-testid="form-error"]').count()) === 0, 'no stale error');
});
await done();
