// Waiting room layout: 6 seats with 12-character names (Korean and Latin), three spectators, host controls.
// At 1280x720, 1366x768 and 1920x1080 nothing scrolls, every name is shown whole, nothing overflows its card or the viewport.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());

const NAMES = ['가나다라마바사아자차카타', 'MBot461abcde', '자이로자이로자이로자이로'.slice(0, 12), 'WWWWWWWWWWWW', 'Mira', '도윤'];
const SPECTATORS = ['Watcher One', '구경꾼', 'Watcher3'];

async function open(label, size = { width: 1280, height: 720 }) {
  const ctx = await browser.newContext({ viewport: size });
  const page = await ctx.newPage();
  return page;
}
const host = await open('host');
let link;

await test('six seats and three spectators join', async () => {
  await host.goto(app.url);
  await host.fill('[data-testid="name-input"]', NAMES[0]);
  await host.click('[data-testid="create"]');
  await host.waitForSelector('[data-testid="room"]');
  link = await host.inputValue('[data-testid="invite-url"]');
  const joiners = [...NAMES.slice(1), ...SPECTATORS];
  for (const name of joiners) {
    const p = await open(name);
    await p.goto(link);
    await p.fill('[data-testid="name-input"]', name);
    await p.click('[data-testid="join"]');
    await p.waitForSelector('[data-testid="room"]');
    if (NAMES.includes(name)) await p.click('[data-testid="ready"]');
  }
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 6);
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="spectators"] .lb-chip').length === 3);
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"][data-ready="true"]').length === 5);
  await host.click('[data-testid="ready"]');
  await host.waitForFunction(() => !document.querySelector('[data-testid="start"]').disabled);
  // The widest case: every seat with both handicaps set (the host's selects, everyone else's badges).
  const seats = host.locator('[data-testid="seat"]');
  for (let i = 0; i < 6; i++) {
    await seats.nth(i).locator('[data-testid="handicap-send"]').selectOption(i % 2 ? '0.75' : '0.5');
    await seats.nth(i).locator('[data-testid="handicap-receive"]').selectOption(i % 2 ? '0.5' : '0.75');
  }
});

/** Everything the waiting room must satisfy at the current viewport. */
async function layoutProblems(page) {
  return page.evaluate(() => {
    const out = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const doc = document.scrollingElement;
    if (doc.scrollHeight > vh) out.push(`page scrolls vertically: ${doc.scrollHeight} > ${vh}`);
    if (doc.scrollWidth > vw) out.push(`page scrolls horizontally: ${doc.scrollWidth} > ${vw}`);
    const inView = (el, what) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) out.push(`${what} has no size`);
      else if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push(`${what} outside the viewport: ${JSON.stringify([r.left, r.top, r.right, r.bottom].map(Math.round))}`);
    };
    const seats = [...document.querySelectorAll('[data-testid="seat"]')];
    for (const seat of seats) {
      const name = seat.dataset.name;
      inView(seat, `seat ${name}`);
      const text = seat.querySelector('.seat-text');
      if (text.scrollWidth > text.clientWidth + 1) out.push(`name "${name}" is cut off (${text.scrollWidth} > ${text.clientWidth})`);
      const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || 24;
      if (text.getBoundingClientRect().height > lineHeight * 1.6) out.push(`name "${name}" wraps`);
      const sr = seat.getBoundingClientRect();
      for (const child of seat.querySelectorAll('.seat-text, .badge, .toggle, .lb-select, small')) {
        const r = child.getBoundingClientRect();
        if (r.right > sr.right + 0.5 || r.left < sr.left - 0.5) out.push(`"${child.textContent.trim()}" overflows the card of ${name}`);
        if (r.bottom > sr.bottom + 0.5 || r.top < sr.top - 0.5) out.push(`"${child.textContent.trim()}" sticks out of the card of ${name} vertically`);
      }
    }
    for (const id of ['ready', 'start', 'leave', 'copy-invite', 'howto-open']) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (el) inView(el, id);
    }
    for (const id of ['settings-panel', 'spectators', 'players']) inView(document.querySelector(`[data-testid="${id}"]`), id);
    for (const chip of document.querySelectorAll('[data-testid="spectators"] .lb-chip')) inView(chip, `spectator ${chip.textContent}`);
    const textOf = [...document.querySelectorAll('[data-testid="spectators"] .lb-chip')].map((c) => c.scrollWidth > c.clientWidth + 1);
    if (textOf.some(Boolean)) out.push('a spectator chip is cut off');
    return out;
  });
}

for (const size of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  await test(`${size.width}x${size.height}: 6 seats, 3 spectators, host controls fit`, async () => {
    await host.setViewportSize(size);
    await host.waitForTimeout(150);
    const problems = await layoutProblems(host);
    await screenshot(host, `lobby-room6-${size.width}x${size.height}`);
    assert(problems.length === 0, problems.join('\n'));
  });
}

await test('as a guest (no handicap toggles) the room fits too, in English', async () => {
  const guest = await open('guest');
  await guest.addInitScript(() => localStorage.setItem('tot.lang', 'en'));
  await guest.goto(link);
  await guest.fill('[data-testid="name-input"]', 'Late Guest');
  await guest.click('[data-testid="join"]');
  await guest.waitForSelector('[data-testid="room"]');
  await guest.waitForFunction(() => document.querySelectorAll('[data-testid="spectators"] .lb-chip').length === 4);
  const problems = await layoutProblems(guest);
  await screenshot(guest, 'lobby-room6-guest-en');
  assert(problems.length === 0, problems.join('\n'));
});

await test('two seats and no spectators fit', async () => {
  const h2 = await open('h2');
  await h2.goto(app.url);
  await h2.fill('[data-testid="name-input"]', 'Solo');
  await h2.click('[data-testid="create"]');
  await h2.waitForSelector('[data-testid="room"]');
  const code = await h2.locator('[data-testid="room-code"]').innerText();
  const g = await open('g2');
  await g.goto(`${app.url}/r/${code}`);
  await g.fill('[data-testid="name-input"]', 'Duo');
  await g.click('[data-testid="join"]');
  await g.waitForSelector('[data-testid="room"]');
  await h2.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  const problems = await layoutProblems(h2);
  assert(problems.length === 0, problems.join('\n'));
});
await done();
