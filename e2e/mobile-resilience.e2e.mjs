// Mobile (touch, 6 seats: one phone, five bots): the round survives a rotation and a backgrounded phone.
//   1. portrait -> landscape -> small portrait -> back, mid-round: clock keeps running, pieces/board/seed untouched, not
//      dead, the layout fits every time and the buttons still work
//   2. the phone goes to the background (page hidden, socket frozen ~5.5 s, longer than the 4 s heartbeat but inside the
//      10 s grace) and comes back: badge reconnecting -> ok, same seat, same round, clock jumped on, controls work
import { screenshot, test, done } from './lib.mjs';
import {
  assert, blockSocket, cutSocket, ds, dsNum, expectLayout, layoutReport, newPhone, phoneCreate, phoneReadyStart, phoneWaitPlaying, placePieces, seatBots, setup, sleep, tapKey, waitDs,
} from './mobile-helpers.mjs';

const base = await setup();
const { app, problems } = base;
const me = await newPhone(base, 'Mo');
let bots;

await test('six seats start by touch', async () => {
  const code = await phoneCreate(me, app);
  bots = await seatBots(app, code, 5);
  await me.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 6, null, { timeout: 8000 });
  await phoneReadyStart(me, { wins: 3 }); // long match so no result overlay interrupts
  await phoneWaitPlaying(me);
  await placePieces(me, 3);
});

const snapshot = async () => ({ elapsed: await dsNum(me, 'elapsed'), pieces: await dsNum(me, 'pieces'), seed: await ds(me, 'seed'), dead: await ds(me, 'dead'), board: await ds(me, 'board') });

await test('rotate portrait -> landscape -> short portrait -> portrait: round untouched, layout fits, buttons work', async () => {
  const start = await snapshot();
  assert(start.pieces >= 3 && start.dead === 'false', `warm-up: ${JSON.stringify({ ...start, board: undefined })}`);
  let prev = start;
  for (const [w, h, name] of [[844, 390, 'landscape'], [360, 640, 'small portrait'], [390, 844, 'portrait again']]) {
    await me.page.setViewportSize({ width: w, height: h });
    await sleep(400);
    const rep = await layoutReport(me.page, { opponents: 5 });
    if (rep.problems.length) await screenshot(me.page, `mobile-resilience-${w}x${h}`);
    expectLayout(rep, name);
    console.log(`    ${name} ${w}x${h}: board ${Math.round(rep.board.w)}x${Math.round(rep.board.h)}, cards ${rep.cards.map((c) => `${Math.round(c.w)}x${Math.round(c.h)}`).join(' ')}, buttons min ${Math.round(Math.min(...rep.buttons.map((b) => Math.min(b.w, b.h))))}`);
    const now = await snapshot();
    assert(now.elapsed > prev.elapsed, `${name}: clock keeps running ${prev.elapsed} -> ${now.elapsed}`);
    assert(now.seed === start.seed, `${name}: same round (seed ${start.seed} -> ${now.seed})`);
    assert(now.dead === 'false', `${name}: not dead`);
    assert(now.pieces >= prev.pieces, `${name}: pieces ${prev.pieces} -> ${now.pieces}`);
    if (now.pieces === start.pieces) assert(now.board === start.board, `${name}: board unchanged`);
    assert((await me.page.locator('[data-testid="touch-controls"]').count()) === 1, `${name}: touch controls still there`);
    assert((await me.page.locator('.opp').count()) === 5, `${name}: five cards`);
    // The buttons still work: a tap moves the piece, a hard drop locks one.
    const x = await dsNum(me, 'x');
    const p = await dsNum(me, 'pieces');
    await tapKey(me, x > 4 ? 'left' : 'right');
    await waitDs(me, 'x', (v, a) => Number(v) !== a, 2000, x).catch(() => assert(false, `${name}: a tap on a move button moves the piece`));
    await tapKey(me, 'hardDrop');
    await waitDs(me, 'pieces', (v, a) => Number(v) > a, 3000, p).catch(() => assert(false, `${name}: hard drop locks a piece`));
    prev = await snapshot();
    assert(prev.dead === 'false', `${name}: still alive after the taps`);
  }
});

await test('background and resume: reconnecting -> ok, same seat, round kept, clock jumped, controls work', async () => {
  const seatOf = () => bots[0].room?.players.find((p) => p.name === 'Mo');
  const seat0 = seatOf();
  assert(seat0, 'bots see the phone in the room');
  await placePieces(me, 2);
  const before = await snapshot();
  const t0 = Date.now();

  // Backgrounded: page hidden, connection frozen.
  await me.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  await blockSocket(me, true);
  await cutSocket(me);
  await me.page.waitForFunction(() => document.querySelector('[data-testid="conn-badge"]')?.dataset.kind === 'reconnecting', null, { timeout: 8000 });
  await sleep(Math.max(0, 5600 - (Date.now() - t0)));
  assert((await me.page.getAttribute('[data-testid="conn-badge"]', 'data-kind')) === 'reconnecting', 'still reconnecting after 5.6 s');
  assert(seatOf()?.connected !== undefined, 'seat still known to the room');

  // Back: visible, network up, the events a phone fires.
  await blockSocket(me, false);
  const tBack = Date.now();
  await me.page.evaluate(() => {
    delete document.hidden;
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new Event('online'));
  });
  await me.page.waitForFunction(() => document.querySelector('[data-testid="conn-badge"]')?.dataset.kind === 'ok', null, { timeout: 8000 });
  const back = Date.now() - tBack;
  console.log(`    reconnected ${back} ms after the phone came back`);
  assert(back < 4000, `wake() reconnects promptly (${back} ms)`);

  const after = await snapshot();
  const seat1 = seatOf();
  assert(seat1 && seat1.id === seat0.id, `same seat: ${seat0.id} -> ${seat1?.id}`);
  assert(after.seed === before.seed, `same round: seed ${before.seed} -> ${after.seed}`);
  assert(after.dead === 'false', 'not dead after the break');
  assert(after.elapsed - before.elapsed >= 5000, `clock kept running: ${before.elapsed} -> ${after.elapsed}`);
  assert(after.pieces >= before.pieces, `pieces continue: ${before.pieces} -> ${after.pieces}`);
  assert((await me.page.locator('[data-testid="touch-controls"]').count()) === 1, 'controls still there');
  assert((await me.page.evaluate(() => document.documentElement.classList.contains('play-lock'))), 'play-lock still on');
  const p = after.pieces;
  const x = await dsNum(me, 'x');
  await tapKey(me, x > 4 ? 'left' : 'right');
  await waitDs(me, 'x', (v, a) => Number(v) !== a, 2000, x);
  await tapKey(me, 'hardDrop');
  await waitDs(me, 'pieces', (v, a) => Number(v) > a, 3000, p);
  await screenshot(me.page, 'mobile-resilience-resumed');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
