/*
 * Helpers shared by e2e/mobile-*.e2e.mjs (not an e2e file itself, so the runner skips it). A "phone" is a Playwright
 * context with isMobile + hasTouch; every input goes through real touch events (page.touchscreen.tap, or CDP
 * Input.dispatchTouchEvent for holds, slides, multi-touch and cancels). The other seats are in-process bots
 * (sim/botClient.ts) on the same real server, so a round has real opponents without six browsers.
 */
import { BotClient } from '../sim/botClient.ts';
import { parseSkill } from '../sim/bot.ts';
import { wsClientTransport } from '../sim/wsClient.ts';
import { realClock } from '../shared/index.ts';
import { assert, onExit } from './lib.mjs';
import { ds, dsNum, setup, sleep, waitDs } from './versus-helpers.mjs';

export { assert, ds, dsNum, setup, sleep, waitDs };
export { waitPlaying, waitResult, RESULT, blockSocket, cutSocket } from './versus-helpers.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const PF = '[data-testid="playfield"]';

/**
 * A phone player. `extraInit` is a function run in the page before any script (stubs for wakeLock, AudioContext).
 * The WebSocket wrapper is the same as versus-helpers' (cutSocket/blockSocket work on it).
 */
export async function newPhone(base, name, { viewport = PHONE.viewport, extraInit } = {}) {
  const context = await base.browser.newContext({ ...PHONE, viewport });
  await context.addInitScript(() => {
    const Real = window.WebSocket;
    window.__sockets = [];
    window.__block = false;
    window.WebSocket = class extends Real {
      constructor(...a) {
        super(...a);
        window.__sockets.push(this);
        if (window.__block) queueMicrotask(() => this.close());
      }
    };
  });
  if (extraInit) await context.addInitScript(extraInit);
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_|favicon/.test(m.text()) && base.problems.push(`${name} console: ${m.text()}`));
  page.on('pageerror', (e) => base.problems.push(`${name} pageerror: ${e.message}`));
  const p = { name, page, context, cdp: null, pts: new Map() };
  base.players.push(p);
  return p;
}

// ---- touch input -------------------------------------------------------------------------------------------------

