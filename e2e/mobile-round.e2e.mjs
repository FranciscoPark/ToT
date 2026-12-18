// Mobile (390x844 portrait, touch only): a 6-seat round from the lobby to the result. One phone plus five bots.
// Proves: the layout fits with six players; every touch button really drives the piece (move, DAS repeat, rotate, hold,
// soft drop, hard drop); tapping an opponent aims at them; the mode button cycles and clears the aim; the round ends
// and the result shows. No keyboard is used for play.
import { screenshot, test, done } from './lib.mjs';
import {
  assert, centerOf, failDeferred, soft, ds, dsNum, expectLayout, layoutReport, newPhone, phoneCreate, phoneReadyStart, phoneWaitPlaying, PF, pressKey, seatBots, setup, sleep, tap, tapKey, touchUp, waitDs, waitPieces, waitResult, RESULT,
} from './mobile-helpers.mjs';

const base = await setup();
const { app, problems } = base;
const me = await newPhone(base, 'Mo');
let bots;
const canvasPng = (sel) => me.page.locator(sel).first().screenshot();
const same = (a, b) => Buffer.compare(a, b) === 0;

await test('lobby by touch: create, five bots sit, ready, start', async () => {
  const code = await phoneCreate(me, app);
  bots = await seatBots(app, code, 5);
  await me.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 6, null, { timeout: 8000 });
  await phoneReadyStart(me, { wins: 1 });
  await phoneWaitPlaying(me);
  assert((await me.page.locator('[data-testid="touch-controls"]').count()) === 1, 'touch controls shown');
  assert(await me.page.evaluate(() => document.documentElement.classList.contains('play-lock')), 'play-lock on <html>');
});

await test('portrait layout with six players: no scroll, board biggest, controls >= 44 px, cards apart', async () => {
  const rep = await layoutReport(me.page, { opponents: 5 });
  if (rep.problems.length) await screenshot(me.page, 'mobile-round-layout-fail');
  expectLayout(rep, 'portrait');
  console.log(`    board ${Math.round(rep.board.w)}x${Math.round(rep.board.h)}; cards ${rep.cards.map((c) => `${Math.round(c.w)}x${Math.round(c.h)}`).join(' ')}; buttons ${rep.buttons.map((b) => `${Math.round(b.w)}x${Math.round(b.h)}`).join(' ')}`);
});

await test('touch moves: left/right tap, held repeat after DAS, rotate, hold, soft drop, hard drop', async () => {
  const pieces0 = await dsNum(me, 'pieces');
  // Single taps move one column each way.
  const x0 = await dsNum(me, 'x');
  await tapKey(me, 'right');
  await waitDs(me, 'x', (v, a) => Number(v) === a + 1, 2000, x0);
  await tapKey(me, 'left');
  await waitDs(me, 'x', (v, a) => Number(v) === a, 2000, x0);

  // Held right to the wall, then held left: x keeps decreasing step after step (DAS then ARR repeat).
  await soft('held buttons repeat after DAS', async () => {
    await pressKey(me, 'right');
    await sleep(900);
    await touchUp(me);
    const xr = await dsNum(me, 'x');
    assert(xr >= x0 + 2, `holding right repeated: x ${x0} -> ${xr}`);
    await me.page.evaluate((sel) => {
      const el = document.querySelector(sel);
      window.__xs = [];
      new MutationObserver(() => window.__xs.push([performance.now(), Number(el.dataset.x)])).observe(el, { attributes: true, attributeFilter: ['data-x'] });
    }, PF);
    await pressKey(me, 'left');
    await sleep(900);
    await touchUp(me);
    const xs = await me.page.evaluate(() => window.__xs);
    const seq = xs.map((s) => s[1]).filter((v, i, a) => i === 0 || v !== a[i - 1]);
    assert(seq.length >= 4 && seq.every((v, i) => i === 0 || v < seq[i - 1]), `held left keeps decreasing: ${seq}`);
  });
  assert((await dsNum(me, 'pieces')) === pieces0, 'no piece locked while moving (test too slow?)');

  // Rotate: clockwise changes the piece image (an O piece does not change: try the next piece), counter-clockwise undoes it.
  let rotated = false;
  for (let i = 0; i < 4 && !rotated; i++) {
    const y = await ds(me, 'y');
    const before = await canvasPng('[data-testid="board-canvas"]');
    await tapKey(me, 'cw');
    await sleep(60);
    const after = await canvasPng('[data-testid="board-canvas"]');
    if ((await ds(me, 'y')) === y && !same(before, after)) {
      rotated = true;
      await tapKey(me, 'ccw');
      await sleep(60);
      const back = await canvasPng('[data-testid="board-canvas"]');
      if ((await ds(me, 'y')) === y) assert(same(before, back) || !same(after, back), 'ccw rotates the other way');
    } else {
      await tapKey(me, 'hardDrop');
      await waitPieces(me, await dsNum(me, 'pieces') - 1);
      await sleep(100);
    }
  }
  assert(rotated, 'cw changed the piece on screen');

  // Hold: the hold slot fills; the held piece is swapped in (pieces counter does not move).
  const holdBefore = await canvasPng('.playfield-hold .slot-canvas');
  const p1 = await dsNum(me, 'pieces');
  await tapKey(me, 'hold');
  await sleep(120);
  const holdAfter = await canvasPng('.playfield-hold .slot-canvas');
  assert(!same(holdBefore, holdAfter), 'hold slot changed after tapping hold');
  assert((await dsNum(me, 'pieces')) === p1 || (await dsNum(me, 'pieces')) === p1 + 1, 'hold does not count as a piece');

  // Soft drop: the piece falls much faster than gravity while held.
  const y1 = await dsNum(me, 'y');
  const pc = await dsNum(me, 'pieces');
  await pressKey(me, 'softDrop');
  await sleep(250);
  await touchUp(me);
  const y2 = await dsNum(me, 'y');
  assert((await dsNum(me, 'pieces')) === pc ? Math.abs(y2 - y1) >= 3 : true, `soft drop moved the piece: y ${y1} -> ${y2}`);

  // Hard drop: a quick tap locks the piece.
  const p2 = await dsNum(me, 'pieces');
  await tapKey(me, 'hardDrop');
  await waitDs(me, 'pieces', (v, a) => Number(v) > a, 3000, p2);
});

