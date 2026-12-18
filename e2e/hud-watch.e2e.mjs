// An eliminated player's screen: KO beat on their own board, then the remaining boards take the centre (live first,
// out ones dimmed with rank, who aims at whom), their own board a small dimmed card; the round result shows over
// it; the next round puts the playing layout back. Preview page = real GameScreen, PlayField and store reducer.
// Screenshots: screenshots/watch-*.png.
import { createPreviewServer } from './vite-preview.mjs';
import { assert, done, launchBrowser, onExit, screenshot, test } from './lib.mjs';

const root = new URL('../', import.meta.url).pathname;
const vite = await createPreviewServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false }, clearScreen: false });
await vite.listen();
onExit(() => vite.close());
const url = `http://127.0.0.1:${vite.httpServer.address().port}/client/hud/preview/index.html`;
const browser = await launchBrowser();
onExit(() => browser.close());

const apply = (page, o) => page.evaluate((o) => window.__hud.apply(o), o);
const emit = (page, m) => page.evaluate((m) => window.__hud.emit(m), m);
const count = (page, sel) => page.locator(sel).count();
const visible = (page, sel) => page.locator(sel).first().isVisible();

async function openPage(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(url);
  await page.waitForSelector('[data-testid="top-bar"]');
  return page;
}

/** Boards big enough to read, all on screen, none overlapping, names whole. */
async function watchGeometry(page, label, minBoard) {
  const r = await page.evaluate(() => {
    const vw = innerWidth;
    const vh = innerHeight;
    const figs = [...document.querySelectorAll('.watch-view .spec')].map((f) => {
      const b = f.querySelector('.opp-frame, .own-card-board').getBoundingClientRect();
      const fr = f.getBoundingClientRect();
      const name = f.querySelector('.opp-name');
      return { own: f.classList.contains('own-card'), w: b.width, l: fr.left, t: fr.top, r: fr.right, b: fr.bottom, cut: name.scrollWidth > name.clientWidth + 1 };
    });
    const bad = [];
    if (document.documentElement.scrollHeight > vh + 1 || document.documentElement.scrollWidth > vw + 1) bad.push('page scrolls');
    figs.forEach((f, i) => {
      if (f.l < -1 || f.t < -1 || f.r > vw + 1 || f.b > vh + 1) bad.push(`board ${i} off screen`);
      if (f.cut) bad.push(`name ${i} cut`);
      figs.slice(i + 1).forEach((g, j) => {
        if (f.l < g.r - 1 && g.l < f.r - 1 && f.t < g.b - 1 && g.t < f.b - 1) bad.push(`boards ${i} and ${i + j + 1} overlap`);
      });
    });
    return { bad, widths: figs.filter((f) => !f.own).map((f) => Math.round(f.w)), own: figs.find((f) => f.own)?.w ?? 0 };
  });
  assert(r.bad.length === 0, `${label}: ${r.bad.join('; ')}`);
  assert(Math.min(...r.widths) >= minBoard, `${label}: boards too small ${r.widths}`);
  assert(r.own < Math.min(...r.widths), `${label}: own card (${r.own}) is not smaller than the others ${r.widths}`);
}

const page = await openPage(1280, 720);

await test('playing layout first: own board in the centre, rails with live boards, no watch view', async () => {
  await apply(page, { players: 6, elapsedMs: 3000 });
  await page.waitForSelector('[data-testid="playfield"] canvas');
  assert(await visible(page, '[data-testid="playfield"]'), 'own board shown');
  assert((await count(page, '.opponent-rail .opp')) === 5, 'five rail cards');
  assert((await count(page, '[data-testid="watch-view"]')) === 0 && (await count(page, '[data-testid="ko-beat"]')) === 0, 'no watch layer');
  await screenshot(page, 'watch-1-playing');
});

