// Connection stability in a running round: a dropped socket restored inside the 10 s grace (keeps playing, garbage
// sent = garbage received), restored after it (out for the round, seat held, back next round), reload mid-round resumes, the
// host's tab closing moves the host badge, and a frozen (background-like) tab catches up instead of stalling.
import { assert, done, screenshot, test } from './lib.mjs';
import {
  blockSocket,
  Bot,
  createRoom,
  cutSocket,
  dieFast,
  ds,
  dsNum,
  joinRoom,
  readyAndStart,
  planFull,
  setup,
  setWins,
  sleep,
  waitDs,
  waitPlaying,
  waitResult,
} from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();

/** While held: moves and drops do nothing (gravity alone may lock at most one piece meanwhile). Returns the piece
 * count when it started. */
async function heldIgnoresKeys(p) {
  const pieces = await dsNum(p, 'pieces');
  const x = await dsNum(p, 'x');
  for (let i = 0; i < 3; i++) await p.page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 3; i++) await p.page.keyboard.press('Space');
  await sleep(600);
  const now = await dsNum(p, 'pieces');
  assert(now - pieces <= 1, `keys still drop pieces while held (${pieces} -> ${now})`);
  if (now === pieces) assert((await dsNum(p, 'x')) === x, `keys still move the piece while held (x ${x} -> ${await ds(p, 'x')})`);
  return pieces;
}

/** A fresh room of `n` players that is already playing. */
async function startRoom(names, wins) {
  const ps = [];
  for (const n of names) ps.push(await newPlayer(n));
  const code = await createRoom(ps[0], app);
  for (const p of ps.slice(1)) await joinRoom(p, app, code);
  await ps[0].page.waitForFunction((k) => document.querySelectorAll('[data-testid="seat"]').length === k, names.length);
  await setWins(ps[0], wins);
  await readyAndStart(ps[0], ps);
  for (const p of ps) await waitPlaying(p);
  return ps;
}

await test('socket dropped for 3 s inside the grace: keeps playing, sent garbage = received garbage', async () => {
  const [a, b] = await startRoom(['Atk', 'Def'], 2);
  const botA = await Bot.attach(a);
  await blockSocket(b, true);
  await cutSocket(b);
  // While Def is offline Atk sends two attacks; the reliable channel must hold them for Def.
  const first = planFull(botA.g, 1);
  assert(first, 'plan');
  await botA.playPath(first.path);
  const second = planFull(botA.g, 1);
  await botA.playPath(second.path);
  await sleep(2500);
  await blockSocket(b, false);
  const sent = await dsNum(a, 'sent');
  assert(sent >= 2, `Atk sent ${sent}`);
  await waitDs(b, 'received', (v) => Number(v) >= 1, 20000);
  await b.page.waitForFunction(([sel, n]) => Number(document.querySelector(sel).dataset.received) === n, ['[data-testid="playfield"]', sent], { timeout: 20000 });
  await sleep(1500); // a duplicate would arrive late
  assert((await dsNum(b, 'received')) === sent, `Def received ${await ds(b, 'received')}, Atk sent ${sent}`);
  // Def is alive and its keys still work.
  const pieces = await dsNum(b, 'pieces');
  await b.page.keyboard.press('Space');
  await waitDs(b, 'pieces', (v, n) => Number(v) === n + 1, 3000, pieces);
  assert((await ds(b, 'dead')) === 'false', 'Def still alive');
  await screenshot(b.page, 'versus-stability-resumed');
});