export async function centerOf(p, sel) {
  const box = await p.page.locator(sel).first().boundingBox();
  assert(box, `${sel} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** Quick real touch tap on the centre of an element (down and up in one go). */
export async function tap(p, sel) {
  await p.page.locator(sel).first().scrollIntoViewIfNeeded(); // lobby screens scroll; the game screen never does
  const c = await centerOf(p, sel);
  await p.page.touchscreen.tap(c.x, c.y);
}
export const tc = (key) => `[data-testid="tc-${key}"]`;
export const tapKey = (p, key) => tap(p, tc(key));

async function cdp(p) {
  return (p.cdp ??= await p.context.newCDPSession(p.page));
}
// CDP Input.dispatchTouchEvent: touchPoints are the points the event is about (the new finger for touchStart, the moved
// ones for touchMove, the ones lifted for touchEnd), not the full list of fingers on the screen.
async function sendTouch(p, type, id) {
  const pt = p.pts.get(id);
  await (await cdp(p)).send('Input.dispatchTouchEvent', { type, touchPoints: [{ id, x: pt.x, y: pt.y }] });
}
/** Finger `id` goes down at x,y (other fingers stay as they are). */
export async function touchDown(p, x, y, id = 1) {
  p.pts.set(id, { x, y });
  await sendTouch(p, 'touchStart', id);
}
export async function touchMove(p, x, y, id = 1) {
  p.pts.set(id, { x, y });
  await sendTouch(p, 'touchMove', id);
}
export async function touchUp(p, id = 1) {
  if (!p.pts.has(id)) return;
  await sendTouch(p, 'touchEnd', id);
  p.pts.delete(id);
}
export async function touchCancel(p) {
  await (await cdp(p)).send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  p.pts = new Map();
}
/** Put a finger down on a control's centre. */
export async function pressKey(p, key, id = 1) {
  const c = await centerOf(p, tc(key));
  await touchDown(p, c.x, c.y, id);
  return c;
}

// ---- reading the game --------------------------------------------------------------------------------------------

/** Wait until the page's piece counter is above n (a lock happened). */
export const waitPieces = (p, n, timeout = 5000) => waitDs(p, 'pieces', (v, a) => Number(v) > a, timeout, n);

/** The active piece cannot move because the page hands out new ones: wait for a fresh piece so x/y are stable. */
export async function settle(p) {
  await sleep(120);
}

/**
 * Keep the board low while a test waits: lay `n` pieces in different columns with touch taps (move then hard drop).
 * Returns when the pieces counter has gone up n times. Stops early when this player is dead.
 */
const SPREAD = [-3, 3, -2, 2, -1, 1, 0, -4, 4];
/** Move the active piece to a column that depends on how many pieces were placed, so stacks stay low. */
export async function spread(p) {
  const dx = SPREAD[(await dsNum(p, 'pieces')) % SPREAD.length];
  for (let k = 0; k < Math.abs(dx); k++) {
    await tapKey(p, dx < 0 ? 'left' : 'right');
    await sleep(20);
  }
}
export async function placePieces(p, n) {
  for (let i = 0; i < n; i++) {
    if ((await ds(p, 'dead')) === 'true') return;
    const before = await dsNum(p, 'pieces');
    await spread(p);
    await tapKey(p, 'hardDrop');
    await waitDs(p, 'pieces', (v, a) => Number(v) > a, 4000, before).catch(() => {});
  }
}

// ---- lobby by touch ----------------------------------------------------------------------------------------------

/** Home -> create a room by tapping. Returns the room code. */
export async function phoneCreate(p, app) {
  await p.page.goto(app.url);
  await p.page.fill('[data-testid="name-input"]', p.name);
  await tap(p, '[data-testid="create"]');
  await p.page.waitForSelector('[data-testid="room"]');
  const code = (await p.page.locator('[data-testid="room-code"]').first().innerText()).trim();
  assert(/^[A-Z0-9]{4}$/.test(code), `room code ${code}`);
  return code;
}
export async function phoneJoin(p, app, code) {
  await p.page.goto(`${app.url}/r/${code}`);
  await p.page.fill('[data-testid="name-input"]', p.name);
  await tap(p, '[data-testid="join"]');
  await p.page.waitForSelector('[data-testid="room"]');
}

/** Tap ready, wait until everybody else is ready and the room is startable, tap start. */
export async function phoneReadyStart(p, { wins = 1 } = {}) {
  await tap(p, `[data-testid="wins-${wins}"]`);
  await tap(p, '[data-testid="ready"]');
  await p.page.waitForFunction(() => !document.querySelector('[data-testid="start"]')?.disabled, null, { timeout: 8000 });
  await tap(p, '[data-testid="start"]');
}

/** Wait for the round to run on a phone (countdown over, clock running). */
export async function phoneWaitPlaying(p, timeout = 20000) {
  await p.page.waitForSelector(`${PF}[data-mode="versus"]`, { timeout });
  await p.page.waitForFunction((sel) => Number(document.querySelector(sel)?.dataset.elapsed) > 300, PF, { timeout });
}

// ---- bots (the other seats) --------------------------------------------------------------------------------------

/** Seat `n` in-process bots in `code`. They ready up and play by themselves. A weak skill keeps rounds short. */
export async function seatBots(app, code, n, skill = '0.7:0.5') {
  const bots = [];
  for (let i = 0; i < n; i++) {
    const b = new BotClient({ name: `Bot${i + 1}`, skill: parseSkill(skill), seed: 100 + i, clock: realClock, connect: wsClientTransport, url: `ws://localhost:${app.port}/ws`, rematch: false });
    b.join(code);
    bots.push(b);
    await new Promise((r) => b.conn.on('welcome', r));
  }
  onExit(() => bots.forEach((b) => b.leave()));
  return bots;
}

// ---- layout ------------------------------------------------------------------------------------------------------

/**
 * Measure the game screen in the page and return a list of problems (empty = fine) plus the numbers.
 * Rules: no page scroll; the board canvas is the biggest drawn element; hold, next and meter inside the viewport;
 * every touch button >= 44 x 44; opponent cards >= 44 high (and not thinner than 40), not overlapping each other, the
 * buttons or the top bar controls; pads inside the viewport; buttons do not overlap each other.
 */
