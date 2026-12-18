// HUD in a real browser: the versus screen over fake client states (2, 3, 6 players, spectator, eliminated,
// reconnecting, overlays) at 1280x720 and larger. Screenshots go to ./screenshots/hud-*.png.
import { createPreviewServer } from './vite-preview.mjs';
import { assert, done, launchBrowser, onExit, screenshot, test } from './lib.mjs';

const root = new URL('../', import.meta.url).pathname;
const vite = await createPreviewServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false }, clearScreen: false });
await vite.listen();
onExit(() => vite.close());
const url = `http://127.0.0.1:${vite.httpServer.address().port}/client/hud/preview/index.html`;
const browser = await launchBrowser();
onExit(() => browser.close());

const problems = [];
async function openPage(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(url);
  await page.waitForSelector('[data-testid="top-bar"]');
  return page;
}
const apply = (page, o) => page.evaluate((o) => window.__hud.apply(o), o);
const count = (page, sel) => page.locator(sel).count();

/** Nothing overflows the viewport and every card/board fits on screen. */
async function assertFits(page, label) {
  const bad = await page.evaluate(() => {
    const vw = innerWidth;
    const vh = innerHeight;
    const out = [];
    if (document.documentElement.scrollHeight > vh + 1) out.push(`page scrolls vertically (${document.documentElement.scrollHeight} > ${vh})`);
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls horizontally (${document.documentElement.scrollWidth} > ${vw})`);
    for (const el of document.querySelectorAll('.opp, .spec, .top-bar > *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) out.push(`${el.className} outside viewport: ${JSON.stringify([r.left, r.top, r.right, r.bottom].map(Math.round))}`);
    }
    return out;
  });
  assert(bad.length === 0, `${label}: ${bad.join('; ')}`);
}

const page = await openPage(1280, 720);

await test('2 players: one opponent card, outlined as my target', async () => {
  await apply(page, { players: 2 });
  assert((await count(page, '.opp')) === 1, 'cards');
  assert((await page.locator('[data-testid="opp-민준"]').getAttribute('data-target')) === 'true', 'target outline');
  assert((await page.locator('[data-testid="room-code"]').textContent()) === 'K7M2', 'room code');
  await assertFits(page, '2p');
  await screenshot(page, 'hud-2p');
});

await test('3 players: two cards left, mode switch visible', async () => {
  await apply(page, { players: 3, elapsedMs: 65_000 });
  assert((await count(page, '.opponent-rail-left .opp')) === 2, 'left cards');
  assert((await count(page, '.opponent-rail-right .opp')) === 0, 'right cards');
  assert((await count(page, '[data-testid="mode-switch"] button')) === 3, 'modes');
  assert((await page.locator('[data-testid="clock"]').textContent()).startsWith('1:0'), 'clock');
  await assertFits(page, '3p');
  await screenshot(page, 'hud-3p');
});

await test('6 players: 2 left, 3 right, arrows on those aiming at me, garbage meter turns red above 8', async () => {
  await apply(page, { players: 6, elapsedMs: 130_000, pending: 4, targets: { p1: 'p4', p2: 'p1', p3: 'p2', p4: 'p1', p5: 'p1', p6: 'p3' } });
  assert((await count(page, '.opponent-rail-left .opp')) === 2, 'left');
  assert((await count(page, '.opponent-rail-right .opp')) === 3, 'right');
  assert((await count(page, '[data-testid="arrow"]')) === 3, 'arrows');
  assert((await page.locator('[data-testid="opp-하준"]').getAttribute('data-target')) === 'true', 'target p4');
  assert((await page.locator('[data-testid="stage"]').textContent()).includes('1'), 'sudden death stage 1');
  assert((await page.locator('[data-testid="garbage-meter"]').getAttribute('data-danger')) === 'false', 'calm at 4');
  await page.evaluate(() => window.__hud.local({ pending: 9 }));
  assert((await page.locator('[data-testid="garbage-meter"]').getAttribute('data-danger')) === 'true', 'red at 9');
  const colour = await page.locator('.garbage-meter').evaluate((e) => getComputedStyle(e, '::after').backgroundColor);
  assert(colour !== 'rgba(0, 0, 0, 0)', 'meter fill has a colour');
  await assertFits(page, '6p');
  await screenshot(page, 'hud-6p-danger');
});

await test('controls hint: shown in the countdown of round 1 (with target keys the room allows), gone in round 2', async () => {
  await apply(page, { players: 3, phase: 'countdown', round: 1 });
  await page.waitForSelector('[data-testid="countdown"]');
  const hint = page.locator('[data-testid="versus-hint"]');
  const text = await hint.innerText();
  assert(text.includes('Space 하드 드롭') && text.includes('1–5 상대 고르기') && text.includes('0 무작위') && text.includes('9 반격'), `hint: ${text}`);
  const box = await hint.boundingBox();
  const board = await page.locator('[data-testid="board-canvas"]').boundingBox();
  assert(box.y >= board.y + board.height - 1, `hint below the board: hint top ${box.y}, board bottom ${board.y + board.height}`);
  assert(box.y + box.height <= 720 + 1, 'hint inside the window');
  await assertFits(page, 'round 1 countdown');
  await screenshot(page, 'hud-countdown-hint');
  await apply(page, { players: 3, phase: 'countdown', round: 1, allowed: ['manual'] });
  const manual = await hint.innerText();
  assert(manual.includes('1–5') && !manual.includes('무작위') && !manual.includes('반격'), `manual only: ${manual}`);
  await apply(page, { players: 3, phase: 'playing', round: 1, elapsedMs: 1000 });
  assert((await count(page, '[data-testid="versus-hint"]')) === 1, 'still up in the first seconds');
  await apply(page, { players: 3, phase: 'playing', round: 1, elapsedMs: 20_000 });
  assert((await count(page, '[data-testid="versus-hint"]')) === 0, 'gone later in round 1');
  await apply(page, { players: 3, phase: 'countdown', round: 2 });
  await page.waitForSelector('[data-testid="countdown"]');
  assert((await count(page, '[data-testid="versus-hint"]')) === 0, 'no hint in round 2');
  // A rematch: the room-wide round id is 7, but it is round 1 of this match. Round 2 of it gets none.
  await apply(page, { players: 3, phase: 'countdown', round: 7, matchRound: 1 });
  await page.waitForSelector('[data-testid="versus-hint"]');
  await apply(page, { players: 3, phase: 'countdown', round: 8, matchRound: 2 });
  assert((await count(page, '[data-testid="versus-hint"]')) === 0, 'no hint in round 2 of a rematch');
  // Spectating: the wall of boards, no hint.
  await apply(page, { players: 3, phase: 'countdown', round: 1, spectator: true });
  assert((await count(page, '[data-testid="versus-hint"]')) === 0, 'no hint for a spectator');
});

await test('clicking an opponent and the mode buttons send target messages', async () => {
  await apply(page, { players: 4 });
  await page.evaluate(() => (window.__hud.send.length = 0));
  await page.locator('[data-testid="opp-서연"]').click();
  await page.locator('.mode-btn[data-mode="retaliate"]').click();
  const sent = (await page.evaluate(() => window.__hud.send)).filter((m) => m.t === 'target'); // the play lane also sends boards
  assert(JSON.stringify(sent) === JSON.stringify([{ t: 'target', mode: 'manual', player: 'p3' }, { t: 'target', mode: 'retaliate' }]), JSON.stringify(sent));
});

await test('I am eliminated: KO banner with my place; opponent out is dimmed with rank', async () => {
  await apply(page, { players: 5, out: { p1: 5, p4: 4 } });
  assert((await count(page, '[data-testid="ko"]')) === 1, 'ko banner');
  assert((await page.locator('[data-testid="ko"]').textContent()).includes('5위'), 'place');
  assert((await page.locator('[data-testid="opp-하준"]').getAttribute('data-out')) === 'true', 'dimmed');
  assert((await count(page, '[data-testid="mode-switch"]')) === 0, 'no mode switch once out');
  await screenshot(page, 'hud-eliminated');
});

await test('reconnecting shows seconds left in the badge, lost shows lost', async () => {
  await apply(page, { players: 3, conn: { status: 'reconnecting', rttMs: 40, deadline: Date.now() + 6500 } });
  const text = await page.locator('[data-testid="conn-badge"]').textContent();
  assert(/[67]/.test(text), `badge: ${text}`);
  await screenshot(page, 'hud-reconnecting');
  await apply(page, { players: 3, conn: { status: 'lost', rttMs: 0, deadline: null } });
  assert((await page.locator('[data-testid="conn-badge"]').getAttribute('data-kind')) === 'lost', 'lost');
  await screenshot(page, 'hud-lost');
});

await test('countdown, round result and match result overlays', async () => {
  await apply(page, { players: 3, phase: 'countdown' });
  await page.waitForSelector('[data-testid="countdown"]');
  await screenshot(page, 'hud-countdown');
  await apply(page, { players: 4, phase: 'roundEnd' });
  await page.waitForSelector('[data-testid="round-result"]');
  assert((await count(page, '[data-testid="ranking"] tbody tr')) === 4, 'ranking rows');
  await screenshot(page, 'hud-round-result');
  await page.evaluate(() => window.__hud.emit({ t: 'matchEnd', winner: 'p2', wins: { p1: 1, p2: 3, p3: 0, p4: 0 } }));
  await page.waitForSelector('[data-testid="match-result"]');
  await screenshot(page, 'hud-match-result');
});

await test('spectator: all boards, no own board, no rails', async () => {
  await apply(page, { players: 6, spectator: true, out: { p6: 6 } });
  assert((await count(page, '[data-testid="spectator-view"] figure')) === 6, 'six boards');
  assert((await count(page, '[data-testid="playfield"]')) === 0, 'no own board');
  assert((await count(page, '.opp')) === 0, 'no rail cards');
  await assertFits(page, 'spectator');
  await screenshot(page, 'hud-spectator');
});

await test('English strings load', async () => {
  await page.evaluate(() => window.__hud.lang('en'));
  await apply(page, { players: 3, elapsedMs: 160_000 });
  const t = await page.locator('[data-testid="top-bar"]').textContent();
  assert(t.includes('Round 3') && t.includes('Sudden death'), t);
  await page.evaluate(() => window.__hud.lang('ko'));
});

await test('layout holds at 1920x1080 and 1366x768 with 6 players', async () => {
  for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720]]) {
    const p = await openPage(w, h);
    await apply(p, { players: 6, elapsedMs: 30_000 });
    await assertFits(p, `${w}x${h}`);
    if (w === 1920) await screenshot(p, 'hud-6p-1920');
    await p.close();
  }
});

await test('themes: each theme still shows the cards', async () => {
  for (const th of ['night', 'paper', 'neon']) {
    await page.evaluate((t) => window.__hud.theme(t), th);
    await apply(page, { players: 6 });
    assert((await count(page, '.opp')) === 5, th);
  }
});

await test('URL states for page-only tools (Hallmark --url): ?s=<scenario>, &dead=<place>, ?view=howto', async () => {
  const q = (o) => encodeURIComponent(JSON.stringify(o));
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`${url}?s=${q({ players: 4, phase: 'roundEnd' })}`);
  await page.waitForSelector('[data-testid="round-result"]');
  await page.goto(`${url}?s=${q({ players: 5, elapsedMs: 40000 })}&dead=4`);
  await page.waitForSelector('[data-testid="watch-view"]', { timeout: 4000 });
  await page.goto(`${url}?view=howto`);
  await page.waitForSelector('[role="dialog"]');
  await page.close();
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
