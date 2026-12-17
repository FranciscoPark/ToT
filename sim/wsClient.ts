import { WebSocket } from 'ws';
import type { Transport } from '../shared/index.ts';

/** A `ws` client socket as a Transport that Connection can wait on (`onOpen`), for bots that talk to a real server. */
export function wsClientTransport(url: string): Transport & { onOpen(cb: () => void): void } {
  const ws = new WebSocket(url);
  const closeCbs: (() => void)[] = [];
  let closed = false;
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const cb of closeCbs) cb();
  };
  ws.on('close', fireClose);
  ws.on('error', fireClose);
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(d) {
      if (ws.readyState === WebSocket.OPEN) ws.send(d);
    },
    close() {
      ws.terminate();
      fireClose();
    },
    onMessage(cb) {
      ws.on('message', (data, isBinary) => {
        if (!isBinary) cb(data.toString());
      });
    },
    onClose(cb) {
      closeCbs.push(cb);
    },
    onOpen(cb) {
      ws.on('open', cb);
    },
  };
}
