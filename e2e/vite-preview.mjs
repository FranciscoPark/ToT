// Vite dev server for the e2e files that load the HUD preview page (client/hud/preview).
// Each server gets its own dependency cache. With the shared node_modules/.vite, several e2e files starting at once
// on a cold cache raced to pre-bundle React into the same folder, and the page then never rendered (seen on a
// fresh clone with many CPU cores: hud-* timed out waiting for the top bar).
import { createServer } from 'vite';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function createPreviewServer(config) {
  const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'tot-vite-'));
  const server = await createServer({ ...config, cacheDir });
  const close = server.close.bind(server);
  server.close = async () => {
    await close();
    rmSync(cacheDir, { recursive: true, force: true });
  };
  return server;
}