await test('socket down for 13 s: out of the round only, the seat is held, back in the same seat for the next round', async () => {
  // Server rule (decision_needed #25): past the 10 s grace the player is out of that round, but seat, name and wins
  // are held; the client keeps reconnecting and resumes the same seat.
  const [a, b, gone] = await startRoom(['Stay', 'Other', 'Gone'], 2);
  const round1Seed = await ds(gone, 'seed');
  await blockSocket(gone, true);
  await cutSocket(gone);
  // Wait for the facts, not a clock: the server has put Gone out (the others see its KO) and Gone's banner says the
  // seat is held. On a slow machine this just takes longer.
  await a.page.waitForSelector('[data-testid="opp-Gone"] [data-testid="opp-out"]', { timeout: 40000 });
  await gone.page.waitForFunction(() => /자리|seat/i.test(document.querySelector('.conn-banner')?.textContent ?? ''), null, { timeout: 40000 });
  assert((await gone.page.locator('[data-testid="lost-panel"]').count()) === 0, 'no rejoin panel while the seat is held');
  // Past the grace the own board takes no input and is dimmed "out"; it is not a KO of its own (no `dead`, no KO in the
  // bar) and gravity keeps going as for an idle player.
  await waitDs(gone, 'held', (v) => v === 'true', 3000);
  await heldIgnoresKeys(gone);
  assert((await ds(gone, 'dead')) === 'false', 'did not top out (no dead of its own)');
  assert((await gone.page.locator('.play-out').count()) === 1, 'the out mark is on the own board');
  assert((await gone.page.locator('[data-testid="ko"], [data-testid="ko-beat"]').count()) === 0, 'no KO while only the grace says so');
  await screenshot(gone.page, 'versus-stability-grace-out');
  await blockSocket(gone, false);
  await gone.page.waitForFunction(() => !document.querySelector('.conn-banner'), null, { timeout: 30000 });
  assert((await gone.page.locator('[data-testid="lost-panel"]').count()) === 0, 'never lost');
  // Back online and out by the server's say: the KO and place show now, the board stays stopped for this round.
  await gone.page.waitForSelector('[data-testid="ko"]', { timeout: 5000 });
  const outAt = await dsNum(gone, 'pieces');
  await gone.page.keyboard.press('Space');
  await sleep(600);
  assert((await ds(gone, 'held')) === 'true' && (await dsNum(gone, 'pieces')) === outAt, 'still out after the reconnect');
  assert((await ds(a, 'dead')) === 'false' && (await ds(b, 'dead')) === 'false', 'the others kept playing');
  await dieFast(b); // Stay wins the round; Gone watched the rest of it from its own seat
  await waitResult(a, 40000);
  await a.page.waitForFunction(() => document.querySelector('[data-testid="playfield"]')?.dataset.pieces === '0' && !document.querySelector('[data-testid="round-result"]'), null, { timeout: 40000 });
  // Round 2 on Gone's page: its round 1 board kept counting time (and runs one more frame with round 2's state
  // before it unmounts), so wait for the new round's seed past its start.
  await gone.page.waitForFunction((seed1) => {
    const d = document.querySelector('[data-testid="playfield"]')?.dataset;
    return d?.seed !== seed1 && d?.held === 'false' && Number(d.elapsed) > 100 && !document.querySelector('[data-testid="round-result"]');
  }, round1Seed, { timeout: 40000 });
  assert((await ds(gone, 'dead')) === 'false' && (await ds(gone, 'pieces')) === '0', 'Gone plays round 2 on a fresh board');
  await gone.page.keyboard.press('Space');
  await waitDs(gone, 'pieces', (v) => v === '1', 3000);
  await screenshot(gone.page, 'versus-stability-held-seat');
});

