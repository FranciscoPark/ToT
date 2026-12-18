// Garbage meter (one tick per board row, number at the top of the fill, danger beyond colour), the English wins
// label, and the flash on the card of whoever just sent me garbage. Preview page: real GameScreen and PlayField.
import { createPreviewServer } from './vite-preview.mjs';
import { assert, done, launchBrowser, onExit, screenshot, test } from './lib.mjs';

const root = new URL('../', import.meta.url).pathname;
const vite = await createPreviewServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false }, clearScreen: false });
await vite.listen();
onExit(() => vite.close());
const url = `http://127.0.0.1:${vite.httpServer.address().port}/client/hud/preview/index.html`;
const browser = await launchBrowser();
onExit(() => browser.close());
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(url);
await page.waitForSelector('[data-testid="top-bar"]');
await page.evaluate(() => window.__hud.apply({ players: 6, elapsedMs: 3000 }));
await page.waitForSelector('[data-testid="playfield"] canvas');

// The play lane republishes its own queue every 250 ms, so each case sets the value and reads at once.
const withPending = (n, fn) => page.evaluate(async ([n, src]) => {
  const hold = setInterval(() => window.__hud.local({ pending: n }), 8); // the play lane republishes its own 0
  window.__hud.local({ pending: n });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const out = new Function(`return (${src})()`)();
  clearInterval(hold);
  return out;
}, [n, fn.toString()]);

await test('the meter is 20 board rows tall, one row per pending line, with a tick per row', async () => {
  const r = await withPending(5, () => {
    const m = document.querySelector('[data-testid="garbage-meter"]').getBoundingClientRect();
    const cv = document.querySelector('.board-canvas').getBoundingClientRect();
    const row = cv.height / 22; // the canvas draws 22 rows (2 hidden)
    const fill = Number(document.querySelector('[data-testid="garbage-meter-wrap"]').style.getPropertyValue('--fill'));
    return { rows: m.height / row, fillRows: fill * (m.height / row), ticks: !!document.querySelector('.gm-ticks'), bottomGap: Math.abs(m.bottom - cv.bottom) };
  });
  assert(Math.abs(r.rows - 20) < 0.6, `meter spans ${r.rows} rows`);
  assert(Math.abs(r.fillRows - 5) < 0.2, `5 pending lines fill ${r.fillRows} rows`);
  assert(r.ticks && r.bottomGap < 2, 'ticks drawn, meter sits on the board bottom');
});

await test('the number is shown big beside the fill; above 8 the danger state has stripes, a frame and a label', async () => {
  const calm = await withPending(6, () => ({ n: document.querySelector('.gm-n')?.textContent, tag: !!document.querySelector('.gm-tag'), stripes: !!document.querySelector('.gm-stripes') }));
  assert(calm.n === '6' && !calm.tag && !calm.stripes, JSON.stringify(calm));
  const hot = await withPending(11, () => ({ n: document.querySelector('.gm-n')?.textContent, tag: document.querySelector('.gm-tag')?.textContent, stripes: !!document.querySelector('.gm-stripes'), outline: getComputedStyle(document.querySelector('.gm-n')).outlineStyle, size: getComputedStyle(document.querySelector('.gm-n')).fontSize }));
  assert(hot.n === '11' && hot.tag === '위험' && hot.stripes && hot.outline === 'solid', JSON.stringify(hot));
  await screenshot(page, 'meter-danger');
  await withPending(3, () => 0);
  await screenshot(page, 'meter-calm');
});

await test('opponent cards say "Wins N" in English', async () => {
  await page.evaluate(() => window.__hud.lang('en'));
  const t = await page.locator('[data-testid="opp-민준"]').textContent();
  assert(/Wins \d/.test(t) && !/\d W\b/.test(t), t);
  await page.evaluate(() => window.__hud.lang('ko'));
});

await test('whoever just sent me garbage gets a flash on their card, then it clears', async () => {
  assert((await page.locator('[data-testid="opp-hit"]').count()) === 0, 'no flash before');
  await page.evaluate(() => window.__hud.emit({ t: 'garbage', id: 900, lines: 2, hole: 3, from: 'p3' }));
  await page.waitForSelector('[data-testid="opp-서연"] [data-testid="opp-hit"]');
  assert((await page.locator('[data-testid="opp-민준"] [data-testid="opp-hit"]').count()) === 0, 'only the sender');
  await screenshot(page, 'meter-hit');
  await page.evaluate(() => window.__hud.emit({ t: 'garbage', id: 901, lines: 1, hole: 3, from: 'p4' }));
  await page.waitForSelector('[data-testid="opp-하준"] [data-testid="opp-hit"]');
  assert((await page.locator('[data-testid="opp-서연"] [data-testid="opp-hit"]').count()) === 0, 'flash moved to the new sender');
  await page.waitForFunction(() => !document.querySelector('[data-testid="opp-hit"]'), null, { timeout: 3000 });
});
await done();
