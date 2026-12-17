// How-to-play dialog: reachable from home and the waiting room, shows the attack table, closes with Esc, ko/en.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

await test('home: open, attack table matches the rules, Esc closes and returns focus', async () => {
  await page.goto(app.url);
  await page.click('[data-testid="howto-open"]');
  await page.waitForSelector('[data-testid="howto"]');
  const rows = await page.locator('[data-testid="attack-table"] tbody tr').evaluateAll((r) => r.map((x) => [...x.children].map((c) => c.textContent)));
  const sent = rows.slice(0, 4).map((r) => r[1]).join();
  assert(sent === '0,1,2,4', `1-4 line rows send ${sent}`);
  assert(rows.some((r) => r[1] === '+3'), 'combo 6+ is +3');
  assert(rows.at(-1)[1] === '+1', 'back-to-back +1');
  await screenshot(page, 'lobby-howto');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="howto"]', { state: 'detached' });
  assert((await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'howto-open', 'focus back on the opener');
});

await test('shows my own key bindings and switches to English', async () => {
  await page.evaluate(() => localStorage.setItem('tot.handling', JSON.stringify({ keys: { hold: ['KeyV'] } })));
  await page.evaluate(() => localStorage.setItem('tot.lang', 'en'));
  await page.reload();
  await page.click('[data-testid="howto-open"]');
  const text = await page.locator('[data-testid="howto"]').innerText();
  assert(text.includes('How to play') && text.includes('Hold') && /\bV\b/.test(text), 'English text with the remapped hold key');
  await screenshot(page, 'lobby-howto-en');
  await page.click('[data-testid="howto-close"]');
  await page.waitForSelector('[data-testid="howto"]', { state: 'detached' });
});

await test('waiting room: the dialog is there too', async () => {
  await page.fill('[data-testid="name-input"]', 'Mira');
  await page.click('[data-testid="create"]');
  await page.waitForSelector('[data-testid="room"]');
  await page.click('[data-testid="howto-open"]');
  await page.waitForSelector('[data-testid="howto"]');
  await page.click('[data-testid="howto"] [data-testid="howto-close"]');
  await page.waitForSelector('[data-testid="room"]');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
await done();
