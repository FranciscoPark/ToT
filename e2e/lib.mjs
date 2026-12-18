/*
 * Shared helpers for every e2e/*.e2e.mjs file. Each file starts its own server (free port), so files never share
 * rooms or ports and can run in parallel. The client must already be built (npm run build); run.mjs does that.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startHost } from '../server/app.ts';
import { launchChrome } from './chrome.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));

/** Start the game server on a free port serving dist/ (or $E2E_DIST). Returns {url, port, host, close}. */
export async function startApp() {
  const host = await startHost({ port: 0, distDir: process.env.E2E_DIST ?? `${ROOT}dist`, log: () => {} });
  return { url: `http://localhost:${host.port}`, port: host.port, host, close: () => host.close() };
}

/** Launch headless Google Chrome (native arm64 under Rosetta). */
export function launchBrowser() {
  return launchChrome(chromium);
}

/** Save ./screenshots/<name>.png. */
export async function screenshot(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  const file = `${SHOTS}${name}.png`;
  await page.screenshot({ path: file });
  return file;
}

export function assert(cond, msg) {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

/**
 * Run a named step; on failure print it and exit non-zero (after cleanup hooks registered with onExit).
 * Usage: await test('home shows', async () => { ... });
 */
const cleanups = [];
export function onExit(fn) {
  cleanups.push(fn);
}
export async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`  ok   ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    console.error(`  FAIL ${name}\n${e?.stack ?? e}`);
    for (const c of cleanups.splice(0).reverse()) await Promise.resolve(c()).catch(() => {});
    process.exit(1);
  }
}
/** Run cleanups and exit 0; call at the end of a file. */
export async function done() {
  for (const c of cleanups.splice(0).reverse()) await Promise.resolve(c()).catch(() => {});
  process.exit(0);
}
