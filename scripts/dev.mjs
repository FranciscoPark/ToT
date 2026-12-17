/**
 * npm run dev: the game server (restarts on change) and the Vite dev server together.
 * Open http://localhost:5173 (Vite proxies /ws to the game server on 5174).
 */
import { spawn } from 'node:child_process';

const serverPort = process.env.TOT_SERVER_PORT || '5174';
const clientPort = process.env.PORT || '5173';
const env = { ...process.env, TOT_SERVER_PORT: serverPort };
const children = [
  spawn(process.execPath, ['--watch', 'server/main.ts'], { stdio: 'inherit', env: { ...env, PORT: serverPort, TOT_PUBLIC_PORT: clientPort } }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', clientPort, '--strictPort'], { stdio: 'inherit', env }),
];
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', (code) => code && stop());