export async function layoutReport(page, { opponents = 5, touch = true } = {}) {
  const r = await page.evaluate(({ opponents, touch }) => {
    const rect = (el) => {
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
    };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out = { vw, vh, problems: [] };
    const bad = (s) => out.problems.push(s);
    const de = document.documentElement;
    if (de.scrollHeight > vh) bad(`page scrolls vertically: scrollHeight ${de.scrollHeight} > ${vh}`);
    if (de.scrollWidth > vw) bad(`page scrolls horizontally: scrollWidth ${de.scrollWidth} > ${vw}`);
    if (document.body.scrollHeight > vh) bad(`body scrollHeight ${document.body.scrollHeight} > ${vh}`);
    const inView = (name, b, slack = 1) => {
      if (b.x < -slack || b.y < -slack || b.r > vw + slack || b.b > vh + slack) bad(`${name} outside the viewport: ${JSON.stringify(b)} in ${vw}x${vh}`);
    };
    const board = document.querySelector('[data-testid="board-canvas"]');
    if (!board) {
      bad('no board canvas');
      return out;
    }
    const bb = rect(board);
    out.board = bb;
    inView('board', bb);
    const area = (b) => b.w * b.h;
    const hold = document.querySelector('.playfield-hold .slot-canvas');
    const next = document.querySelector('.playfield-next .slot-canvas');
    const meter = document.querySelector('[data-testid="garbage-meter"]');
    for (const [name, el] of [['hold', hold], ['next', next], ['garbage meter', meter]]) {
      if (!el) bad(`${name} missing`);
      else {
        const b = rect(el);
        if (b.w < 4 || b.h < 4) bad(`${name} has no size`);
        inView(name, b);
        out[name] = b;
      }
    }
    // The board is the biggest thing: bigger than every other canvas, card, button and pad.
    const others = [...document.querySelectorAll('.opp, .tc-btn, .tc-pad, canvas.slot-canvas, .top-bar, .opp-strip, [data-testid="garbage-meter"]')];
    for (const el of others) {
      const b = rect(el);
      if (area(b) >= area(bb)) bad(`${el.className || el.tagName} (${Math.round(b.w)}x${Math.round(b.h)}) is not smaller than the board (${Math.round(bb.w)}x${Math.round(bb.h)})`);
    }
    const cards = [...document.querySelectorAll('.opp')].map((el) => ({ name: el.dataset.testid, ...rect(el) }));
    out.cards = cards;
    if (cards.length !== opponents) bad(`${cards.length} opponent cards, wanted ${opponents}`);
    for (const c of cards) {
      inView(c.name, c);
      if (c.h < 44) bad(`${c.name} is ${Math.round(c.h)} px high (< 44)`);
      if (c.w < 40) bad(`${c.name} is ${Math.round(c.w)} px wide (< 40)`);
    }
    const hit = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) if (hit(cards[i], cards[j])) bad(`${cards[i].name} overlaps ${cards[j].name}`);
    const btns = [...document.querySelectorAll('.tc-btn')].map((el) => ({ name: el.dataset.testid, ...rect(el) }));
    out.buttons = btns;
    if (touch) {
      if (btns.length !== 7) bad(`${btns.length} touch buttons, wanted 7`);
      for (const b of btns) {
        inView(b.name, b);
        if (b.w < 44 || b.h < 44) bad(`${b.name} is ${Math.round(b.w)}x${Math.round(b.h)} (< 44x44)`);
      }
      for (const pad of document.querySelectorAll('.tc-pad')) inView('pad', rect(pad));
      for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) if (hit(btns[i], btns[j])) bad(`${btns[i].name} overlaps ${btns[j].name}`);
      for (const c of cards) for (const b of btns) if (hit(c, b)) bad(`${c.name} overlaps ${b.name}`);
      const mc = document.querySelector('[data-testid="mode-cycle"]');
      if (mc) {
        const m = rect(mc);
        out.modeCycle = m;
        inView('mode-cycle', m);
        if (m.h < 44 || m.w < 44) bad(`mode-cycle is ${Math.round(m.w)}x${Math.round(m.h)} (< 44)`);
        // It must sit inside the top bar with a little room (2 px) above and below, not fill it edge to edge.
        const barEl = document.querySelector('.top-bar');
        if (barEl) {
          const bar = rect(barEl);
          const rule = parseFloat(getComputedStyle(barEl).borderBottomWidth) || 0;
          if (m.y < bar.y + 2 - 0.5 || m.b > bar.b - rule - 2 + 0.5) bad(`mode-cycle [${Math.round(m.y)},${Math.round(m.b)}] has less than 2 px of room in the top bar [${Math.round(bar.y)},${Math.round(bar.b - rule)}]`);
        }
        for (const c of cards) if (hit(c, m)) bad(`${c.name} overlaps mode-cycle`);
        for (const b of btns) if (hit(b, m)) bad(`${b.name} overlaps mode-cycle`);
      }
    }
    return out;
  }, { opponents, touch });
  return r;
}

export function expectLayout(rep, label) {
  assert(rep.problems.length === 0, `${label} (${rep.vw}x${rep.vh}):\n  ${rep.problems.join('\n  ')}`);
}

// ---- deferred checks ---------------------------------------------------------------------------------------------

const deferred = [];
/**
 * Run a check whose failure should not stop the round the other steps need; the failure is kept and fails the file in
 * the last step (failDeferred). Nothing is hidden: the file still exits non-zero with the message.
 */
export async function soft(name, fn) {
  try {
    await fn();
  } catch (e) {
    console.error(`  (deferred failure) ${name}: ${e.message}`);
    deferred.push(`${name}: ${e.message}`);
  }
}
export function failDeferred() {
  assert(deferred.length === 0, `${deferred.length} check(s) failed earlier in this file:\n  ${deferred.join('\n  ')}`);
}
