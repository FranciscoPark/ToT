// Smoke: the built app loads in Chrome, shows the home screen, and logs no errors.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

await test('home screen renders', async () => {
  await page.goto(app.url);
  await page.waitForSelector('[data-testid="home"]', { state: 'visible' });
  assert((await page.title()) === 'ToT', `title is ${await page.title()}`);
  const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  assert(theme, 'html has no data-theme');
  await screenshot(page, 'smoke-home');
});

await test('/r/ABCD still shows home', async () => {
  await page.goto(`${app.url}/r/ABCD`);
  await page.waitForSelector('[data-testid="home"]', { state: 'visible' });
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
