// Mobile (touch): the things that must not go wrong on a phone, in one 3-seat room (phone, desktop browser, one bot).
//   - desktop stays unchanged: no touch UI, no page lock, the old segmented mode switch
//   - hard drop safety: only a short tap that is lifted on the button drops; slide-off, long press, cancel and the
//     rotate buttons never do
//   - the screen stays awake during the round (Wake Lock requested, released when the game screen goes) and the audio
//     context exists and runs after the first tap
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, joinRoom, readyAndStart, waitPlaying } from './versus-helpers.mjs';
import {
  centerOf, ds, dsNum, failDeferred, newPhone, phoneCreate, phoneReadyStart, phoneWaitPlaying, pressKey, seatBots, setup, sleep, spread, tap, tapKey, touchCancel, touchDown, touchMove, touchUp, waitDs, waitResult,
} from './mobile-helpers.mjs';

const base = await setup();
const { app, problems } = base;

// Stubs the phone's page gets before any script: Wake Lock records requests/releases, AudioContext records its life.
const stubs = () => {
  window.__wl = { calls: 0, active: 0, released: 0 };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: async () => {
        window.__wl.calls++;
        window.__wl.active++;
        const lock = { released: false, release: async () => (lock.released ? undefined : ((lock.released = true), window.__wl.active--, window.__wl.released++)), addEventListener() {} };
        return lock;
      },
    },
  });
  const Real = window.AudioContext;
  window.__ac = { made: [], resumes: 0 };
  if (Real) {
    window.AudioContext = class extends Real {
      constructor(...a) {
        super(...a);
        window.__ac.made.push(this);
      }
      resume() {
        window.__ac.resumes++;
        return super.resume();
      }
    };
  }
};

const me = await newPhone(base, 'Mo', { extraInit: stubs });
const desk = await base.newPlayer('Dk', { viewport: { width: 1280, height: 720 } });
let bots;

await test('phone creates, desktop and a bot join; round starts', async () => {
  const code = await phoneCreate(me, app);
  assert(await me.page.evaluate(() => window.__ac.made.length >= 1), 'an AudioContext exists after the first taps in the lobby');
  await joinRoom(desk, app, code);
  bots = await seatBots(app, code, 1);
  await me.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3, null, { timeout: 8000 });
  assert((await me.page.evaluate(() => window.__wl.calls)) === 0, 'no wake lock in the lobby');
  await desk.page.click('[data-testid="ready"]');
  await phoneReadyStart(me, { wins: 1 });
  await phoneWaitPlaying(me);
  await waitPlaying(desk);
});

await test('desktop 1280x720: no touch controls, no opponent strip, no page lock, the segmented mode switch', async () => {
  const q = (s) => desk.page.locator(s).count();
  assert((await q('[data-testid="touch-controls"]')) === 0, 'no touch controls');
  assert((await q('.tc-btn')) === 0, 'no touch buttons');
  assert((await q('.opp-strip')) === 0, 'no .opp-strip');
  assert((await q('[data-testid="mode-cycle"]')) === 0, 'no mode-cycle button');
  assert((await q('[data-testid="mode-switch"]')) === 1, 'the old mode-switch exists');
  assert((await desk.page.evaluate(() => document.documentElement.classList.contains('play-lock'))) === false, 'no play-lock on <html> during a round');
  assert((await desk.page.evaluate(() => matchMedia('(pointer: coarse), (max-width: 760px)').matches)) === false, 'the touch query does not match');
  assert((await q('.opponent-rail .opp')) === 2, 'rails show the two opponents');
  // The phone does have them.
  assert((await me.page.locator('[data-testid="mode-switch"]').count()) === 0, 'phone has no segmented switch');
  assert((await me.page.locator('.opp-strip').count()) === 1, 'phone has the strip');
});

await test('wake lock: requested during the round, audio context running after a tap', async () => {
  const wl = await me.page.evaluate(() => window.__wl);
  assert(wl.calls >= 1 && wl.active >= 1, `wake lock requested and held: ${JSON.stringify(wl)}`);
  const ac = await me.page.evaluate(() => ({ made: window.__ac.made.length, states: window.__ac.made.map((c) => c.state), resumes: window.__ac.resumes }));
  assert(ac.made >= 1, `AudioContext created: ${JSON.stringify(ac)}`);
  assert(ac.states.some((s) => s === 'running') || ac.resumes >= 1, `AudioContext running or resumed: ${JSON.stringify(ac)}`);
  console.log(`    wakeLock ${JSON.stringify(wl)}, audio ${JSON.stringify(ac)}`);
});

// ---- hard drop safety ----------------------------------------------------------------------------------------------

const dropTap = async () => {
  const p = await dsNum(me, 'pieces');
  await spread(me);
  await tapKey(me, 'hardDrop');
  await waitDs(me, 'pieces', (v, a) => Number(v) > a, 3000, p);
  await sleep(60);
};
/** Start from a fresh piece, run `act`, wait, and expect no lock. */
const expectNoDrop = async (what, act) => {
  await dropTap(); // a new piece: gravity is far from locking it
  const p = await dsNum(me, 'pieces');
  const y = await dsNum(me, 'y');
  await act();
  await sleep(350);
  assert((await dsNum(me, 'pieces')) === p, `${what}: no hard drop (pieces ${p} -> ${await dsNum(me, 'pieces')})`);
  assert((await dsNum(me, 'y')) >= y - 2, `${what}: piece did not fall (y ${y} -> ${await dsNum(me, 'y')})`);
};

