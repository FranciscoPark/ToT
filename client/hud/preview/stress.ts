import { COLS, VISIBLE_ROWS, encodeBoard, type ServerMsg } from '../../../shared/index.ts';
import type { Store } from '../../store/store.ts';
import { applyScenario, emitTo, scenario } from './fixtures.ts';

/*
 * Load generator and meters for the perf e2e (e2e/perf-*.e2e.mjs), run inside the preview page: opponents' boards
 * change at a high rate, garbage arrives, rounds restart, while the page measures frame times, long tasks and
 * key-to-pixel latency. Nothing here ships in the app build.
 */

export interface StressOptions {
  players: number;
  /** Board updates per second per opponent. */
  boardHz: number;
  /** Seconds between garbage hits on me. */
  garbageEveryS: number;
  /** Seconds between new rounds (the own game would top out under random keys). */
  roundS: number;
}

export interface PerfReport {
  seconds: number;
  frames: number;
  frameMs: { avg: number; p95: number; p99: number; max: number };
  dropped: number;
  longTasks: { count: number; totalMs: number; maxMs: number };
  keyToPixelMs: { n: number; avg: number; p95: number; max: number };
  boardMsgs: number;
  /** DOM mutation records per second (a proxy for how much the UI re-renders). */
  mutationsPerSec: number;
  heapMB: number[];
  longTaskAt: string[];
}

/** Measurements before this many ms are dropped (page start-up and the first round setup). */
const WARMUP_MS = 2000;
const pct = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((a.length * p) / 100))] : 0);
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function randomBoard(rows: number): string {
  const cells = new Array<number>(COLS * VISIBLE_ROWS).fill(0);
  const hole = (Math.random() * COLS) | 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < COLS; x++) if (x !== hole && Math.random() < 0.9) cells[y * COLS + x] = 1 + ((Math.random() * 7) | 0);
  return encodeBoard(cells);
}

export function startStress(store: Store, o: StressOptions): { stop(): PerfReport } {
  const t0 = performance.now();
  const ids = Array.from({ length: o.players - 1 }, (_, i) => `p${i + 2}`);
  let round = 0;
  const newRound = () => {
    round++;
    applyScenario(store, scenario({ players: o.players, elapsedMs: 0, seed: 1000 + round, now: Date.now(), pending: 0, targets: Object.fromEntries([['p1', 'p2'], ...ids.map((id) => [id, 'p1'])]) }));
  };
  newRound();

  let boardMsgs = 0;
  const timers: number[] = [];
  if (o.boardHz > 0) ids.forEach((id, i) => {
    let rows = 3 + i;
    timers.push(
      window.setInterval(() => {
        rows = Math.max(1, Math.min(18, rows + (Math.random() < 0.55 ? 1 : -2)));
        emitTo(store, { t: 'board', from: id, cells: randomBoard(rows), pending: (Math.random() * 12) | 0 } as ServerMsg);
        boardMsgs++;
      }, 1000 / o.boardHz),
    );
  });
  let gid = 0;
  timers.push(
    window.setInterval(() => emitTo(store, { t: 'garbage', id: ++gid, lines: 1 + ((Math.random() * 4) | 0), hole: (Math.random() * COLS) | 0, from: 'p2' }), o.garbageEveryS * 1000),
    window.setInterval(newRound, o.roundS * 1000),
  );

  // Meters.
  const frames: number[] = [];
  let last = performance.now();
  let raf = 0;
  const warm = () => performance.now() - t0 > WARMUP_MS;
  const loop = (t: number) => {
    if (warm()) frames.push(t - last);
    last = t;
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const lt: number[] = [];
  const ltAt: string[] = [];
  const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => warm() && (lt.push(e.duration), ltAt.push(`${((e.startTime - t0) / 1000).toFixed(1)}s:${Math.round(e.duration)}ms`))));
  try {
    po.observe({ entryTypes: ['longtask'] });
  } catch {
    /* unsupported */
  }
  let mutations = 0;
  const mo = new MutationObserver((r) => warm() && (mutations += r.length));
  mo.observe(document.getElementById('root')!, { subtree: true, childList: true, attributes: true, characterData: true });
  const keys: number[] = [];
  const onKey = (e: KeyboardEvent) => {
    const at = e.timeStamp;
    requestAnimationFrame(() => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => warm() && keys.push(performance.now() - at); // after the frame's rendering opportunity
      ch.port2.postMessage(0);
    });
  };
  window.addEventListener('keydown', onKey, true);
  const heap: number[] = [];
  const mem = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
  heap.push(mem() / 1048576);
  timers.push(window.setInterval(() => heap.push(mem() / 1048576), 30_000));

  return {
    stop() {
      timers.forEach(clearInterval);
      cancelAnimationFrame(raf);
      po.disconnect();
      mo.disconnect();
      window.removeEventListener('keydown', onKey, true);
      heap.push(mem() / 1048576);
      const f = frames;
      return {
        seconds: (performance.now() - t0 - WARMUP_MS) / 1000,
        frames: f.length,
        frameMs: { avg: avg(f), p95: pct(f, 95), p99: pct(f, 99), max: Math.max(0, ...f) },
        dropped: f.filter((d) => d > 25).length,
        longTasks: { count: lt.length, totalMs: lt.reduce((a, b) => a + b, 0), maxMs: Math.max(0, ...lt) },
        keyToPixelMs: { n: keys.length, avg: avg(keys), p95: pct(keys, 95), max: Math.max(0, ...keys) },
        boardMsgs,
        mutationsPerSec: mutations / Math.max(1, (performance.now() - t0 - WARMUP_MS) / 1000),
        heapMB: heap,
        longTaskAt: ltAt,
      };
    },
  };
}
