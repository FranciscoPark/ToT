/**
 * Host ToT for friends on the same network:  npm run host   (or: node server/main.ts after npm run build)
 *   npm run host -- --port 8080   to change the port (or set the PORT environment variable).
 */
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { startHost } from './app.ts';
import { pickLanAddresses } from './lan.ts';

/** `--port 8080` (works the same in every shell: npm run host -- --port 8080) beats the PORT environment variable. */
function portFromArgs(): number | null {
  const args = process.argv.slice(2);
  const i = args.findIndex((a) => a === '--port' || a === '-p' || a.startsWith('--port='));
  if (i < 0) return null;
  const raw = args[i].includes('=') ? args[i].split('=')[1] : args[i + 1];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    console.error(`Bad port "${raw}". Use a number from 1 to 65535, for example:  npm run host -- --port 8080`);
    process.exit(1);
  }
  return n;
}
const port = portFromArgs() ?? (Number(process.env.PORT) || 5173);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
/** The port friends open (npm run dev: Vite's, which proxies /ws here). */
const publicPort = Number(process.env.TOT_PUBLIC_PORT) || port;

try {
  const lan = pickLanAddresses(networkInterfaces());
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
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is busy. Try another port:  npm run host -- --port ${port + 1}`);
  else console.error(err);
  process.exit(1);
}
