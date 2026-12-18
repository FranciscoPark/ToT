// Lobby flow with several browser contexts: create, join by link, duplicate nickname, ready/start gating,
// host leaves and the host badge moves, reload and resume.
import { assert, done, launchBrowser, onExit, screenshot, startApp, test } from './lib.mjs';

const app = await startApp();
onExit(() => app.close());
const browser = await launchBrowser();
onExit(() => browser.close());

const problems = [];
async function newPlayer(label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_/.test(m.text()) && problems.push(`${label} console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message}`));
  return page;
}
const text = (page, sel) => page.locator(sel).first().innerText();
const seatNames = (page) => page.locator('[data-testid="seat"]').evaluateAll((els) => els.map((e) => e.dataset.name));
const hostName = (page) => page.locator('[data-testid="seat"][data-host="true"]').first().getAttribute('data-name');

const host = await newPlayer('host');
let code;
let link;

await test('create a room: the host sees the code, an invite link and the host badge', async () => {
  await host.goto(app.url);
  await host.fill('[data-testid="name-input"]', 'Mira');
  await host.click('[data-testid="create"]');
  await host.waitForSelector('[data-testid="room"]');
  code = await text(host, '[data-testid="room-code"]');
  assert(/^[A-Z0-9]{4}$/.test(code), `code ${code}`);
  link = await host.inputValue('[data-testid="invite-url"]');
  assert(link.endsWith(`/r/${code}`), `invite ${link}`);
  assert((await hostName(host)) === 'Mira', 'host badge on Mira');
  assert((await host.locator('[data-testid="start"]').isDisabled()), 'start disabled with one player');
  await screenshot(host, 'lobby-room-host');
});

const guest = await newPlayer('guest');
await test('join by invite link: code is prefilled, nickname only', async () => {
  await guest.goto(link);
  await guest.waitForSelector('[data-testid="invite-note"]');
  assert((await text(guest, '[data-testid="invite-note"]')).includes(code), 'invite note names the room');
  assert((await guest.locator('[data-testid="code-input"]').count()) === 0, 'no code field on an invite');
  await screenshot(guest, 'lobby-invite');
  await guest.fill('[data-testid="name-input"]', 'Jun');
  await guest.click('[data-testid="join"]');
  await guest.waitForSelector('[data-testid="room"]');
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  assert((await seatNames(host)).join() === 'Mira,Jun', 'both see two seats');
  assert((await guest.locator('[data-testid="start"]').count()) === 0, 'guest has no start button');
});

await test('invite page: the language switch is reachable by keyboard, switches to English and survives a reload', async () => {
  const p = await newPlayer('lang');
  await p.goto(link);
  await p.waitForSelector('[data-testid="invite-note"]');
  assert((await p.locator('[data-testid="home-lang-ko"]').getAttribute('aria-checked')) === 'true', 'Korean is the default');
  await p.focus('[data-testid="name-input"]');
  let reached = false;
  for (let i = 0; i < 6 && !reached; i++) {
    await p.keyboard.press('Tab');
    reached = await p.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'home-lang-en');
  }
  assert(reached, 'Tab reaches the English option');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.documentElement.lang === 'en');
  assert(/join|invited/i.test(await text(p, '[data-testid="invite-note"]')), 'invite card is English');
  assert(/^Join/i.test(await text(p, '[data-testid="join"]')), `join button English: ${await text(p, '[data-testid="join"]')}`);
  await screenshot(p, 'lobby-invite-en');
  await p.reload();
  await p.waitForSelector('[data-testid="invite-note"]');
  assert((await p.locator('[data-testid="home-lang-en"]').getAttribute('aria-checked')) === 'true', 'English kept after reload');
  assert(/^Join/i.test(await text(p, '[data-testid="join"]')), 'still English after reload');
  await p.goto(app.url);
  await p.waitForSelector('[data-testid="home-lang-en"]');
  assert((await p.locator('[data-testid="home-lang-en"]').getAttribute('aria-checked')) === 'true', 'home page shows the same choice');
  await p.context().close();
});

