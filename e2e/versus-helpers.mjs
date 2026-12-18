/*
 * Helpers shared by e2e/versus-*.e2e.mjs (not an e2e file itself, so the runner skips it). Each test file starts its
 * own server and browser through setup(); nothing here holds state between files.
 *
 * What the tests read from the page (all set by client/play/PlayField.tsx on [data-testid="playfield"]):
 *   data-elapsed ms since round start, data-pieces / data-lines / data-dead, data-held (stopped: out by the server's say), data-x / data-y of the active piece,
 *   data-pending (queued garbage), data-sent / data-received (lines sent after cancelling / garbage taken in),
 *   data-garbage-in (garbage lines that have risen into the board), data-seed, data-board (packed visible cells).
 */
import { createGame, step } from '../shared/index.ts';
import { assert, launchBrowser, onExit, startApp } from './lib.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Server + browser + a factory for players (one browser context each; the WebSocket can be cut from the test). */
export async function setup() {
  const app = await startApp();
  onExit(() => app.close());
  const browser = await launchBrowser();
  onExit(() => browser.close());
  const problems = [];
  const players = [];
  async function newPlayer(name, { viewport = { width: 1280, height: 720 } } = {}) {
    const context = await browser.newContext({ viewport });
    // Wrap WebSocket so a test can drop the link (cutSocket) and keep it down (blockSocket) like a dead network;
    // Date.now can be skewed (window.__skew).
    await context.addInitScript(() => {
      const Real = window.WebSocket;
      window.__sockets = [];
      window.__block = false;
      // Wall-clock skew (ms) a test can set to put this page's clock ahead of the server's.
      window.__skew = 0;
      const realNow = Date.now;
      Date.now = () => realNow() + window.__skew;
      window.WebSocket = class extends Real {
        constructor(...a) {
          super(...a);
          window.__sockets.push(this);
          if (window.__block) queueMicrotask(() => this.close());
        }
      };
    });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_|favicon/.test(m.text()) && problems.push(`${name} console: ${m.text()}`));
    page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
    const p = { name, page, context };
    players.push(p);
    return p;
  }
  return { app, browser, problems, newPlayer, players };
}

/** Close the current socket; the client reconnects by itself unless blockSocket(true) is on. */
export const cutSocket = (p) => p.page.evaluate(() => window.__sockets.forEach((s) => s.close()));
export const blockSocket = (p, on) => p.page.evaluate((v) => (window.__block = v), on);

// ---- lobby -------------------------------------------------------------------------------------------------------

export async function createRoom(p, app) {
  await p.page.goto(app.url);
  await p.page.fill('[data-testid="name-input"]', p.name);
  await p.page.click('[data-testid="create"]');
  await p.page.waitForSelector('[data-testid="room"]');
  const code = (await p.page.locator('[data-testid="room-code"]').first().innerText()).trim();
  assert(/^[A-Z0-9]{4}$/.test(code), `room code ${code}`);
  return code;
}

export async function joinRoom(p, app, code) {
  await p.page.goto(`${app.url}/r/${code}`);
  await p.page.fill('[data-testid="name-input"]', p.name);
  await p.page.click('[data-testid="join"]');
  await p.page.waitForSelector('[data-testid="room"]');
}

export async function setWins(host, n) {
  await host.page.click(`[data-testid="wins-${n}"]`);
}

/** Everyone presses ready, the host presses start. */
export async function readyAndStart(host, all) {
  for (const p of all) await p.page.click('[data-testid="ready"]');
  await host.page.waitForFunction(() => !document.querySelector('[data-testid="start"]')?.disabled, null, { timeout: 5000 });
  await host.page.click('[data-testid="start"]');
}

// ---- reading the game --------------------------------------------------------------------------------------------

const PF = '[data-testid="playfield"]';
export const ds = (p, name) => p.page.$eval(PF, (el, n) => el.dataset[n], name);
export const dsNum = async (p, name) => Number(await ds(p, name));

/** The round is on screen and the clock is running. */
export async function waitPlaying(p, timeout = 15000) {
  await p.page.waitForSelector(`${PF}[data-mode="versus"]`, { timeout });
  await p.page.waitForFunction((sel) => Number(document.querySelector(sel)?.dataset.elapsed) > 100, PF, { timeout });
}

export const waitFor = (p, fn, arg, timeout = 15000) => p.page.waitForFunction(fn, arg, { timeout });
/** Wait until pred(dataset[name], arg) is true in the page. `pred` is serialised: it cannot use outer variables. */
export const waitDs = (p, name, pred, timeout = 15000, arg = null) =>
  p.page.waitForFunction(([sel, n, src, a]) => new Function('v', 'a', `return (${src})(v, a)`)(document.querySelector(sel)?.dataset[n], a), [PF, name, pred.toString(), arg], { timeout });

