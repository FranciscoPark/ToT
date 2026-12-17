import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHost, type Host } from '../app.ts';

describe('static file serving', () => {
  let host: Host;
  let base: string;
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tot-dist-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>x</title>');
    host = await startHost({ port: 0, distDir: dir, log: () => {} });
    base = `http://127.0.0.1:${host.port}`;
  });
  afterAll(() => host.close());

  it('serves the app shell for client routes', async () => {
    const r = await fetch(`${base}/r/ABCD`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>x</title>');
  });
  it('a malformed % escape is a 400, and the server keeps answering', async () => {
    const r = await fetch(`${base}/%E0%A4%A`);
    expect(r.status).toBe(400);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });
  it('does not leave the dist folder', async () => {
    const r = await fetch(`${base}/..%2f..%2fpackage.json`);
    expect([200, 403]).toContain(r.status);
    expect(await r.text()).not.toContain('"name": "tot"');
  });
});

describe('port already in use', () => {
  it('startHost rejects with EADDRINUSE instead of crashing the process', async () => {
    const first = await startHost({ port: 0, log: () => {} });
    await expect(startHost({ port: first.port, log: () => {} })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await first.close();
  });
});
