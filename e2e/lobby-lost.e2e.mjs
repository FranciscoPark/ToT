// The server goes away: the client reconnects for the 10 s grace, then stops cleanly and offers a way back.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
let closed = false;
onExit(() => !closed && app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
let sockets = 0;
page.on('websocket', () => sockets++);

await test('in a room, the server stops: reconnect notice, then a clear lost state with ways back', async () => {
  await page.goto(app.url);
  await page.fill('[data-testid="name-input"]', 'Mira');
  await page.click('[data-testid="create"]');
  await page.waitForSelector('[data-testid="room"]');
  await app.close();
  closed = true;
  await page.waitForSelector('.conn-banner[data-status="reconnecting"]');
  await page.waitForSelector('[data-testid="lost-panel"]', { timeout: 20000 });
  assert((await page.locator('.conn-banner').count()) === 0, 'banner gone once the state is explained');
  assert((await page.locator('[data-testid="rejoin"]').count()) === 1, 'rejoin button');
  assert((await page.locator('[data-testid="rejoin-spectator"]').count()) === 1, 'spectator button');
  await screenshot(page, 'lobby-lost');
});

await test('no more connection attempts after giving up', async () => {
  const n = sockets;
  await page.waitForTimeout(6000);
  assert(sockets === n, `${sockets - n} new sockets after lost`);
});

await test('back to home shows the plain form', async () => {
  await page.click('[data-testid="lost-home"]');
  await page.waitForSelector('[data-testid="lost-panel"]', { state: 'detached' });
  assert((await page.locator('[data-testid="create"]').count()) === 1, 'form is there');
});
await done();
