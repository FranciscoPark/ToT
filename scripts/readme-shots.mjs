/*
 * Takes the README pictures: npm run shots  ->  docs/screenshots/readme/*.png (and the four home screens docs/DESIGN.md lists:
 * docs/screenshots/home-{night,paper,neon,en-night}.png)
 *
 * It starts the real server (from dist/, so build first; `npm run shots` does) on a free port, plays real rooms in headless
 * Chrome with in-process bots (sim/botClient.ts) in the other seats, and screenshots the real screens. Nicknames, room size
 * and bot seeds are fixed; the play itself runs in real time, so boards differ a little between runs. It exits on its own.
 *
 *   npm run shots            all pictures
 *   npm run shots -- game    only the pictures whose scene name contains "game" (home, game, phone)
 */
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { BotClient } from '../sim/botClient.ts';
import { parseSkill } from '../sim/bot.ts';
import { wsClientTransport } from '../sim/wsClient.ts';
import { realClock } from '../shared/index.ts';
import { done, onExit } from '../e2e/lib.mjs';
import { createRoom, ds, dsNum, setup, sleep, waitDs, waitPlaying } from '../e2e/versus-helpers.mjs';

const OUT = fileURLToPath(new URL('../docs/screenshots/readme/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const want = (scene) => only.length === 0 || only.some((o) => scene.includes(o));

const NAMES = {
  ko: { me: '민아', bots: ['지수', '하늘', '도원', '서윤', '태호'] },
  en: { me: 'Mina', bots: ['Owen', 'Priya', 'Leo', 'Nora', 'Sam'] },
};
// Different skills so the boards differ: a strong one, a few middling, one weak (it tops out first).
const SKILLS = ['2.5:0.12', '2.5:0.15', '2:0.12', '2:0.15', '2:0.18'];
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

const base = await setup();
const { app, browser, problems } = base;
let seedN = 0;

/** A context that already has the language and theme chosen (same localStorage keys the app uses). */
async function newPage(name, { lang = 'ko', theme = 'night', viewport = DESKTOP, phone = false } = {}) {
  const p = await base.newPlayer(name, { viewport });
  if (phone) {
    // newPlayer made a plain desktop context; a phone needs isMobile + hasTouch, so swap it.
    await p.context.close();
    p.context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    p.page = await p.context.newPage();
    p.page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
  }
  await p.context.addInitScript(([l, t]) => {
    try {
      localStorage.setItem('tot.lang', l);
      localStorage.setItem('tot.theme', t);
      localStorage.setItem('tot.sound', JSON.stringify({ muted: true }));
    } catch {}
  }, [lang, theme]);
  return p;
}

const stopBots = (bots) => bots.forEach((b) => b.leave());
function seatBots(code, names) {
  const bots = names.map((name, i) => {
    const b = new BotClient({ name, skill: parseSkill(SKILLS[i]), seed: 4200 + i + 10 * seedN, clock: realClock, connect: wsClientTransport, url: `ws://localhost:${app.port}/ws`, rematch: false });
    b.join(code);
    return b;
  });
  seedN++;
  onExit(() => bots.forEach((b) => b.leave()));
  return bots;
}

/** Wait for the room page to show n seats, then settle for a moment so entrance animations finish. */
async function seated(p, n) {
  await p.page.waitForFunction((k) => document.querySelectorAll('[data-testid="seat"]').length === k, n, { timeout: 15000 });
  await sleep(600);
}

async function room(p, lang, { startTheme } = {}) {
  const names = NAMES[lang];
  const code = await createRoom(p, app);
  const bots = seatBots(code, names.bots);
  await seated(p, 6);
  await p.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"][data-ready="true"], [data-testid="seat"] [data-ready="true"]').length >= 0);
  return { code, bots };
}

/** Create a room, seat the bots, shoot the waiting room, start, and play to a good moment. Retries a few times: bots are real-time. */
async function playToMoment(lang, sfx) {
  for (let attempt = 1; ; attempt++) {
    const me = await newPage(NAMES[lang].me, { lang });
    const { bots } = await room(me, lang);
    await sleep(800);
    await shot(me.page, `room${sfx}`);
    await me.page.click('[data-testid="wins-1"]');
    await me.page.click('[data-testid="ready"]');
    await me.page.waitForFunction(() => !document.querySelector('[data-testid="start"]')?.disabled, null, { timeout: 10000 });
    await me.page.click('[data-testid="start"]');
    await waitPlaying(me);
    await stack(me, 6);
    await me.page.keyboard.press('Digit3'); // aim at the third opponent: that card gets the target mark
    await stack(me, 3);
    const ok = await goodMoment(me);
    if (ok || attempt >= 4) {
      if (!ok) console.log('  note: no moment with queued garbage and everybody alive; taking the picture anyway');
      return me;
    }
    console.log(`  attempt ${attempt}: someone was out before garbage queued up; again`);
    stopBots(bots);
    await me.context.close();
  }
}

const shot = async (page, name, opts = {}) => {
  await page.mouse.move(2, 2).catch(() => {}); // no hover or focus ring left over from the last click
  await sleep(150);
  const file = `${OUT}${name}.png`;
  await page.screenshot({ path: file, ...opts });
  return file;
};

/** Hard-drop pieces at spread-out columns until the page has locked `n` more pieces (a messy, filled board). */
const SPREAD = [-3, 3, -1, 2, -4, 1, 4, -2, 0];
async function stack(p, n) {
  for (let i = 0; i < n; i++) {
    if ((await ds(p, 'dead')) === 'true') return;
    const before = await dsNum(p, 'pieces');
    const dx = SPREAD[before % SPREAD.length];
    for (let k = 0; k < Math.abs(dx); k++) {
      await p.page.keyboard.press(dx < 0 ? 'ArrowLeft' : 'ArrowRight');
      await sleep(15);
    }
    if (before % 3 === 1) await p.page.keyboard.press('ArrowUp');
    await p.page.keyboard.press('Space');
    await waitDs(p, 'pieces', (v, a) => Number(v) > a, 4000, before).catch(() => {});
    await sleep(60);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
const results = [];
async function scene(name, fn) {
  if (!want(name)) return;
  const t0 = Date.now();
  console.log(`scene ${name} ...`);
  await fn();
  console.log(`  done ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
}

await scene('home', async () => {
  const p = await newPage('home', { lang: 'ko' });
  await p.page.goto(app.url);
  await p.page.waitForSelector('[data-testid="create"]');
  await sleep(500);
  await shot(p.page, 'home');
  await p.context.close();
});

/** Poll until the round looks like a good picture: I have a stack and queued garbage, and nobody is out yet. */
async function goodMoment(me, timeout = 90000) {
  const t0 = Date.now();
  let last = false;
  while (Date.now() - t0 < timeout) {
    const [pending, elapsed, out] = await Promise.all([dsNum(me, 'pending'), dsNum(me, 'elapsed'), me.page.locator('[data-testid="opp-out"]').count()]);
    if (out > 0 || (await ds(me, 'dead')) === 'true') return last; // someone is out already: too late for "everybody alive"
    last = pending >= 2 && elapsed >= 10000;
    if (last) return true;
    await sleep(300);
  }
  return false;
}

/** Strip of the same screen in the three themes: shoot each, lay them side by side in a scratch page, shoot that. */
async function themeStrip(me, name) {
  const imgs = [];
  for (const t of ['night', 'paper', 'neon']) {
    await me.page.evaluate((id) => (document.documentElement.dataset.theme = id), t);
    await sleep(350);
    imgs.push((await me.page.screenshot({ clip: { x: 330, y: 60, width: 910, height: 640 } })).toString('base64'));
  }
  const ctx = await browser.newContext({ viewport: { width: 1840, height: 470 } });
  const pg = await ctx.newPage();
  const labels = ['night', 'paper', 'neon'];
  await pg.setContent(`<body style="margin:0;background:#0b0e14;display:flex;gap:12px;padding:6px;box-sizing:border-box;font:600 13px system-ui;color:#9aa4b8">${imgs
    .map((b, i) => `<figure style="margin:0;flex:1"><img style="width:100%;display:block;border-radius:6px" src="data:image/png;base64,${b}"><figcaption style="text-align:center;padding-top:4px">${labels[i]}</figcaption></figure>`)
    .join('')}</body>`);
  await pg.waitForFunction(() => [...document.images].every((i) => i.complete));
  await pg.screenshot({ path: `${OUT}${name}.png` });
  await ctx.close();
  await me.page.evaluate(() => (document.documentElement.dataset.theme = 'night'));
}

// docs/DESIGN.md lists the home screen in each theme and in English: docs/screenshots/home-<theme>.png, home-en-night.png.
await scene('home-themes', async () => {
  const DOCS = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
  for (const [theme, lang, file] of [['night', 'ko', 'home-night'], ['paper', 'ko', 'home-paper'], ['neon', 'ko', 'home-neon'], ['night', 'en', 'home-en-night']]) {
    const p = await newPage('home', { lang, theme });
    await p.page.goto(app.url);
    await p.page.waitForSelector('[data-testid="create"]');
    await p.page.mouse.move(2, 2);
    await sleep(500);
    await p.page.screenshot({ path: `${DOCS}${file}.png` });
    await p.context.close();
  }
});

for (const lang of ['ko', 'en']) {
  const sfx = lang === 'en' ? '-en' : '';
  await scene(`game${sfx}`, async () => {
    const me = await playToMoment(lang, sfx);
    await sleep(300);
    await shot(me.page, `game${sfx}`);
    if (lang !== 'ko') return;
    await themeStrip(me, 'themes');
    // Top out on purpose: the watching layout, then play on until the match ends for the result.
    await me.page.keyboard.press('Space');
    for (let i = 0; i < 80 && (await ds(me, 'dead')) !== 'true'; i++) {
      await me.page.keyboard.press('Space');
      await sleep(40);
    }
    await me.page.waitForSelector('[data-testid="ko-beat"]', { timeout: 10000 }).catch(() => {});
    await me.page.waitForSelector('[data-testid="ko-beat"]', { state: 'hidden', timeout: 10000 }).catch(() => {});
    await sleep(1200);
    await shot(me.page, 'watching');
    await me.page.waitForSelector('[data-testid="round-result"], [data-testid="match-result"], [data-testid="results"]', { state: 'visible', timeout: 240000 });
    await sleep(1200);
    await shot(me.page, 'result');
  });
}

await scene('phone', async () => {
  const me = await newPage(NAMES.ko.me, { lang: 'ko', viewport: PHONE, phone: true });
  await room(me, 'ko');
  await me.page.click('[data-testid="wins-1"]');
  await me.page.click('[data-testid="ready"]');
  await me.page.waitForFunction(() => !document.querySelector('[data-testid="start"]')?.disabled, null, { timeout: 10000 });
  await me.page.click('[data-testid="start"]');
  await waitPlaying(me);
  await stack(me, 9);
  await goodMoment(me);
  await sleep(300);
  await shot(me.page, 'phone');
});

console.log('problems:', problems.length ? problems.join('\n') : 'none');
await done();
