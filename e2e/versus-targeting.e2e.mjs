// Targeting: manual keys 1-5 pick opponents in seat order, retaliate follows the last attacker, and with two left
// the target is automatic. Read from the HUD: [data-target] on my page, [data-targets-me] on the others'.
import { assert, done, screenshot, test } from './lib.mjs';
import { Bot, createRoom, dieFast, joinRoom, readyAndStart, searchAttack, setup, waitDs, waitPlaying } from './versus-helpers.mjs';

const { app, problems, newPlayer } = await setup();
const names = ['Aa', 'Bb', 'Cc', 'Dd'];
const ps = [];
for (const n of names) ps.push(await newPlayer(n));
const [a, b, c, d] = ps;
const code = await createRoom(a, app);
for (const p of ps.slice(1)) await joinRoom(p, app, code);
await a.page.waitForFunction(() => document.querySelectorAll('[data-testid="seat"]').length === 4);
await readyAndStart(a, ps);
for (const p of ps) await waitPlaying(p);

const card = (p, name) => p.page.locator(`[data-testid="opp-${name}"]`);
const targetOf = async (p) => {
  const out = [];
  for (const n of names) if (n !== p.name && (await card(p, n).getAttribute('data-target')) === 'true') out.push(n);
  return out;
};
const waitTarget = (p, want, timeout = 5000) =>
  p.page.waitForFunction(
    ([w, all, me]) => all.filter((n) => n !== me && document.querySelector(`[data-testid="opp-${n}"]`)?.dataset.target === 'true').join() === w,
    [want, names, p.name],
    { timeout },
  );

await test('manual keys pick opponents in seat order (not counting myself)', async () => {
  await a.page.keyboard.press('Digit2'); // Aa's opponents by seat: Bb, Cc, Dd -> 2 = Cc
  await waitTarget(a, 'Cc');
  assert((await card(c, 'Aa').getAttribute('data-targets-me')) === 'true', 'Cc sees an arrow from Aa');
  await a.page.keyboard.press('Digit3');
  await waitTarget(a, 'Dd');
  await c.page.keyboard.press('Digit1'); // Cc's opponents: Aa, Bb, Dd -> 1 = Aa
  await waitTarget(c, 'Aa');
  await screenshot(a.page, 'versus-target-manual');
});

await test('retaliate targets whoever attacked me last', async () => {
  await a.page.keyboard.press('Digit9'); // retaliate
  // Cc (manual -> Aa) sends Aa an attack with real key presses.
  const bot = await Bot.attach(c);
  const plan = searchAttack(bot.g, 1, { maxDepth: 8 });
  assert(plan, 'plan');
  await bot.playPath(plan.path);
  await waitDs(a, 'pending', (v) => Number(v) > 0, 6000);
  await waitTarget(a, 'Cc');
  assert((await a.page.locator('[data-testid="mode-switch"] [data-mode="retaliate"]').getAttribute('aria-pressed')) === 'true', 'mode shown');
  await screenshot(a.page, 'versus-target-retaliate');
});

await test('with two left the target is automatic, whatever the mode', async () => {
  await a.page.keyboard.press('Digit3'); // manual -> Dd
  await waitTarget(a, 'Dd');
  await dieFast(b);
  await dieFast(d);
  await waitTarget(a, 'Cc', 8000); // only Cc is left: Aa targets Cc although the manual pick was Dd
  await waitTarget(c, 'Aa', 8000);
  assert((await targetOf(a)).join() === 'Cc', 'one target');
  await screenshot(a.page, 'versus-target-auto');
});

await test('no console or page errors', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await done();
