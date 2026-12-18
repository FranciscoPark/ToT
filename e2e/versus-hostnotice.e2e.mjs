// The host drops during a round: everyone left is told on the game screen. The new host gets their own wording
// ("you are the host now"), the others get the new host's name. Nobody is told on the first view after joining.
import { assert, done, screenshot, test } from './lib.mjs';
import { createRoom, cutSocket, joinRoom, readyAndStart, setWins, setup, waitPlaying } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();

await test('host closes the tab mid-round: the game screen tells the new host and the others, differently', async () => {
  const ps = [];
  for (const n of ['Host', 'Second', 'Third']) ps.push(await newPlayer(n));
  const [h, second, third] = ps;
  const code = await createRoom(h, app);
  for (const p of [second, third]) await joinRoom(p, app, code);
  await h.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
  await setWins(h, 1);
  await readyAndStart(h, ps);
  for (const p of ps) await waitPlaying(p);
  for (const p of ps) assert((await p.page.locator('[data-testid="host-notice"]').count()) === 0, `${p.name}: no notice yet`);
  await h.context.close();
  const sel = '[data-testid="host-notice"]';
  await Promise.all([second, third].map((p) => p.page.waitForSelector(sel, { timeout: 20000 })));
  const mine = await second.page.locator(sel).innerText();
  const theirs = await third.page.locator(sel).innerText();
  assert((await second.page.locator(sel).getAttribute('data-self')) === 'true', 'the new host sees the self wording');
  assert(/내가 방장|You are the host/.test(mine), `new host text: ${mine}`);
  assert(/Second/.test(theirs) && !/내가|You are/.test(theirs), `others text: ${theirs}`);
  assert((await third.page.locator('[data-testid="playfield"]').count()) === 1, 'still on the game screen');
  await screenshot(third.page, 'host-notice-game');
  // Gone again by itself.
  await third.page.waitForSelector(sel, { state: 'detached', timeout: 8000 });
});

await test('the notice goes away when the store clears it (resume inside the 4 s), and does not come back', async () => {
  const ps = [];
  for (const n of ['Hh', 'Ss', 'Tt']) ps.push(await newPlayer(n));
  const code = await createRoom(ps[0], app);
  for (const p of ps.slice(1)) await joinRoom(p, app, code);
  await ps[0].page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 3);
  await ps[0].page.click('[data-testid="leave"]');
  const sel = '[data-testid="host-notice"]';
  await ps[2].page.waitForSelector(sel);
  await cutSocket(ps[2]); // the reconnect brings a welcome, which clears hostChange
  await ps[2].page.waitForSelector(sel, { state: 'detached', timeout: 3000 });
  await ps[2].page.waitForTimeout(4500);
  assert((await ps[2].page.locator(sel).count()) === 0, 'stays gone');
});

await test("no console or page errors", async () => {
  assert(problems.length === 0, problems.join("\n"));
});

await done();
