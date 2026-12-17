// Performance of the versus screen in its heaviest state: own board played with real key presses, 5 opponents whose
// boards change several times a second, garbage hits, target arrows, mode switch and overlays; normal and 4x CPU
// throttle. Prints frame-time percentiles, long tasks, dropped frames, key-to-pixel latency and heap growth.
//   PERF_SECONDS=300 PERF_ONLY=1x,4x node e2e/perf-game-screen.e2e.mjs   (the 5 minute run; default is 10 s per profile)
// Run alone for clean numbers: the e2e runner starts other files in parallel, which loads the CPU.
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { assert, done, launchBrowser, onExit, test } from './lib.mjs';

const SECONDS = Number(process.env.PERF_SECONDS) || 10;
const ONLY = (process.env.PERF_ONLY ?? 'own,1x,4x').split(',');
const root = new URL('../', import.meta.url).pathname;
const out = mkdtempSync(path.join(os.tmpdir(), 'tot-perf-'));
await build({ root, logLevel: 'error', build: { outDir: out, emptyOutDir: true, rollupOptions: { input: `${root}client/hud/preview/index.html` } } });
const server = http.createServer((req, res) => {
  const file = path.join(out, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(out) || !existsSync(file) || file.endsWith('/')) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
onExit(() => server.close());
const url = `http://127.0.0.1:${server.address().port}/client/hud/preview/index.html`;
const browser = await launchBrowser();
onExit(() => browser.close());

async function metrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'KeyZ', 'ArrowDown', 'Space', 'KeyC'];
const results = [];

async function profile(name, cpu, viewport = { width: 1280, height: 720 }, players = 6, boardHz = 6) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(url);
  await page.waitForSelector('[data-testid="top-bar"]');
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.locator('body').click();
  // Calibration: the same fixed loop, so the table shows the throttle really slowed this page.
  const calib = await page.evaluate(() => {
    const t = performance.now();
    let x = 0;
    for (let i = 0; i < 2e7; i++) x += i % 7;
    return performance.now() - t + x * 0;
  });
  await page.evaluate((o) => (window.__stress = window.__hud.stress(o)), { players, boardHz, garbageEveryS: 2, roundS: 12 });
  await page.waitForTimeout(2100); // the page drops measurements from its first 2 s (start-up)
  await cdp.send('Performance.enable');
  const m0 = await metrics(cdp);
  const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) {
    await page.keyboard.press(KEYS[(Math.random() * KEYS.length) | 0], { delay: 8 });
    await page.waitForTimeout(40 + Math.random() * 60);
  }
  const m1 = await metrics(cdp);
  const rep = await page.evaluate(() => window.__stress.stop());
  const secs = (m1.Timestamp - m0.Timestamp) || 1;
  rep.busy = {
    taskPct: ((m1.TaskDuration - m0.TaskDuration) / secs) * 100,
    scriptPct: ((m1.ScriptDuration - m0.ScriptDuration) / secs) * 100,
    layoutPct: ((m1.LayoutDuration - m0.LayoutDuration) / secs) * 100,
    stylePct: ((m1.RecalcStyleDuration - m0.RecalcStyleDuration) / secs) * 100,
    layoutsPerSec: (m1.LayoutCount - m0.LayoutCount) / secs,
    stylesPerSec: (m1.RecalcStyleCount - m0.RecalcStyleCount) / secs,
    nodes: m1.Nodes,
  };
  assert(problems.length === 0, problems.join('; '));
  await ctx.close();
  results.push({ name, cpu, calib, ...rep });
}

await test(`perf: ${SECONDS}s per profile (${ONLY.join(', ')})`, async () => {
  if (ONLY.includes('own')) await profile('own board only', 1, undefined, 2, 0);
  if (ONLY.includes('1x')) await profile('1280x720 6p 1x', 1);
  if (ONLY.includes('4x')) await profile('1280x720 6p 4x', 4);
});

const f = (n) => n.toFixed(1);
console.log('\n profile              frames  avg   p95   p99   max  dropped(>25ms)  longtasks(n/total/max)  key->pixel avg/p95/max  heap MB first->max->last  calib ms');
for (const r of results) {
  console.log(
    ` ${r.name.padEnd(20)} ${String(r.frames).padStart(6)} ${f(r.frameMs.avg).padStart(5)} ${f(r.frameMs.p95).padStart(5)} ${f(r.frameMs.p99).padStart(5)} ${f(r.frameMs.max).padStart(5)} ${String(r.dropped).padStart(8)} ${`${r.longTasks.count}/${f(r.longTasks.totalMs)}/${f(r.longTasks.maxMs)}`.padStart(24)} ${`${f(r.keyToPixelMs.avg)}/${f(r.keyToPixelMs.p95)}/${f(r.keyToPixelMs.max)} (n=${r.keyToPixelMs.n})`.padStart(26)}  ${f(r.heapMB[0])}->${f(Math.max(...r.heapMB))}->${f(r.heapMB.at(-1))}  ${f(r.calib)}`,
  );
}

for (const r of results) if (r.longTaskAt.length) console.log(` long tasks ${r.name}: ${r.longTaskAt.join(' ')}`);
console.log('\n profile              main-thread busy%  script%  layout%  style%  layouts/s  style recalcs/s  DOM nodes  DOM mutations/s');
for (const r of results) {
  const b = r.busy;
  console.log(` ${r.name.padEnd(20)} ${f(b.taskPct).padStart(15)} ${f(b.scriptPct).padStart(8)} ${f(b.layoutPct).padStart(8)} ${f(b.stylePct).padStart(7)} ${f(b.layoutsPerSec).padStart(10)} ${f(b.stylesPerSec).padStart(15)} ${String(b.nodes).padStart(10)} ${f(r.mutationsPerSec).padStart(15)}`);
}

// Loose limits: this has to pass on slow CI machines. The numbers above are the real report.
await test('own-board input stays responsive while opponents update', async () => {
  for (const r of results) {
    const lim = r.cpu > 1 ? 400 : 150;
    assert(r.keyToPixelMs.n > 10, 'no key samples');
    assert(r.keyToPixelMs.p95 < lim, `${r.name}: key-to-pixel p95 ${f(r.keyToPixelMs.p95)} ms >= ${lim}`);
    assert(r.longTasks.maxMs < (r.cpu > 1 ? 1000 : 400), `${r.name}: long task ${f(r.longTasks.maxMs)} ms`);
  }
});
await done();
