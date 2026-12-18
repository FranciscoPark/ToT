// Practice mode with real key presses: DAS, line clears (a planner picks the moves, checked against the engine
// piece by piece), and top-out by hard-dropping in place.
import { createGame, step } from '../shared/index.ts';
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

const SEED = 4242;
const attr = (name) => page.$eval('[data-testid="playfield"]', (el, n) => el.dataset[n], name);
const num = async (name) => Number(await attr(name));
const open = async (seed = SEED) => {
  await page.goto(`${app.url}/practice?seed=${seed}`);
  await page.waitForSelector('[data-testid="playfield"]', { state: 'visible' });
  await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]')?.dataset.x !== undefined);
  await page.locator('body').click();
};

// ---- planner: choose rotation + shift per piece with the same engine the page runs ----------------------------
const ACTIONS = { cw: 'ArrowUp', ccw: 'KeyZ', left: 'ArrowLeft', right: 'ArrowRight', hardDrop: 'Space' };
function score(g, lines) {
  let holes = 0;
  let agg = 0;
  const heights = [];
  for (let x = 0; x < 10; x++) {
    let h = 0;
    for (let y = 39; y >= 0; y--) if (g.matrix[y * 10 + x]) { h = y + 1; break; }
    heights.push(h);
    agg += h;
    for (let y = 0; y < h; y++) if (!g.matrix[y * 10 + x]) holes++;
  }
  let bump = 0;
  for (let x = 1; x < 10; x++) bump += Math.abs(heights[x] - heights[x - 1]);
  return lines * 8 - holes * 6 - agg * 0.5 - bump * 0.4;
}
function plan(g) {
  let best = null;
  for (const rot of [[], ['cw'], ['cw', 'cw'], ['ccw']]) {
    for (let dx = -5; dx <= 5; dx++) {
      const moves = [...rot, ...Array(Math.abs(dx)).fill(dx < 0 ? 'left' : 'right'), 'hardDrop'];
      const r = step(g, moves.map((t) => ({ t })), g.lastMs);
      const lock = r.events.find((e) => e.t === 'lock');
      if (!lock || r.state.dead) continue;
      const s = score(r.state, lock.info.lines);
      if (!best || s > best.s) best = { s, moves, state: r.state, lines: lock.info.lines };
    }
  }
  return best;
}

await test('holding left slides the piece to the wall (DAS then ARR)', async () => {
  await open();
  const x0 = await num('x');
  assert(x0 > 0, `piece should start away from the wall, x=${x0}`);
  await page.keyboard.down('ArrowLeft');
  // Wait on board state, not on the clock: first the single step on press, then the DAS/ARR slide to the wall.
  await page.waitForFunction((x) => Number(document.querySelector('[data-testid="playfield"]').dataset.x) <= x - 1, x0, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]').dataset.x === '0', null, { timeout: 5000 });
  await page.keyboard.up('ArrowLeft');
  await screenshot(page, 'play-practice-start');
});

await test('DAS still repeats when the page has been open a while before the round (decision_needed 32)', async () => {
  // The bug: key presses were stamped with the page clock and polled with the round clock, so after some seconds in
  // the lobby a held key moved one cell and never repeated. Reach practice from the home screen (same page, no reload)
  // after 6 s, then the slide to the wall must take about DAS + 9 x ARR, far less than those 6 s.
  await page.goto(app.url);
  await page.waitForSelector('[data-testid="practice"]', { state: 'visible' });
  await page.waitForFunction(() => performance.now() > 6000, null, { timeout: 15000, polling: 200 });
  await page.click('[data-testid="practice"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]')?.dataset.x !== undefined);
  await page.locator('body').click();
  const x0 = await num('x');
  assert(x0 > 0, `piece should start away from the wall, x=${x0}`);
  await page.keyboard.down('ArrowLeft');
  try {
    await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]').dataset.x === '0', null, { timeout: 2500 });
  } finally {
    await page.keyboard.up('ArrowLeft');
  }
});

await test('real key presses clear lines (checked against the engine every piece)', async () => {
  await open();
  let g = createGame({ seed: SEED });
  let totalLines = 0;
  for (let piece = 1; piece <= 60 && totalLines < 4; piece++) {
    const p = plan(g);
    assert(p, 'planner found no move');
    for (const m of p.moves) {
      await page.keyboard.press(ACTIONS[m]);
      await page.waitForTimeout(8);
    }
    g = p.state;
    totalLines = g.stats.lines;
    await page.waitForFunction((n) => Number(document.querySelector('[data-testid="playfield"]').dataset.pieces) === n, piece, { timeout: 3000 });
    assert((await num('lines')) === totalLines, `after piece ${piece}: page has ${await attr('lines')} lines, engine ${totalLines}`);
  }
  assert(totalLines >= 4, `cleared ${totalLines} lines`);
  await screenshot(page, 'play-practice-lines');
});

