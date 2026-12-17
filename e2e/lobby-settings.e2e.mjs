// Settings screen: keys, handling, sound, theme and language persist across a reload; practice and back links work.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const stored = (key) => page.evaluate((k) => localStorage.getItem(k), key);

await test('home opens settings and settings goes back', async () => {
  await page.goto(app.url);
  await page.click('[data-testid="open-settings"]');
  await page.waitForSelector('[data-testid="settings"]');
  assert(new URL(page.url()).pathname === '/settings', 'path /settings');
  await screenshot(page, 'lobby-settings');
  await page.click('[data-testid="settings-back"]');
  await page.waitForSelector('[data-testid="home"]');
});

await test('rebinding a key captures the next key press and saves it', async () => {
  await page.goto(`${app.url}/settings`);
  await page.click('[data-testid="bind-hold"]');
  await page.waitForSelector('[data-testid="capturing"]');
  await page.keyboard.press('KeyV');
  await page.waitForSelector('[data-testid="key-row-hold"] [data-code="KeyV"]');
  const h = JSON.parse(await stored('tot.handling'));
  assert(h.keys.hold.join() === 'KeyC,KeyV', `hold keys ${h.keys.hold}`);
  // The target keys cannot be bound.
  await page.click('[data-testid="bind-ccw"]');
  await page.keyboard.press('Digit1');
  await page.waitForSelector('[data-testid="key-note"]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="capturing"]', { state: 'detached' });
  // The only key of another action is not taken over.
  await page.click('[data-testid="bind-ccw"]');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => /하나뿐|only/.test(document.querySelector('[data-testid="key-note"]')?.textContent ?? ''));
  await page.keyboard.press('Escape');
});

await test('DAS, ARR, SDF, volume and mute persist', async () => {
  await page.locator('[data-testid="das-range"]').fill('120');
  await page.locator('[data-testid="arr-range"]').fill('0');
  await page.locator('[data-testid="sdf-range"]').fill('30');
  await page.locator('[data-testid="volume-range"]').fill('25');
  await page.check('[data-testid="mute"]');
  const h = JSON.parse(await stored('tot.handling'));
  assert(h.dasMs === 120 && h.arrMs === 0 && h.sdf === 30, JSON.stringify(h));
  assert((await page.locator('[data-testid="arr-value"]').innerText()).length > 0, 'ARR instant label');
  const s = JSON.parse(await stored('tot.sound'));
  assert(s.volume === 0.25 && s.muted === true, JSON.stringify(s));
});

await test('theme and language change at once and persist', async () => {
  await page.click('[data-testid="theme-paper"]');
  assert((await page.evaluate(() => document.documentElement.dataset.theme)) === 'paper', 'data-theme paper');
  await page.click('[data-testid="lang-en"]');
  await page.waitForFunction(() => document.querySelector('.settings-head h1')?.textContent === 'Settings');
  assert((await page.evaluate(() => document.documentElement.lang)) === 'en', 'html lang');
  await screenshot(page, 'lobby-settings-en');
  await page.reload();
  await page.waitForSelector('[data-testid="settings"]');
  assert((await page.evaluate(() => document.documentElement.dataset.theme)) === 'paper', 'theme after reload');
  assert((await page.locator('.settings-head h1').innerText()) === 'Settings', 'English after reload');
  assert((await page.locator('[data-testid="das-range"]').inputValue()) === '120', 'DAS after reload');
  assert(await page.locator('[data-testid="mute"]').isChecked(), 'mute after reload');
  assert((await page.locator('[data-testid="key-row-hold"] [data-code="KeyV"]').count()) === 1, 'key after reload');
});

await test('reset puts handling back to the defaults', async () => {
  await page.click('[data-testid="reset-all"]');
  const h = JSON.parse(await stored('tot.handling'));
  assert(h.dasMs === 167 && h.arrMs === 33 && h.sdf === 20 && h.keys.hold.join() === 'KeyC', JSON.stringify(h));
  await page.click('[data-testid="lang-ko"]');
});

await test('practice link goes to /practice', async () => {
  await page.goto(app.url);
  await page.click('[data-testid="practice"]');
  await page.waitForFunction(() => location.pathname === '/practice');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
await done();