const third = await newPlayer('third');
await test('duplicate nickname is rejected next to the name field, and a new name then works', async () => {
  await third.goto(link);
  await third.fill('[data-testid="name-input"]', 'Jun');
  await third.click('[data-testid="join"]');
  await third.waitForSelector('[data-testid="name-error"][role="alert"]');
  const msg = await text(third, '[data-testid="name-error"]');
  assert(msg.includes('닉네임') || msg.includes('이름') || msg.length > 5, `message: ${msg}`);
  assert((await third.locator('[data-testid="room"]').count()) === 0, 'still on the form');
  assert((await host.locator('[data-testid="seat"]').count()) === 2, 'room unchanged');
  await screenshot(third, 'lobby-name-taken');
  await third.fill('[data-testid="name-input"]', 'Sora');
  await third.click('[data-testid="join"]');
  await third.waitForSelector('[data-testid="room"]');
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
});

await test('a closed tab: Just watch under its name says the seat is held; joining with the name takes the seat back (decision #33)', async () => {
  const ghost = await newPlayer('ghost');
  await ghost.goto(link);
  await ghost.fill('[data-testid="name-input"]', 'Ghost');
  await ghost.click('[data-testid="join"]');
  await ghost.waitForSelector('[data-testid="room"]');
  const saved = await ghost.evaluate(() => sessionStorage.getItem('tot.session'));
  assert(saved, 'the seat token is in sessionStorage');
  const seatsBefore = await seatNames(host);
  await ghost.context().close();
  await host.waitForSelector('[data-testid="seat"][data-name="Ghost"].off');
  // Asking only to watch under the held name: refused, and the message says how to get the seat back.
  const retry = await newPlayer('retry');
  await retry.goto(link);
  await retry.fill('[data-testid="name-input"]', 'Ghost');
  await retry.click('[data-testid="join-spectator"]');
  await retry.waitForSelector('[data-testid="name-error"][role="alert"]');
  const msg = await text(retry, '[data-testid="name-error"]');
  assert(msg.includes('연결이 끊긴') && msg.includes('입장'), `held message: ${msg}`);
  await screenshot(retry, 'lobby-name-held');
  // Join (not watch) with the same name: the same seat, no held-name refusal, a short notice.
  await retry.click('[data-testid="join"]');
  await retry.waitForSelector('[data-testid="room"]');
  const notice = await text(retry, '[data-testid="retaken-notice"]');
  assert(notice.includes('끊겼던 자리'), `notice: ${notice}`);
  await screenshot(retry, 'lobby-seat-retaken');
  assert(JSON.stringify(await seatNames(retry)) === JSON.stringify(seatsBefore), `same seats ${await seatNames(retry)} vs ${seatsBefore}`);
  await host.waitForSelector('[data-testid="seat"][data-name="Ghost"]:not(.off)');
  assert((await host.locator('[data-testid="seat"]').count()) === 4, 'no extra seat');
  // The closed tab reopened (Chrome restores its sessionStorage, the old token): the seat is not its any more.
  const back = await newPlayer('back');
  await back.addInitScript((v) => sessionStorage.setItem('tot.session', v), saved);
  await back.goto(link);
  await back.waitForSelector('[data-testid="lost-panel"]');
  await back.waitForTimeout(1500);
  assert((await back.locator('[data-testid="room"]').count()) === 0, 'the old tab stays out');
  assert((await retry.locator('[data-testid="room"]').count()) === 1, 'the new tab keeps the seat');
  await back.context().close();
  await retry.click('[data-testid="leave"]');
  await host.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
  await retry.context().close();
});

