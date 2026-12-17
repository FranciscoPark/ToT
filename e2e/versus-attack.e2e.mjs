// Attack and garbage between two players, with real key presses: a clear raises the other side's pending meter, the
// garbage rises on that player's next lock that clears nothing, and a clearing lock cancels queued garbage instead.
import { assert, done, screenshot, test } from './lib.mjs';
import { Bot, createRoom, ds, dsNum, joinRoom, readyAndStart, expand, searchAttack, setup, waitDs, waitPlaying } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const a = await newPlayer('Atk');
const b = await newPlayer('Def');
const code = await createRoom(a, app);
await joinRoom(b, app, code);
await a.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 2);
await readyAndStart(a, [a, b]);
await waitPlaying(a);
await waitPlaying(b);

const botA = await Bot.attach(a);
const botB = await Bot.attach(b);

// Def prepares a board where its next piece clears lines with an attack of at least 1 (its gravity is 1 s/row, the
// first piece needs ~20 s to land on its own, so nothing lands by accident). Atk then sends garbage.
const plan = searchAttack(botB.g, 1, { maxDepth: 7 });
assert(plan, 'Def: no plan with an attack of 1');
const prep = plan.path.slice(0, -1);
const finisher = plan.path[plan.path.length - 1];

await test('clearing lines raises the other player\'s pending meter', async () => {
  await botB.playPath(prep);
  const mine = searchAttack(botA.g, 2, { maxDepth: 8 });
  assert(mine, 'Atk: no plan with an attack of 2');
  await botA.playPath(mine.path);
  const sent = await dsNum(a, 'sent');
  assert(sent >= 2, `Atk sent ${sent}`);
  await waitDs(b, 'pending', (v) => Number(v) > 0, 6000);
  assert((await dsNum(b, 'pending')) === sent, `Def pending ${await ds(b, 'pending')} equals Atk sent ${sent}`);
  assert((await b.page.locator('[data-testid="garbage-meter"]').getAttribute('aria-valuenow')) === String(sent), 'meter shows it');
  await screenshot(b.page, 'versus-attack-pending');
});

await test('a clearing lock cancels queued garbage; nothing rises', async () => {
  const before = await dsNum(b, 'pending');
  await botB.playPiece(finisher);
  const after = await dsNum(b, 'pending');
  assert(after < before, `pending ${before} -> ${after}`);
  assert((await dsNum(b, 'garbageIn')) === 0, 'no garbage rose');
});

await test('garbage rises on the next lock that clears nothing', async () => {
  if ((await dsNum(b, 'pending')) === 0) {
    const more = searchAttack(botA.g, 1, { maxDepth: 8 });
    assert(more, 'Atk: no further plan');
    await botA.playPath(more.path);
    await waitDs(b, 'pending', (v) => Number(v) > 0, 6000);
  }
  const queued = await dsNum(b, 'pending');
  const received = await dsNum(b, 'received');
  const quiet = expand(botB.g).find((c) => c.info.lines === 0);
  assert(quiet, 'Def: no placement without a clear');
  await botB.playPiece(quiet.moves).catch(() => {}); // the simulation stops matching once garbage rises; the page is what we read
  await waitDs(b, 'garbageIn', (v) => Number(v) > 0, 4000);
  assert((await dsNum(b, 'garbageIn')) === Math.min(queued, 8), `garbage in ${await ds(b, 'garbageIn')}, queued ${queued}`);
  assert((await dsNum(b, 'pending')) === Math.max(0, queued - 8), 'queue drained up to the 8-line cap');
  assert((await dsNum(b, 'received')) === received, 'locking does not change what was received');
  await screenshot(b.page, 'versus-attack-garbage');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