await test('top-out shows the game-over panel; restart starts a fresh game', async () => {
  await open(99);
  for (let i = 0; i < 40; i++) {
    if (await page.$('[data-testid="practice-over"]')) break;
    await page.keyboard.press('Space');
    await page.waitForTimeout(25);
  }
  await page.waitForSelector('[data-testid="practice-over"]', { state: 'visible', timeout: 5000 });
  assert((await attr('dead')) === 'true', 'dead flag');
  await screenshot(page, 'play-practice-over');
  await page.keyboard.press('KeyR');
  await page.waitForSelector('[data-testid="practice-over"]', { state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]').dataset.pieces === '0');
  assert((await attr('dead')) === 'false', 'new game is alive');
});

await test('R restarts in the middle of a run (pieces back to 0)', async () => {
  await open();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Space');
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="playfield"]').dataset.pieces) >= 3, null, { timeout: 3000 });
  await page.keyboard.press('KeyR');
  await page.waitForFunction(() => document.querySelector('[data-testid="playfield"]')?.dataset.pieces === '0', null, { timeout: 3000 });
  assert((await attr('dead')) === 'false', 'new game is alive');
});

await test('Escape goes home during a run', async () => {
  await open();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => location.pathname === '/', null, { timeout: 3000 });
});

await test('Space pressed right after game over does not restart or leave (panel and stats stay)', async () => {
  await open(99);
  for (let i = 0; i < 40; i++) {
    if (await page.$('[data-testid="practice-over"]')) break;
    await page.keyboard.press('Space');
    await page.waitForTimeout(25);
  }
  await page.waitForSelector('[data-testid="practice-over"]', { state: 'visible', timeout: 5000 });
  const before = await page.$eval('[data-testid="practice-over"]', (el) => el.textContent);
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(40);
  }
  assert(await page.$('[data-testid="practice-over"]'), 'panel still shown');
  assert(new URL(page.url()).pathname === '/practice', 'still on /practice');
  assert((await page.$eval('[data-testid="practice-over"]', (el) => el.textContent)) === before, 'stats unchanged');
});

await test('after game over, Tab then Enter on the home button goes home (not a restart)', async () => {
  await open(99);
  for (let i = 0; i < 40; i++) {
    if (await page.$('[data-testid="practice-over"]')) break;
    await page.keyboard.press('Space');
    await page.waitForTimeout(25);
  }
  await page.waitForSelector('[data-testid="practice-over"]', { state: 'visible', timeout: 5000 });
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.textContent);
  assert(focused === '홈으로' || focused === 'Home', `focus is on the home button, got ${focused}`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.pathname === '/', null, { timeout: 3000 });
});

await test('the practice hint shows the keys in use: hold rebound to V in Settings shows V, not C', async () => {
  await open();
  const hint = page.locator('.practice-help');
  assert((await hint.innerText()).includes('C 홀드'), `default hint: ${await hint.innerText()}`);
  await page.goto(`${app.url}/settings`);
  await page.click('[data-testid="bind-hold"]');
  await page.keyboard.press('KeyV');
  await page.waitForSelector('[data-testid="key-row-hold"] [data-code="KeyV"]');
  await page.click('[data-testid="unbind-hold-KeyC"]');
  await open();
  const text = await hint.innerText();
  assert(text.includes('V 홀드') && !text.includes('C 홀드'), `rebound hint: ${text}`);
  assert(text.includes('R 다시 시작') && text.includes('Esc 홈으로'), `restart and home are in the hint: ${text}`);
  await screenshot(page, 'play-practice-hint');
  await page.evaluate(() => localStorage.removeItem('tot.handling'));
});

await test('mute toggle', async () => {
  await open();
  const btn = page.locator('.play-mute');
  const before = await btn.getAttribute('aria-pressed');
  await btn.click();
  assert((await btn.getAttribute('aria-pressed')) !== before, 'aria-pressed flipped');
  assert(JSON.parse(await page.evaluate(() => localStorage.getItem('tot.sound'))).muted === (before === 'true'), 'shares the settings screen mute (tot.sound)');
  assert((await btn.innerText()).trim().length > 0 && (await btn.getAttribute('title')), 'visible label and an action title');
  await btn.click();
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
