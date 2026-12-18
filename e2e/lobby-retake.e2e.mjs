// Decision #33: a player closes the tab in the middle of a match, opens the invite link in a new tab and joins with
// the same nickname. They land in the same seat (one card for them on the other screens, no second seat), with the
// win they had, a short notice says the seat was taken back, and they play on: the board comes back from the
// server copy inside the grace, and the next round counts their wins from where they were.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, dieFast, joinRoom, RESULT, readyAndStart, setup, setWins, waitPlaying, waitResult } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const host = await newPlayer('Mira');
let jun = await newPlayer('Jun');
let code;

/** The result overlay closes and the next round is running. */
async function nextRound(...ps) {
  for (const p of ps) {
    await p.page.waitForSelector(RESULT, { state: 'hidden', timeout: 25000 });
    await waitPlaying(p, 25000);
  }
}
const oppWins = (p, name) => p.page.locator(`[data-testid="opp-${name}"] .opp-wins`).innerText();

await test('Mira and Jun play a 3-win match; Jun takes round 1', async () => {
  code = await createRoom(host, app);
  await joinRoom(jun, app, code);
  await setWins(host, 3);
  await readyAndStart(host, [host, jun]);
  await waitPlaying(host);
  await waitPlaying(jun);
  await dieFast(host);
  await waitResult(host);
  await nextRound(host, jun);
  assert((await oppWins(host, 'Jun')).includes('1'), `Jun has 1 win: ${await oppWins(host, 'Jun')}`);
});

await test('Jun closes the tab mid-round: Mira sees Jun offline, one card', async () => {
  await jun.context.close();
  await host.page.waitForSelector('[data-testid="opp-Jun"][data-offline="true"]', { timeout: 5000 });
});

await test('a new tab, invite link, same name: back in the same seat with the win, playing, with a notice', async () => {
  jun = await newPlayer('Jun');
  await jun.page.goto(`${app.url}/r/${code}`);
  await jun.page.fill('[data-testid="name-input"]', 'Jun');
  await jun.page.click('[data-testid="join"]');
  // No held-name refusal: straight into the round, own board restored from the server copy.
  const notice = await jun.page.locator('[data-testid="retaken-notice"]').innerText({ timeout: 5000 });
  assert(notice.includes('끊겼던 자리'), `notice: ${notice}`);
  await waitPlaying(jun, 10000);
  assert((await jun.page.locator('[data-testid="name-error"][role="alert"]').count()) === 0, 'no name error');
  assert((await jun.page.locator('[data-testid="sit-out-note"]').count()) === 0, 'playing, not watching');
  await screenshot(jun.page, 'retake-mid-round');
  await host.page.waitForSelector('[data-testid="opp-Jun"][data-offline="false"]', { timeout: 5000 });
  assert((await host.page.locator('[data-testid^="opp-"][data-testid$="Jun"]').count()) === 1, 'one Jun card on Mira\'s screen');
  assert((await oppWins(host, 'Jun')).includes('1'), `Jun still has 1 win: ${await oppWins(host, 'Jun')}`);
  assert((await oppWins(jun, 'Mira')).includes('0'), `Mira has 0 wins on Jun's screen: ${await oppWins(jun, 'Mira')}`);
});

await test('the match goes on: Mira tops out, Jun has 2 wins', async () => {
  await dieFast(host);
  await waitResult(host);
  await nextRound(host);
  assert((await oppWins(host, 'Jun')).includes('2'), `Jun has 2 wins: ${await oppWins(host, 'Jun')}`);
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
