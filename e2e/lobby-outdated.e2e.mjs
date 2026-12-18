// The host restarted the server with a newer build while a page stayed open: the page's protocol version no longer
// matches (`badVersion`). It must stop for good and ask for a reload, not loop on "reconnecting" forever. An old page
// is made here by rewriting the version in its hello frames.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());

const OLD_PAGE = () => {
  if (!sessionStorage.getItem('e2e.old')) return;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    try {
      const f = JSON.parse(d);
      if (f?.m && typeof f.m.v === 'number') return send.call(this, JSON.stringify({ ...f, m: { ...f.m, v: f.m.v - 1 } }));
    } catch {
      /* not JSON */
    }
    return send.call(this, d);
  };
};

async function newPage() {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const n = { sockets: 0 };
  page.on('websocket', () => n.sockets++);
  await page.addInitScript(OLD_PAGE);
  return { page, n };
}

await test('seated, then the server is a newer build: a reload resumes into a clear "reload the page" state, no loop', async () => {
  const { page, n } = await newPage();
  await page.goto(app.url);
  await page.fill('[data-testid="name-input"]', 'Mira');
  await page.click('[data-testid="create"]');
  await page.waitForSelector('[data-testid="room"]');
  await page.evaluate(() => sessionStorage.setItem('e2e.old', '1'));
  await page.reload();
  await page.waitForSelector('[data-testid="outdated-panel"]');
  const s = n.sockets;
  await page.waitForTimeout(5000);
  assert(n.sockets === s, `${n.sockets - s} new sockets after badVersion`);
  assert((await page.locator('.conn-banner[data-status="reconnecting"]').count()) === 0, 'no reconnecting banner');
  assert((await page.locator('[data-testid="resuming"]').count()) === 0, 'not stuck on resuming');
  assert((await page.locator('[data-testid="form-error"]').count()) === 0, 'said once, in the panel');
  await screenshot(page, 'lobby-outdated');
  // The reload button reloads the page.
  await page.evaluate(() => ((window).__beforeReload = 1));
  await Promise.all([page.waitForEvent('load'), page.click('[data-testid="outdated-panel"] [data-testid="reload"]')]);
  assert((await page.evaluate(() => (window).__beforeReload)) === undefined, 'page reloaded');
  await page.context().close();
});

await test('a first create from an old page: the same reload state, no loop', async () => {
  const { page, n } = await newPage();
  await page.goto(app.url);
  await page.evaluate(() => sessionStorage.setItem('e2e.old', '1'));
  await page.reload();
  await page.fill('[data-testid="name-input"]', 'Mira');
  await page.click('[data-testid="create"]');
  await page.waitForSelector('[data-testid="outdated-panel"]');
  const s = n.sockets;
  await page.waitForTimeout(3000);
  assert(n.sockets === s, `${n.sockets - s} new sockets after badVersion`);
  assert((await page.locator('[data-testid="busy"]').count()) === 0, 'not stuck connecting');
  await page.context().close();
});
await done();
