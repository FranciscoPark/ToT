/*
 * e2e runner: finds e2e/*.e2e.mjs and runs each as its own Node process, in parallel.
 *   npm run e2e
 * Env: E2E_NO_BUILD=1 skips `npm run build`; E2E_JOBS=n concurrency (default CPU count);
 *      E2E_ONLY=smoke,lobby substring match on file names; E2E_SHARD=i/n (1-based) splits the sorted files.
 * Lanes add e2e/<lane>-*.e2e.mjs files; nothing here needs editing.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const dir = fileURLToPath(new URL('./', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));

let files = readdirSync(dir).filter((f) => f.endsWith('.e2e.mjs')).sort();
const only = (process.env.E2E_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (only.length) files = files.filter((f) => only.some((o) => f.includes(o)));
const shard = /^(\d+)\/(\d+)$/.exec(process.env.E2E_SHARD ?? '');
if (shard) {
  const i = Number(shard[1]);
  const n = Number(shard[2]);
  if (!(n >= 1 && i >= 1 && i <= n)) {
    console.error(`bad E2E_SHARD ${process.env.E2E_SHARD}`);
    process.exit(2);
  }
  files = files.filter((_, k) => (k % n) + 1 === i);
}

if (!files.length) {
  console.log('e2e: no files to run');
  process.exit(0);
}

if (process.env.E2E_NO_BUILD !== '1') {
  const r = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error('e2e: build failed');
    process.exit(1);
  }
}

const jobs = Math.max(1, Math.min(files.length, Number(process.env.E2E_JOBS) || os.cpus().length));
const results = [];

function runFile(f) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [`${dir}${f}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      const ms = Date.now() - t0;
      const ok = code === 0;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${f} (${(ms / 1000).toFixed(1)} s)`);
      if (!ok) console.log(out.trimEnd().replace(/^/gm, '    '));
      results.push({ f, ok });
      resolve();
    });
  });
}

const queue = [...files];
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let f; (f = queue.shift()); ) await runFile(f);
}));

const failed = results.filter((r) => !r.ok);
console.log(`e2e: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
