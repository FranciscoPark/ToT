/**
 * Host ToT for friends on the same network:  npm run host   (or: node server/main.ts after npm run build)
 *   PORT=8080 npm run host   to change the port.
 */
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { startHost } from './app.ts';

const port = Number(process.env.PORT) || 5173;
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
/** The port friends open (npm run dev: Vite's, which proxies /ws here). */
const publicPort = Number(process.env.TOT_PUBLIC_PORT) || port;

/** IPv4 addresses friends on the same Wi-Fi can reach (no loopback, VPN tunnels or VM bridges). */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !name.startsWith('utun') && !name.startsWith('bridge')) out.push(a.address);
    }
  }
  return out;
}

try {
  const lan = lanAddresses();
  const host = await startHost({
    port,
    distDir,
    lanUrls: lan.map((ip) => `http://${ip}:${publicPort}`),
    log: (l) => console.log(new Date().toISOString().slice(11, 19), l),
  });
  console.log('\nToT is hosting.\n');
  console.log(`  This computer:   http://localhost:${publicPort}`);
  for (const ip of lan) console.log(`  Same Wi-Fi:      http://${ip}:${publicPort}`);
  if (lan.length === 0) console.log('  Same Wi-Fi:      (no network address found; are you online?)');
  console.log('\nCreate a room in the browser and send friends the invite link. Rooms live in memory only. Ctrl+C stops the server.\n');
  const stop = () => host.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is busy. Try:  PORT=${port + 1} npm run host`);
  else console.error(err);
  process.exit(1);
}
