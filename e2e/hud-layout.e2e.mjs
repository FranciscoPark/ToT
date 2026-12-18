// Layout of the versus screen: 4 viewports x 2..6 players, nothing overlapping, cut off or scrolling.
// Uses the HUD preview page (real GameScreen + PlayField over fake store states). Screenshots: screenshots/layout-*.png.
import { createPreviewServer } from './vite-preview.mjs';
import { assert, done, launchBrowser, onExit, screenshot, test } from './lib.mjs';

const root = new URL('../', import.meta.url).pathname;
const vite = await createPreviewServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false }, clearScreen: false });
await vite.listen();
onExit(() => vite.close());
const url = `http://127.0.0.1:${vite.httpServer.address().port}/client/hud/preview/index.html`;
const browser = await launchBrowser();
onExit(() => browser.close());

const VIEWPORTS = [[1280, 720], [1366, 768], [1920, 1080], [2560, 1440]];

function inspect() {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
  };
  const vw = innerWidth;
  const vh = innerHeight;
  const things = [];
  const add = (kind, el) => {
    const b = box(el);
    if (b.w > 0 && b.h > 0) things.push({ kind, name: el.getAttribute('data-testid') || el.className.toString().split(' ')[0], ...b });
  };
  document.querySelectorAll('.top-bar').forEach((e) => add('top', e));
  document.querySelectorAll('.opp').forEach((e) => add('card', e));
  document.querySelectorAll('.playfield-side, .board-canvas, .board-meter').forEach((e) => add('play', e));
  const bad = [];
  if (document.documentElement.scrollHeight > vh + 1) bad.push(`vertical scroll ${document.documentElement.scrollHeight}>${vh}`);
  if (document.documentElement.scrollWidth > vw + 1) bad.push(`horizontal scroll ${document.documentElement.scrollWidth}>${vw}`);
  for (const t of things) if (t.l < -1 || t.t < -1 || t.r > vw + 1 || t.b > vh + 1) bad.push(`${t.name} cut off [${[t.l, t.t, t.r, t.b].map(Math.round)}]`);
  for (let i = 0; i < things.length; i++)
    for (let j = i + 1; j < things.length; j++) {
      const a = things[i];
      const b = things[j];
      if (a.kind === 'play' && b.kind === 'play') continue;
      if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) bad.push(`${a.name} overlaps ${b.name}`);
    }
  // Top bar: every item inside the bar (nothing clipped at its top edge), room code a normal size.
  const bar = document.querySelector('.top-bar');
  if (bar) {
    const bb = bar.getBoundingClientRect();
    for (const el of bar.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.top < bb.top - 1 || r.bottom > bb.bottom + 1)) bad.push(`top bar item ${el.className} sticks out [${Math.round(r.top)},${Math.round(r.bottom)}] of bar [${Math.round(bb.top)},${Math.round(bb.bottom)}]`);
    }
    if (bb.height > 80) bad.push(`top bar is ${Math.round(bb.height)}px tall`);
  }
  // Own board: the whole 20-row board is on screen, under the bar.
  const cv = document.querySelector('.board-canvas');
  if (cv && bar) {
    const r = cv.getBoundingClientRect();
    if (r.top < bar.getBoundingClientRect().bottom - 1) bad.push(`own board starts under the top bar (${Math.round(r.top)} < ${Math.round(bar.getBoundingClientRect().bottom)})`);
    if (r.bottom > vh + 1) bad.push(`own board runs off the bottom (${Math.round(r.bottom)} > ${vh})`);
    if (r.height / (r.width / 10) < 20) bad.push(`own board shows fewer than 20 rows (${(r.height / (r.width / 10)).toFixed(1)})`);
  }
  // "Hold"/"Next" labels head the slot below them: at least twice the room above (to the bar) as below (to the slot).
  if (bar) {
    const barBottom = bar.getBoundingClientRect().bottom;
    document.querySelectorAll('.playfield-label').forEach((l) => {
      const r = l.getBoundingClientRect();
      const below = l.nextElementSibling.getBoundingClientRect().top - r.bottom;
      const above = r.top - barBottom;
      if (above < 2 * below) bad.push(`label "${l.textContent}" is nearer the bar than its slot (${Math.round(above)}px above, ${Math.round(below)}px below)`);
    });
  }
  // Opponent boards: one size for all, and the whole nickname visible.
  const sizes = new Set([...document.querySelectorAll('.opp-frame')].map((e) => Math.round(e.getBoundingClientRect().width)));
  if (sizes.size > 1) bad.push(`opponent boards differ in size: ${[...sizes]}`);
  document.querySelectorAll('.opp-name').forEach((n) => {
    if (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1) bad.push(`nickname cut off (${n.textContent})`);
  });
  const cards = [...document.querySelectorAll('.opp-frame')].map((e) => Math.round(e.getBoundingClientRect().width));
  return { bad, cards };
}

