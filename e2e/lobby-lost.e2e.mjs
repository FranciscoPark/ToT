// The server goes away: the client keeps reconnecting (past the 10 s grace the seat is held, decision #24). When a
// server answers again but no longer knows the seat (it restarted), the client stops cleanly and offers a way back.
import { startHost } from '../server/app.ts';
import { fileURLToPath } from 'node:url';
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
let closed = false;
let restarted = null;
onExit(() => !closed && app.close());
onExit(() => restarted?.close());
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
  // Past the grace it keeps trying: the seat may still be held.
  await page.waitForTimeout(12_000);
  assert((await page.locator('.conn-banner[data-status="reconnecting"]').count()) === 1, 'still reconnecting past the grace');
  assert((await page.locator('[data-testid="lost-panel"]').count()) === 0, 'no lost panel while nobody has said the seat is gone');
  // The server comes back on the same address, without the room: the seat is gone for real.
  restarted = await startHost({ port: app.port, host: '127.0.0.1', distDir: fileURLToPath(new URL('../dist', import.meta.url)), log: () => {} });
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