await test('unknown room code and bad nicknames show clear errors', async () => {
  const p = await newPlayer('errors');
  await p.goto(app.url);
  await p.click('[data-testid="join"]');
  await p.waitForSelector('[data-testid="name-error"][role="alert"]');
  await p.fill('[data-testid="name-input"]', 'Ann');
  await p.fill('[data-testid="code-input"]', 'K7Q');
  await p.click('[data-testid="join"]');
  await p.waitForSelector('[data-testid="code-error"][role="alert"]');
  await p.fill('[data-testid="code-input"]', 'ZZZZ');
  await p.click('[data-testid="join"]');
  await p.waitForFunction(() => /방|room/i.test(document.querySelector('[data-testid="code-error"]')?.textContent ?? ''));
  assert((await p.locator('[data-testid="busy"]').count()) === 0, 'not stuck connecting');
  await p.fill('[data-testid="name-input"]', 'abcdefghijklm');
  await p.click('[data-testid="join"]');
  await p.waitForSelector('[data-testid="name-error"][role="alert"]');
  await p.context().close();
});

await test('ready and start gating: start needs two ready players', async () => {
  assert(await host.locator('[data-testid="start"]').isDisabled(), 'disabled: nobody ready');
  await host.click('[data-testid="ready"]');
  await host.waitForFunction(() => document.querySelector('[data-testid="ready-count"]')?.textContent?.includes('1'));
  assert(await host.locator('[data-testid="start"]').isDisabled(), 'disabled: one ready');
  await guest.click('[data-testid="ready"]');
  await host.waitForFunction(() => !document.querySelector('[data-testid="start"]').disabled);
  const junReady = () => document.querySelector('[data-testid="seat"][data-name="Jun"]')?.getAttribute('data-ready') === 'true';
  await guest.waitForFunction(junReady);
  await third.waitForFunction(junReady);
  await guest.click('[data-testid="ready"]');
  await host.waitForFunction(() => document.querySelector('[data-testid="start"]').disabled);
  await guest.click('[data-testid="ready"]');
  await host.waitForFunction(() => !document.querySelector('[data-testid="start"]').disabled);
  await screenshot(host, 'lobby-room-ready');
});

await test('the room says what ready means: unready seats watch, the host hears how many', async () => {
  // Host and Jun are ready; the third player has a seat but is not.
  assert((await host.locator('[data-testid="ready-hint"]').count()) === 0, 'no hint once ready');
  assert((await guest.locator('[data-testid="ready-hint"]').count()) === 0, 'no hint once ready (guest)');
  assert(/관전|watch/.test(await text(third, '[data-testid="ready-hint"]')), 'unready player is told they will watch');
  const hostHint = await text(host, '[data-testid="start-hint"]');
  assert(/1/.test(hostHint) && /관전|watch/.test(hostHint), `host hint names one watcher: "${hostHint}"`);
  await third.click('[data-testid="ready"]');
  await third.waitForFunction(() => !document.querySelector('[data-testid="ready-hint"]'));
  await host.waitForFunction(() => !/관전|watch/.test(document.querySelector('[data-testid="start-hint"]')?.textContent ?? ''));
  await third.click('[data-testid="ready"]');
  await host.waitForFunction(() => /관전|watch/.test(document.querySelector('[data-testid="start-hint"]')?.textContent ?? ''));
  await screenshot(host, 'lobby-room-ready-hint');
});

await test('host settings reach everyone; guests cannot edit them', async () => {
  await host.click('[data-testid="wins-5"]');
  await host.click('[data-testid="tspin-on"]');
  await host.click('[data-testid="target-retaliate"]');
  await guest.waitForFunction(() => document.querySelector('[data-testid="wins-5"]')?.getAttribute('aria-checked') === 'true');
  assert((await guest.locator('[data-testid="tspin-on"]').getAttribute('aria-checked')) === 'true', 'tspin shown');
  assert(!(await guest.locator('[data-testid="target-retaliate"]').isChecked()), 'retaliate off shown');
  assert(await guest.locator('[data-testid="wins-1"]').isDisabled(), 'guest wins buttons disabled');
  // The last targeting mode cannot be switched off.
  await host.click('[data-testid="target-manual"]');
  await host.waitForFunction(() => document.querySelector('[data-testid="target-random"]').disabled);
  assert(await host.locator('[data-testid="target-random"]').isDisabled(), 'last mode locked');
});