await test('tap an opponent card to aim; tap another to move the aim; the mode button cycles and leaves manual', async () => {
  const cards = await me.page.locator('.opp').evaluateAll((els) => els.map((e) => e.dataset.testid));
  assert(cards.length === 5, `${cards.length} cards`);
  const targeted = () => me.page.locator('.opp[data-target="true"]').evaluateAll((els) => els.map((e) => e.dataset.testid));
  const waitTarget = (want) => me.page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('.opp[data-target="true"]')].map((e) => e.dataset.testid)) === JSON.stringify(w), want, { timeout: 4000 });
  await tap(me, `[data-testid="${cards[1]}"]`);
  await waitTarget([cards[1]]);
  await tap(me, `[data-testid="${cards[3]}"]`);
  await waitTarget([cards[3]]);
  assert((await me.page.locator(`[data-testid="${cards[3]}"]`).getAttribute('aria-pressed')) === 'true', 'aria-pressed follows the aim');

  const mode0 = await me.page.getAttribute('[data-testid="mode-cycle"]', 'data-mode');
  const text0 = (await me.page.locator('[data-testid="mode-cycle"]').innerText()).trim();
  await tap(me, '[data-testid="mode-cycle"]');
  await me.page.waitForFunction((m) => document.querySelector('[data-testid="mode-cycle"]')?.dataset.mode !== m, mode0, { timeout: 4000 });
  const mode1 = await me.page.getAttribute('[data-testid="mode-cycle"]', 'data-mode');
  const text1 = (await me.page.locator('[data-testid="mode-cycle"]').innerText()).trim();
  assert(mode1 !== 'manual' && mode1 !== mode0 && text1 !== text0, `mode ${mode0}/${text0} -> ${mode1}/${text1}`);
  // random/retaliate leave manual: the server picks the target itself (a card may still carry data-target, it is the server's pick).
  assert((await targeted()).length <= 1, `at most one card aimed at: ${await targeted()}`);
  // Cycle again: back to the first or on to the next; still never manual, never an aim.
  await tap(me, '[data-testid="mode-cycle"]');
  await me.page.waitForFunction((m) => document.querySelector('[data-testid="mode-cycle"]')?.dataset.mode !== m, mode1, { timeout: 4000 });
  assert((await me.page.getAttribute('[data-testid="mode-cycle"]', 'data-mode')) !== 'manual', 'cycle skips manual');
  // Aim again: the mode goes back to manual-by-tap (the cycle button shows no manual entry but follows the server), the next tap leaves it.
  await tap(me, `[data-testid="${cards[0]}"]`);
  await waitTarget([cards[0]]);
  await me.page.waitForFunction(() => document.querySelector('[data-testid="mode-cycle"]')?.dataset.mode === 'manual', null, { timeout: 4000 });
  await tap(me, '[data-testid="mode-cycle"]');
  await me.page.waitForFunction(() => document.querySelector('[data-testid="mode-cycle"]')?.dataset.mode !== 'manual', null, { timeout: 4000 });
  await screenshot(me.page, 'mobile-round-playing');
});

await test('play on by touch only until the round ends; the result shows', async () => {
  // Top out by spamming hard drop; the other seats then play on and are told to leave if they take too long.
  for (let i = 0; i < 70 && (await ds(me, 'dead')) !== 'true'; i++) {
    await tapKey(me, 'hardDrop');
    await sleep(30);
  }
  await waitDs(me, 'dead', (v) => v === 'true', 5000);
  assert((await me.page.locator('[data-testid="ko"]').count()) === 1, 'KO chip shows');
  // Let the bots fight a little (a real round end), then bound the wait: all but one leave.
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !(await me.page.locator(RESULT).first().isVisible().catch(() => false))) await sleep(300);
  if (!(await me.page.locator(RESULT).first().isVisible().catch(() => false))) for (const b of bots.slice(0, 4)) b.leave();
  await waitResult(me, 20000);
  await screenshot(me.page, 'mobile-round-result');
  const rows = await me.page.locator('[data-testid="ranking"] tr, [data-testid="result-row"]').count();
  assert(rows >= 2, `result lists players (${rows})`);
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
await test('deferred checks', async () => failDeferred());

await done();
