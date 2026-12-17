import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/*
 * The browser client. In development the WebSocket goes through Vite's proxy to the game server on
 * TOT_SERVER_PORT (npm run dev starts both); in production the game server serves dist/ itself.
 */
const serverPort = Number(process.env.TOT_SERVER_PORT) || 5174;

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: { '/ws': { target: `ws://localhost:${serverPort}`, ws: true } },
  },
  test: {
    include: ['shared/**/*.test.ts', 'server/**/*.test.ts', 'client/**/*.test.ts', 'sim/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
} as any);