/** Hard drop in place until this board tops out. */
export async function dieFast(p, maxPresses = 60) {
  for (let i = 0; i < maxPresses; i++) {
    if ((await ds(p, 'dead')) === 'true') return;
    await p.page.keyboard.press('Space');
    await sleep(25);
  }
  await waitDs(p, 'dead', (v) => v === 'true', 5000);
}

/** Round or match result overlay (HUD) or the results screen is up. */
export const RESULT = '[data-testid="round-result"], [data-testid="match-result"], [data-testid="results"]';
export const waitResult = (p, timeout = 20000) => p.page.waitForSelector(RESULT, { state: 'visible', timeout });

// ---- planner: choose keys with the same engine the page runs ----------------------------------------------------

const KEYS = { cw: 'ArrowUp', ccw: 'KeyZ', left: 'ArrowLeft', right: 'ArrowRight', hardDrop: 'Space' };
const ROTS = [[], ['cw'], ['cw', 'cw'], ['ccw']];

function heuristic(g) {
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
  // Fuller rows are closer to clearing: reward the square of each row's fill, so near-complete rows stand out.
  let fill = 0;
  for (let y = 0; y < 8; y++) {
    let n = 0;
    for (let x = 0; x < 10; x++) if (g.matrix[y * 10 + x]) n++;
    fill += n * n;
  }
  return -holes * 8 - agg * 0.3 - bump * 0.5 + fill * 0.12;
}

export function expand(g) {
  const out = [];
  for (const rot of ROTS) {
    for (let dx = -5; dx <= 5; dx++) {
      const moves = [...rot, ...Array(Math.abs(dx)).fill(dx < 0 ? 'left' : 'right'), 'hardDrop'];
      const r = step(g, moves.map((t) => ({ t })), g.lastMs);
      const lock = r.events.find((e) => e.t === 'lock');
      if (!lock || r.state.dead) continue;
      out.push({ moves, state: r.state, info: lock.info });
    }
  }
  return out;
}

/**
 * Beam search over the next pieces for a lock whose attack (before cancelling) is at least `want`.
 * Returns { path: [moves per piece], state } or null. Pure engine, no browser.
 */
export function searchAttack(g, want, { maxDepth = 9, beam = 40 } = {}) {
  let frontier = [{ state: g, path: [], score: 0 }];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next = [];
    for (const f of frontier) {
      for (const c of expand(f.state)) {
        const path = [...f.path, c.moves];
        if (c.info.attack >= want) return { path, state: c.state, info: c.info, reached: true };
        next.push({ state: c.state, path, score: heuristic(c.state) + c.info.lines * 2 });
      }
    }
    next.sort((a, b) => b.score - a.score);
    frontier = next.slice(0, beam);
  }
  // Not reached: hand back the best-looking line so far, flagged, for planFull to continue from.
  return frontier.length ? { path: frontier[0].path, state: frontier[0].state, reached: false } : null;
}

/** Chain searches (a few pieces at a time) until a lock with attack >= want is planned. Returns { path, state } or null. */
export function planFull(g, want, { rounds = 8, keep = 4, ...opts } = {}) {
  let cur = g;
  const path = [];
  for (let i = 0; i < rounds; i++) {
    const r = searchAttack(cur, want, { maxDepth: 9, ...opts });
    if (!r) return null;
    if (r.reached) return { path: [...path, ...r.path], state: r.state };
    for (const moves of r.path.slice(0, keep)) {
      cur = step(cur, moves.map((t) => ({ t })), cur.lastMs).state;
      path.push(moves);
    }
  }
  return null;
}

/** Plays pieces on one player's page and keeps a simulated copy of their board to plan from. */
export class Bot {
  constructor(p, seed) {
    this.p = p;
    this.g = createGame({ seed });
  }
  static async attach(p) {
    return new Bot(p, Number(await ds(p, 'seed')));
  }
  /** Press the keys of one piece and check the page agrees with the simulation. */
  async playPiece(moves) {
    const r = step(this.g, moves.map((t) => ({ t })), this.g.lastMs);
    for (const m of moves) {
      await this.p.page.keyboard.press(KEYS[m]);
      await sleep(8);
    }
    this.g = r.state;
    const want = this.g.stats.pieces;
    await this.p.page.waitForFunction(([sel, n]) => Number(document.querySelector(sel)?.dataset.pieces) === n, [PF, want], { timeout: 4000 });
    const lines = await dsNum(this.p, 'lines');
    assert(lines === this.g.stats.lines, `${this.p.name}: page has ${lines} lines, simulation ${this.g.stats.lines} after piece ${want}`);
  }
  async playPath(path) {
    for (const moves of path) await this.playPiece(moves);
  }
  /** Keep playing planned pieces until `done()` is true or the budget is spent. */
  async playUntil(done, want, maxPieces = 40) {
    for (let i = 0; i < maxPieces; i++) {
      if (await done()) return true;
      const plan = planFull(this.g, want);
      if (!plan) throw new Error(`${this.p.name}: no plan reaches attack ${want}`);
      await this.playPath(plan.path);
    }
    return done();
  }
}