await test('eliminated early: KO beat with the rank, then the watching layout', async () => {
  await emit(page, { t: 'dead', player: 'p1', place: 6, at: Date.now() });
  await page.waitForSelector('[data-testid="ko-beat"]');
  assert((await page.locator('[data-testid="ko-beat"]').textContent()).includes('6위'), 'beat shows my rank');
  assert(await visible(page, '[data-testid="playfield"]'), 'my dead board is still the thing on screen during the beat');
  await screenshot(page, 'watch-2-ko-beat');
  await page.waitForSelector('[data-testid="watch-view"]', { timeout: 4000 });
  assert((await count(page, '[data-testid="ko-beat"]')) === 0, 'beat gone');
  assert(await page.evaluate(() => { const r = document.querySelector('[data-testid="playfield"]').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.watch-view'); }), 'own big board is covered by the watching layout');
  assert((await count(page, '.opponent-rail .opp')) === 5 && !(await visible(page, '.opponent-rail-left')), 'rails hidden');
  assert((await count(page, '[data-testid="watch-view"] .spec:not(.own-card)')) === 5, 'five opponent boards');
  const own = page.locator('[data-testid="own-card"]');
  assert((await own.textContent()).includes('6위'), 'own card has my rank');
  await screenshot(page, 'watch-3-watching');
  await watchGeometry(page, '1280x720 6p', 150);
});

await test('live players first, eliminated dimmed with rank, who aims at whom stays visible', async () => {
  await emit(page, { t: 'targets', targets: { p2: 'p4', p3: 'p1', p4: 'p5', p5: 'p4', p6: 'p1' } });
  await emit(page, { t: 'dead', player: 'p3', place: 5, at: Date.now() });
  const order = await page.$$eval('[data-testid="watch-view"] .spec:not(.own-card)', (els) => els.map((e) => [e.getAttribute('data-testid'), e.getAttribute('data-out')]));
  assert(JSON.stringify(order.map((o) => o[1])) === JSON.stringify(['false', 'false', 'false', 'false', 'true']), `live first: ${JSON.stringify(order)}`);
  assert(order.at(-1)[0] === 'spec-서연', `out player last: ${JSON.stringify(order)}`);
  assert((await page.locator('[data-testid="spec-서연"]').textContent()).includes('5위'), 'rank on the out board');
  const aims = await page.$$eval('[data-testid="aim"]', (els) => els.map((e) => e.textContent));
  assert(aims.length === 4 && aims.some((a) => a.includes('나')), `aim labels: ${aims}`);
  assert((await count(page, '[data-targets-me="true"]')) >= 1, 'who aims at me is marked');
  await screenshot(page, 'watch-4-order');
});

await test('round result overlay shows over the watching layout', async () => {
  await emit(page, {
    t: 'roundEnd', round: 3, winner: 'p2', matchOver: false, nextAt: Date.now() + 5000,
    standings: ['p2', 'p4', 'p5', 'p3', 'p6', 'p1'].map((player, i) => ({ player, place: i + 1, sent: 9 - i, survivedMs: 60000 - i * 5000 })),
    wins: { p1: 0, p2: 2, p3: 0, p4: 1, p5: 0, p6: 0 },
  });
  await page.evaluate(() => window.__hud.phase('roundEnd'));
  await page.waitForSelector('[data-testid="round-result"]');
  assert((await count(page, '[data-testid="watch-view"]')) === 1, 'still watching under the result');
  await screenshot(page, 'watch-5-round-result');
});

await test('next round: back to the playing layout at the countdown', async () => {
  await apply(page, { players: 6, phase: 'countdown' });
  await page.waitForSelector('[data-testid="countdown"]');
  assert((await count(page, '[data-testid="watch-view"]')) === 0 && (await count(page, '[data-testid="ko-beat"]')) === 0, 'watch layer gone');
  assert(await visible(page, '[data-testid="playfield"]'), 'own board back');
  assert((await count(page, '.opponent-rail-left .opp')) === 2 && (await count(page, '.opponent-rail-right .opp')) === 3, 'rails back');
  await page.waitForTimeout(3300);
  assert((await count(page, '[data-testid="ko"]')) === 0, 'no KO chip');
  await screenshot(page, 'watch-6-next-round');
});

await test('2 to 6 players at 1280x720, 1366x768 and 1920x1080: watching layout fits and boards are readable', async () => {
  for (const [w, h, min, sizes] of [[1280, 720, 150, [2, 3, 4, 5, 6]], [1366, 768, 160, [6]], [1920, 1080, 230, [2, 6]]]) {
    const p = await openPage(w, h);
    for (const n of sizes) {
      await apply(p, { players: n, elapsedMs: 3000, longNames: n % 2 === 0 });
      await emit(p, { t: 'dead', player: 'p1', place: n, at: Date.now() });
      await p.waitForSelector('[data-testid="watch-view"]', { timeout: 4000 });
      await watchGeometry(p, `${w}x${h} ${n}p`, min);
      if (n === 2 || n === 4) await screenshot(p, `watch-${w}x${h}-${n}p`);
    }
    await p.close();
  }
});
await done();