await test('my grace ends before the server\'s: the board stops, then plays on when the resume lists me alive', async () => {
  const [a, b] = await startRoom(['Ahead', 'Behind'], 2);
  await blockSocket(b, true);
  await cutSocket(b);
  await sleep(1500);
  // Behind's clock runs 9.5 s ahead: its grace is over while the server's has ~8 s left (like a server that noticed
  // the drop a heartbeat timeout later).
  await b.page.evaluate(() => (window.__skew = 9500));
  await waitDs(b, 'held', (v) => v === 'true', 3000);
  const heldAt = await heldIgnoresKeys(b);
  assert((await b.page.locator('[data-testid="ko"], [data-testid="ko-beat"]').count()) === 0, 'no KO in the bar');
  // Gravity keeps running while held (an idle player's board), so letting go later needs no catch-up burst.
  const y0 = await dsNum(b, 'y');
  await sleep(1500);
  assert((await dsNum(b, 'y')) < y0 || (await dsNum(b, 'pieces')) > heldAt, `the held board stood still (y ${y0})`);
  await b.page.evaluate(() => (window.__skew = 0));
  assert((await ds(b, 'held')) === 'true', 'stays stopped until the server answers');
  await blockSocket(b, false);
  await waitDs(b, 'held', (v) => v === 'false', 15000);
  assert((await a.page.locator('[data-testid="opp-Behind"] [data-testid="opp-out"]').count()) === 0, 'the server never counted Behind out');
  // No catch-up burst: the loop kept running while held, so only gravity can have locked a piece in the meantime.
  const p2 = await dsNum(b, 'pieces');
  assert(p2 - heldAt <= 1, `pieces jumped ${heldAt} -> ${p2} on letting go`);
  await b.page.keyboard.press('Space');
  await waitDs(b, 'pieces', (v, n) => Number(v) === n + 1, 3000, p2);
  await sleep(300);
  assert((await dsNum(b, 'pieces')) === p2 + 1, 'one key, one piece');
  assert((await ds(b, 'dead')) === 'false' && (await b.page.locator('.play-out').count()) === 0, 'Behind plays on');
});

await test('reload mid-round resumes the same board', async () => {
  const [a, b] = await startRoom(['Re', 'Load'], 2);
  const bot = await Bot.attach(a);
  const plan = planFull(bot.g, 1);
  await bot.playPath(plan.path.slice(0, 3));
  const board = await ds(a, 'board');
  const pieces = await dsNum(a, 'pieces');
  // The reloaded page has no round until the resume lands: it must not show the sit-out wall meanwhile.
  await a.context.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="sit-out-note"], .spectator-view')) window.__sawSitOut = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await a.page.reload();
  await waitPlaying(a, 20000);
  assert(!(await a.page.evaluate(() => window.__sawSitOut)), 'no sit-out wall while the reloaded page waits for its round');
  await waitDs(a, 'board', (v) => v !== undefined, 5000);
  assert((await ds(a, 'board')) === board, 'same board after reload');
  assert((await dsNum(a, 'pieces')) === pieces, 'same piece count');
  await a.page.keyboard.press('Space');
  await waitDs(a, 'pieces', (v, n) => Number(v) === n + 1, 3000, pieces);
  assert((await ds(b, 'dead')) === 'false', 'opponent unaffected');
});

await test('host closes the tab: others keep playing and the host badge moves', async () => {
  const [h, second, third] = await startRoom(['Host', 'Second', 'Third'], 1);
  await h.page.close();
  await sleep(500);
  assert((await ds(second, 'dead')) === 'false' && (await ds(third, 'dead')) === 'false', 'round continues');
  // Third tops out now; the round ends when the host's 10 s grace runs out (no fixed sleep: the server decides).
  await dieFast(third);
  await second.page.waitForSelector('[data-testid="results"]', { timeout: 60000 });
  // The results table marks the host (the room would only go back to the lobby 15 s later).
  const hostName = await second.page.locator('[data-testid="result-row"]:has(.badge.host)').first().getAttribute('data-name');
  assert(hostName === 'Second', `host is ${hostName}, expected the earliest remaining joiner`);
});

await test('a frozen tab (like a throttled background tab) catches up when it returns', async () => {
  const [a, b] = await startRoom(['Front', 'Back'], 2);
  const cdp = await b.context.newCDPSession(b.page);
  const y0 = await dsNum(b, 'y');
  const t0 = await dsNum(b, 'elapsed');
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(6000);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await waitDs(b, 'elapsed', (v) => Number(v) > 0, 5000);
  await sleep(500);
  const t1 = await dsNum(b, 'elapsed');
  const y1 = await dsNum(b, 'y');
  const pieces = await dsNum(b, 'pieces');
  assert(t1 - t0 >= 6000, `clock kept running: ${t1 - t0} ms`);
  // 6 s at level 1 is ~6 rows of gravity: either the piece is that much lower or it already landed (new piece).
  assert(y1 <= y0 - 5 || pieces > 0, `board advanced (y ${y0} -> ${y1}, pieces ${pieces})`);
  assert((await ds(a, 'dead')) === 'false', 'other player unaffected');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
