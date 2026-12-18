// Leaving a match from the game screen: the top bar's "Leave" button and Escape open a confirmation; staying keeps
// the round going (keys play the board again), leaving goes home and the room carries on without that player.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, ds, dsNum, joinRoom, readyAndStart, setup, sleep, waitDs, waitPlaying, waitResult } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const a = await newPlayer('Aa');
const b = await newPlayer('Bb');
const c = await newPlayer('Cc');
const all = [a, b, c];
const code = await createRoom(a, app);
for (const p of [b, c]) await joinRoom(p, app, code);
await a.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
await readyAndStart(a, all);
for (const p of all) await waitPlaying(p);

const DIALOG = '[data-testid="leave-dialog"]';
const focused = (p) => p.page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName);
const dialogOpen = async (p) => (await p.page.$(DIALOG)) !== null;
/** One hard drop lands one more piece (the keys reach the board). */
async function dropsOne(p) {
  const before = await dsNum(p, 'pieces');
  await p.page.keyboard.press('Space');
  await waitDs(p, 'pieces', (v, n) => Number(v) === n + 1, 4000, before);
}

await test('the top bar has a Leave button; it opens the dialog with focus on "stay"', async () => {
  await c.page.click('[data-testid="leave-open"]');
  await c.page.waitForSelector(DIALOG);
  assert((await c.page.getAttribute(DIALOG, 'role')) === 'dialog', 'role=dialog');
  assert((await c.page.getAttribute(DIALOG, 'data-kind')) === 'round', 'in-round wording');
  const text = await c.page.innerText(DIALOG);
  assert(text.includes('매치에서 나갈까요?') && text.includes('이번 라운드는 탈락으로 처리돼요.'), `dialog text: ${text}`);
  assert((await focused(c)) === 'leave-stay', `focus on stay, got ${await focused(c)}`);
  await screenshot(c.page, 'hud-leave-dialog');
});

await test('while open, game keys aimed at the page are cancelled (no scrolling); Space/Enter on the dialog are not', async () => {
  const r = await c.page.evaluate(() => {
    const fire = (el, code, key) => !el.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true }));
    const stay = document.querySelector('[data-testid="leave-stay"]');
    return { arrowBody: fire(document.body, 'ArrowDown', 'ArrowDown'), spaceBody: fire(document.body, 'Space', ' '), spaceStay: fire(stay, 'Space', ' '), enterStay: fire(stay, 'Enter', 'Enter') };
  });
  assert(r.arrowBody && r.spaceBody, `page keys cancelled: ${JSON.stringify(r)}`);
  assert(!r.spaceStay && !r.enterStay, `dialog keys pass: ${JSON.stringify(r)}`);
  assert(await dialogOpen(c), 'still open');
});

await test('while open, Space presses the focused "stay" button and does not play the board; Enter afterwards does not reopen', async () => {
  const pieces = await dsNum(c, 'pieces');
  await c.page.keyboard.press('Space');
  await c.page.waitForSelector(DIALOG, { state: 'detached', timeout: 3000 });
  await sleep(150);
  assert((await dsNum(c, 'pieces')) === pieces, 'no piece dropped while the dialog was open');
  assert((await focused(c)) !== 'leave-open', 'focus not left on the Leave button');
  await c.page.keyboard.press('Enter');
  await sleep(150);
  assert(!(await dialogOpen(c)), 'Enter after Stay did not reopen the dialog');
  await dropsOne(c);
  assert(!(await dialogOpen(c)), 'Space on the game did not reopen the dialog');
  assert((await ds(c, 'dead')) !== 'true', 'still playing');
});

await test('after closing, an auto-repeat of a key held from before is ignored until a fresh press', async () => {
  await c.page.click('[data-testid="leave-open"]');
  await c.page.waitForSelector(DIALOG);
  await c.page.click('[data-testid="leave-stay"]');
  await c.page.waitForSelector(DIALOG, { state: 'detached', timeout: 3000 });
  assert((await focused(c)) !== 'leave-open', 'mouse Stay: focus not left on the Leave button');
  const pieces = await dsNum(c, 'pieces');
  const prevented = await c.page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, cancelable: true })));
  await c.page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' })));
  await sleep(150);
  assert((await dsNum(c, 'pieces')) === pieces, 'a held-over Space repeat did not hard drop');
  assert(prevented, 'the dropped repeat still has its default cancelled');
  await dropsOne(c);
});

await test('Escape opens the dialog; arrows do nothing; Tab stays inside; Escape closes and keys work again', async () => {
  await c.page.keyboard.press('Escape');
  await c.page.waitForSelector(DIALOG);
  assert((await focused(c)) === 'leave-stay', 'focus moved into the dialog');
  const pieces = await dsNum(c, 'pieces');
  await c.page.keyboard.press('ArrowLeft');
  await c.page.keyboard.press('Tab');
  assert((await focused(c)) === 'leave-confirm', 'Tab -> leave');
  await c.page.keyboard.press('Tab');
  assert((await focused(c)) === 'leave-stay', 'Tab wraps to stay');
  await c.page.keyboard.press('Escape');
  await c.page.waitForSelector(DIALOG, { state: 'detached', timeout: 3000 });
  assert((await dsNum(c, 'pieces')) === pieces, 'no piece while open');
  await dropsOne(c);
  assert((await ds(c, 'dead')) !== 'true', 'still playing');
});

await test('Leave: home at once; the others see the player gone and play on', async () => {
  await c.page.keyboard.press('Escape');
  await c.page.waitForSelector(DIALOG);
  await c.page.keyboard.press('Tab');
  await c.page.keyboard.press('Enter');
  await c.page.waitForSelector('[data-testid="home"]', { timeout: 5000 });
  assert(!(await c.page.$('[data-testid="top-bar"]')), 'no game screen after leaving');
  for (const p of [a, b]) {
    await p.page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="opp-Cc"]');
      return !card || card.getAttribute('data-out') === 'true';
    }, null, { timeout: 5000 });
    assert((await ds(p, 'dead')) !== 'true', `${p.name} still in the round`);
    await dropsOne(p);
  }
  await screenshot(a.page, 'hud-leave-after');
});

await test('the room goes on: the round ends between the two left, the next one starts', async () => {
  await dieFast(b);
  await waitResult(a);
  const table = await a.page.innerText('[data-testid="ranking"]');
  assert(table.includes('Cc') && !/\?/.test(table), `the leaver keeps their name in the round result: ${table}`);
  await screenshot(a.page, 'hud-leave-result');
  for (const p of [a, b]) await p.page.waitForFunction(() => document.querySelector('[data-testid="round"]')?.textContent?.includes('2'), null, { timeout: 20000 });
  for (const p of [a, b]) await waitPlaying(p);
  assert((await a.page.locator('.opp').count()) === 1, 'one opponent left on Aa\'s rail');
});

await test('the same nickname can join again (the seat was freed, not held)', async () => {
  await c.page.goto(`${app.url}/r/${code}`);
  await c.page.fill('[data-testid="name-input"]', 'Cc');
  await c.page.click('[data-testid="join"]');
  await c.page.waitForSelector('[data-testid="top-bar"], [data-testid="room"]', { timeout: 5000 });
  assert(!(await c.page.$('[data-testid="name-error"]:not(:empty)')), 'no nameTaken');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