await test('hard drop: a quick tap drops', async () => {
  await spread(me);
  const p = await dsNum(me, 'pieces');
  await tapKey(me, 'hardDrop');
  await waitDs(me, 'pieces', (v, a) => Number(v) === a + 1, 3000, p);
  // Pressed for a moment (200 ms) and lifted on the button: still a drop.
  await spread(me);
  const p2 = await dsNum(me, 'pieces');
  await pressKey(me, 'hardDrop');
  await sleep(200);
  await touchUp(me);
  await waitDs(me, 'pieces', (v, a) => Number(v) === a + 1, 3000, p2);
});

await test('hard drop: sliding off the button before the lift does nothing', async () => {
  await expectNoDrop('slide off', async () => {
    const c = await pressKey(me, 'hardDrop');
    await touchMove(me, c.x, c.y - 150);
    await sleep(60);
    await touchMove(me, c.x - 60, c.y - 220);
    await touchUp(me);
  });
  await expectNoDrop('slide off sideways onto the board', async () => {
    const c = await pressKey(me, 'hardDrop');
    const b = await centerOf(me, '[data-testid="board-canvas"]');
    await touchMove(me, b.x, b.y);
    await touchUp(me);
  });
});

await test('hard drop: a long press (> 600 ms) does nothing', async () => {
  await expectNoDrop('long press', async () => {
    await pressKey(me, 'hardDrop');
    await sleep(650);
    await touchUp(me);
  });
});

await test('hard drop: a cancelled touch does nothing', async () => {
  await expectNoDrop('pointercancel', async () => {
    await pressKey(me, 'hardDrop');
    await sleep(80);
    await touchCancel(me);
  });
});

await test('rotate buttons never hard-drop (tap, hold, slide onto the drop button)', async () => {
  await expectNoDrop('cw and ccw taps', async () => {
    await tapKey(me, 'cw');
    await tapKey(me, 'ccw');
    await tapKey(me, 'cw');
  });
  await expectNoDrop('rotate then slide onto hard drop', async () => {
    await pressKey(me, 'cw');
    const d = await centerOf(me, '[data-testid="tc-hardDrop"]');
    await touchMove(me, d.x, d.y);
    await sleep(80);
    await touchUp(me);
  });
  await expectNoDrop('hold button then slide onto hard drop', async () => {
    await pressKey(me, 'ccw');
    const d = await centerOf(me, '[data-testid="tc-hardDrop"]');
    await touchMove(me, d.x, d.y);
    await touchUp(me);
  });
});

await test('two fingers: move held on the left while hard drop taps on the right', async () => {
  await dropTap();
  const p = await dsNum(me, 'pieces');
  const l = await centerOf(me, '[data-testid="tc-right"]');
  await touchDown(me, l.x, l.y, 1);
  await sleep(100);
  const d = await centerOf(me, '[data-testid="tc-hardDrop"]');
  await touchDown(me, d.x, d.y, 2);
  await sleep(60);
  await touchUp(me, 2);
  await waitDs(me, 'pieces', (v, a) => Number(v) > a, 3000, p);
  await touchUp(me, 1);
});

await test('two thumbs on one move button: lifting one keeps the hold; leaving the app clears every lit button', async () => {
  await dropTap(); // a fresh piece at its spawn column
  const x0 = await dsNum(me, 'x');
  const lit = () => me.page.$$eval('.tc-btn[data-pressed="true"]', (els) => els.map((el) => el.dataset.key));
  const l = await centerOf(me, '[data-testid="tc-left"]');
  await touchDown(me, l.x - 6, l.y, 1);
  await touchDown(me, l.x + 6, l.y, 2);
  await touchUp(me, 2);
  // The first thumb is still down: DAS keeps going past the first cell.
  await waitDs(me, 'x', (v, a) => Number(v) <= a - 2, 2500, x0);
  assert(JSON.stringify(await lit()) === '["left"]', `left still lit while one thumb holds it: ${JSON.stringify(await lit())}`);
  await touchUp(me, 1);
  assert((await lit()).length === 0, `nothing lit after both lift: ${JSON.stringify(await lit())}`);
  // Holding a button when the app loses focus (switching apps): the hold ends and the button is not left lit.
  await pressKey(me, 'right');
  await sleep(40);
  await me.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert((await lit()).length === 0, `nothing lit after blur: ${JSON.stringify(await lit())}`);
  await touchUp(me);
});

await test('round ends, the game screen goes, wake lock released', async () => {
  // The others leave; the phone, alive, wins the one-win match.
  bots[0].leave();
  await desk.page.close();
  await waitResult(me, 20000);
  await me.page.waitForSelector('[data-testid="results"]', { timeout: 20000 });
  await me.page.waitForFunction(() => window.__wl.active === 0, null, { timeout: 5000 });
  const wl = await me.page.evaluate(() => window.__wl);
  assert(wl.released >= 1, `wake lock released: ${JSON.stringify(wl)}`);
  assert((await me.page.evaluate(() => document.documentElement.classList.contains('play-lock'))) === false, 'play-lock removed with the game screen');
  await screenshot(me.page, 'mobile-guards-results');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
failDeferred();
await done();
