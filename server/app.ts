import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { MAX_MESSAGE_BYTES, type Transport, WS_PATH } from '../shared/index.ts';
import { Hub } from './hub.ts';
import { createRoomService } from './rooms/index.ts';

export interface HostOptions {
  port?: number;
  /** Interface to listen on; default all (friends on the same network can join). */
  host?: string;
  /** Built client to serve; only /ws is served when it does not exist (development: Vite serves the client). */
  distDir?: string;
  lanUrls?: string[];
  log?: (line: string) => void;
}

export interface Host {
  port: number;
  server: Server;
  hub: Hub;
  close(): Promise<void>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/** A `ws` socket as a Transport. */
export function wsTransport(ws: WebSocket): Transport {
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(d) {
      if (ws.readyState === WebSocket.OPEN) ws.send(d);
    },
    close() {
      ws.terminate();
    },
    onMessage(cb) {
      ws.on('message', (data, isBinary) => {
        if (!isBinary) cb(data.toString());
      });
    },
    onClose(cb) {
      ws.once('close', cb);
    },
  };
}

async function serveStatic(distDir: string, req: IncomingMessage, res: ServerResponse) {
  const root = resolve(distDir);
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  } catch {
    res.writeHead(400).end(); // malformed %-escape: not a crash
    return;
  }
  if (path.includes('\0')) {
    res.writeHead(400).end();
    return;
  }
  let file = normalize(join(root, path));
  if (!file.startsWith(root + sep) && file !== root) {
    res.writeHead(403).end();
    return;
  }
  const st = statSync(file, { throwIfNoEntry: false });
  // Client routes (/r/ABCD, /practice) get the app shell.
  if (!st || st.isDirectory()) file = join(root, 'index.html');
  try {
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found. Run npm run build first.');
  }
}

/** Start the HTTP + WebSocket host. */
export async function startHost(opts: HostOptions = {}): Promise<Host> {
  const log = opts.log ?? (() => {});
  const hasDist = !!opts.distDir && !!statSync(join(opts.distDir, 'index.html'), { throwIfNoEntry: false });
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (hasDist) void serveStatic(opts.distDir!, req, res);
    else res.writeHead(404, { 'content-type': 'text/plain' }).end('ToT game server: no built client here (use npm run dev, or npm run build first).');
  });
  let hub!: Hub;
  hub = new Hub({ rooms: createRoomService(() => hub, log), lanUrls: opts.lanUrls, log });
  const wss = new WebSocketServer({ server, path: WS_PATH, maxPayload: MAX_MESSAGE_BYTES * 2 });
  wss.on('connection', (ws) => hub.connect(wsTransport(ws)));
  // ws re-emits the http server's errors (port busy) here; startHost's promise below reports them, so don't crash on it.
  wss.on('error', () => {});
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(opts.port ?? 0, opts.host ?? '0.0.0.0', () => ok());
  });
  const port = (server.address() as AddressInfo).port;
  log(`listening on ${port}`);
  return {
    port,
    server,
    hub,
    close: () =>
      new Promise<void>((ok) => {
        hub.stop();
        for (const c of wss.clients) c.terminate();
        wss.close();
        server.close(() => ok());
      }),
  };
}