await test('handicap: three steps per direction, the guest sees them, and the match-length guide follows the wins', async () => {
  const send = host.locator('[data-testid="seat"][data-name="Jun"] [data-testid="handicap-send"]');
  const recv = host.locator('[data-testid="seat"][data-name="Jun"] [data-testid="handicap-receive"]');
  assert((await send.locator('option').allTextContents()).length === 3, 'three steps');
  await send.selectOption('0.5');
  await recv.selectOption('0.75');
  await guest.waitForFunction(() => /50%/.test(document.querySelector('[data-testid="seat"][data-name="Jun"]')?.textContent ?? '') && /75%/.test(document.querySelector('[data-testid="seat"][data-name="Jun"]')?.textContent ?? ''));
  assert((await guest.locator('[data-testid="handicap-send"]').count()) === 0, 'a guest has no handicap controls');
  await recv.selectOption('1');
  await send.selectOption('1');
  // match length guide
  await host.click('[data-testid="wins-3"]');
  await host.waitForFunction(() => /9~14|9-14/.test(document.querySelector('[data-testid="match-length"]')?.textContent ?? ''));
  await host.click('[data-testid="wins-5"]');
  await host.waitForFunction(() => /16~26|16-26/.test(document.querySelector('[data-testid="match-length"]')?.textContent ?? ''));
});

await test('host leaves: the host badge moves to the next player', async () => {
  await host.click('[data-testid="leave"]');
  await host.waitForSelector('[data-testid="home"]');
  await guest.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
  assert((await hostName(guest)) === 'Jun', `host is ${await hostName(guest)}`);
  assert((await guest.locator('[data-testid="start"]').count()) === 1, 'Jun now has the start button');
  assert((await third.locator('[data-testid="host-notice"]').count()) === 1, 'others are told');
  await screenshot(guest, 'lobby-host-moved');
});

await test('reload keeps the seat: the room comes back on the same screen', async () => {
  await third.reload();
  await third.waitForSelector('[data-testid="room"]');
  assert((await seatNames(third)).includes('Sora'), 'seat is back');
  assert((await third.locator('[data-testid="seat"].me').getAttribute('data-name')) === 'Sora', 'I am Sora');
  assert((await guest.locator('[data-testid="seat"]').count()) === 2, 'no duplicate seat appeared');
  // ready survives too
  await third.click('[data-testid="ready"]');
  await guest.waitForFunction(() => document.querySelector('[data-testid="seat"][data-name="Sora"]')?.getAttribute('data-ready') === 'true');
  await third.reload();
  await third.waitForSelector('[data-testid="room"]');
  assert((await third.locator('[data-testid="seat"][data-name="Sora"]').getAttribute('data-ready')) === 'true', 'still ready after reload');
});

await test('reload on an invite link of the room I am in resumes instead of re-asking', async () => {
  await third.goto(link);
  await third.waitForSelector('[data-testid="room"]');
  assert((await third.locator('[data-testid="seat"].me').getAttribute('data-name')) === 'Sora', 'resumed as Sora');
});

await test('a seat the server no longer knows ends on the form with a notice, not a stuck banner', async () => {
  const lost = await newPlayer('lost');
  await lost.goto(app.url);
  await lost.fill('[data-testid="name-input"]', 'Ghost');
  await lost.click('[data-testid="create"]');
  await lost.waitForSelector('[data-testid="room"]');
  await lost.evaluate(() => {
    const raw = JSON.parse(sessionStorage.getItem('tot.session'));
    raw.token = 'forged';
    sessionStorage.setItem('tot.session', JSON.stringify(raw));
  });
  await lost.reload();
  await lost.waitForSelector('[data-testid="form-error"]');
  assert((await lost.locator('[data-testid="create"]').count()) === 1, 'form is usable again');
  assert((await lost.locator('.conn-banner').count()) === 0, 'no leftover banner');
  await lost.context().close();
});

await test('no unexpected console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});
await done();