await test('no overlap or cut-off for 2-6 players at 1280x720, 1366x768, 1920x1080, 2560x1440', async () => {
  const failures = [];
  for (const [w, h] of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(url);
    await page.waitForSelector('[data-testid="top-bar"]');
    for (const players of [2, 3, 4, 5, 6]) {
      await page.evaluate((o) => window.__hud.apply(o), { players, longNames: players % 2 === 0, elapsedMs: 150_000, pending: 10, targets: Object.fromEntries([['p1', 'p2'], ...Array.from({ length: players - 1 }, (_, i) => [`p${i + 2}`, 'p1'])]) });
      await page.waitForSelector('[data-testid="playfield"] canvas');
      await page.waitForTimeout(150); // the play lane sizes its canvases in a resize callback
      const r = await page.evaluate(inspect);
      if (r.bad.length) failures.push(`${w}x${h} ${players}p: ${r.bad.join('; ')}`);
      if (players === 6) await screenshot(page, `layout-${w}x${h}-6p`);
      if (players === 2) await screenshot(page, `layout-${w}x${h}-2p`);
    }
    await page.close();
  }
  assert(failures.length === 0, `\n${failures.join('\n')}`);
});

// The frame around the card I aim at (outline) and the red hit frame around the card that just hit me are painted outside
// the board box; neither may touch the nickname above it. Painted extent = outline (width + offset) and the hit frame's own
// box plus its glow (box-shadow spread), measured in the page; the nickname needs >= 2px of clear space above that.
function nameClearance() {
  const bad = [];
  const cards = document.querySelectorAll('.opp, .spec');
  let framed = 0;
  let hits = 0;
  for (const card of cards) {
    const name = card.querySelector('.opp-name');
    const frame = card.querySelector('.opp-frame');
    if (!name || !frame) continue;
    const fb = frame.getBoundingClientRect();
    if (fb.width === 0) continue; // the other layout's cards are display:none
    const label = card.querySelector('.spec-head')?.lastElementChild ?? name; // watching: the last line of the caption
    const nb = label.getBoundingClientRect();
    const cs = getComputedStyle(frame);
    let top = fb.top;
    if (cs.outlineStyle !== 'none') {
      const ext = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
      top = Math.min(top, fb.top - ext);
      if (card.dataset.target === 'true') framed++;
    }
    const hit = frame.querySelector('.opp-hit');
    if (hit) {
      hits++;
      const hb = hit.getBoundingClientRect();
      const shadow = getComputedStyle(hit).boxShadow; // an inset glow stays inside the board
      const spread = /inset/.test(shadow) ? 0 : Math.max(0, ...(shadow.match(/-?[\d.]+px/g) ?? []).slice(3, 4).map(parseFloat));
      top = Math.min(top, hb.top - spread);
    }
    const clear = top - nb.bottom;
    if (clear < 2) bad.push(`${name.textContent}: only ${Math.round(clear * 10) / 10}px between the nickname and the frame (${card.dataset.target === 'true' ? 'target' : hit ? 'hit' : 'plain'})`);
  }
  return { bad, framed, hits };
}

await test('nickname clears the target and hit frames: 2-6 players, playing and watching, 1280x720 1440x900 1920x1080', async () => {
  const failures = [];
  for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(url);
    await page.waitForSelector('[data-testid="top-bar"]');
    for (const players of [2, 3, 4, 5, 6]) {
      for (const view of ['playing', 'watching']) {
        const targets = Object.fromEntries([['p1', 'p2'], ...Array.from({ length: players - 1 }, (_, i) => [`p${i + 2}`, 'p1'])]);
        await page.evaluate((o) => window.__hud.apply(o), { players, longNames: players % 2 === 0, elapsedMs: 40_000, pending: 4, targets });
        if (view === 'watching') {
          await page.evaluate(() => window.__hud.emit({ t: 'dead', player: 'p1', place: 2, at: Date.now() - 60_000 }));
          await page.waitForSelector('[data-testid="own-card"]');
        } else {
          await page.waitForSelector('[data-testid="playfield"] canvas');
          await page.evaluate((from) => window.__hud.emit({ t: 'garbage', id: 1, lines: 2, hole: 3, from }), 'p2');
          await page.waitForSelector('[data-testid="opp-hit"]', { state: 'attached' });
        }
        await page.waitForTimeout(150);
        const r = await page.evaluate(nameClearance);
        if (view === 'playing' && !(r.framed > 0 && r.hits > 0)) failures.push(`${w}x${h} ${players}p playing: scenario shows ${r.framed} target and ${r.hits} hit frames (test setup broken)`);
        if (r.bad.length) failures.push(`${w}x${h} ${players}p ${view}: ${r.bad.join('; ')}`);
        if (players === 6) await screenshot(page, `nickname-clear-${w}x${h}-${view}`);
      }
    }
    await page.close();
  }
  assert(failures.length === 0, `\n${failures.join('\n')}`);
});
await done();
