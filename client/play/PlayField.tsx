import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type GameState, type GarbageBatch, NEXT_COUNT, type TargetMode, suddenDeathStage, COLS, cellsOf, decodeBoard, encodeBoard, ghostOf } from '../../shared/index.ts';
import { navigate } from '../app/router.ts';
import { heldOut, myPlace, resumeKeepsMe } from '../hud/model.ts';
import { blockWhileOpen, isLeaveOpen, onLeaveOpen, RepeatGate } from '../hud/leave.ts';
import { useI18n } from '../i18n/index.ts';
import { loadHandling, TARGET_KEYS } from '../settings/handling.ts';
import { send, store, useStore } from '../store/store.ts';
import { GAME_KEYS, InputHandler, touchCode } from './input.ts';
import { PlayLoop } from './loop.ts';
import { DRAWN_ROWS, drawBoard, drawSlot, type Effect, readPalette, rowsCompletedBy } from './render.ts';
import { isMuted, playSound, refreshSoundPrefs, setMuted, soundsFor, subscribeMuted, unlockAudio } from './sound.ts';
import { setTouchSink } from './touchBus.ts';
import { isTouchUi } from './touchUi.ts';
import './play.css';

export interface PlayFieldProps {
  /** 'versus' plays the round in the store (seed, start time, garbage inbox); 'practice' runs a local solo game. */
  mode: 'versus' | 'practice';
  /** The garbage meter (versus-hud lane), drawn on the board's left edge. */
  meter?: ReactNode;
}

interface PracticeStats {
  lines: number;
  pieces: number;
  ms: number;
}

/** Touch layout: the hold/next slots are drawn a little smaller so the board can be wider; the gap beside the meter. */
const MINI_SCALE = 0.7;
const MINI_SCALE_TOUCH = 0.6;
const TOUCH_GAP_PX = 8;
const EFFECT_MS = { clear: 380, lock: 160 };

/**
 * PLAY LANE: own board. Hold (left), board canvas with ghost (centre), next 5 (right). Runs the engine (shared/engine.ts)
 * every animation frame with nowMs = local time - conn.toLocal(round.startAt); takes garbage from
 * store.drainGarbage(); sends board/attack/dead; publishes store.setLocal({pending, elapsedMs, stage, dead}).
 * Input never waits for the network: a key press steps the engine and redraws in the same event handler.
 */
export function PlayField({ mode, meter }: PlayFieldProps) {
  const { t } = useI18n();
  const round = useStore((s) => s.round);
  const me = useStore((s) => s.me);
  const muted = useSyncExternalStore(subscribeMuted, isMuted, isMuted);
  const [runId, setRunId] = useState(0);
  const [over, setOver] = useState<PracticeStats | null>(null);
  const [out, setOut] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLCanvasElement>(null);
  const holdRef = useRef<HTMLCanvasElement>(null);
  const nextRef = useRef<HTMLCanvasElement>(null);

  // The game restarts when the round (versus) or the run (practice) changes, not on a reconnect or resume.
  const versusKey = mode === 'versus' && round && me ? `${round.round}:${round.seed}:${round.startAt}` : null;
  const runKey = mode === 'practice' ? `practice:${runId}` : versusKey;

  useEffect(() => {
    if (!runKey) return;
    const root = rootRef.current!;
    const boardCanvas = boardRef.current!;
    const holdCanvas = holdRef.current!;
    const nextCanvas = nextRef.current!;
    const board = boardCanvas.getContext('2d')!;
    const hold = holdCanvas.getContext('2d')!;
    const next = nextCanvas.getContext('2d')!;
    refreshSoundPrefs();
    const handling = loadHandling();
    const input = new InputHandler(handling);
    let pal = readPalette();
    const effects: Effect[] = [];

    // Time base: perf-clock instant of elapsed = 0.
    let startPerf: number;
    /** Versus: the perf-clock instant the round's server start maps to, from the wall clock now. */
    let anchorNow: (() => number) | null = null;
    let seed: number;
    let tspinBonus = false;
    let restore: ConstructorParameters<typeof PlayLoop>[0]['restore'];
    const s0 = store.get();
    if (mode === 'practice') {
      const q = Number(new URLSearchParams(location.search).get('seed'));
      seed = Number.isFinite(q) && q > 0 ? q : (Math.random() * 0xffffffff) >>> 0;
      startPerf = performance.now();
    } else {
      const r = s0.round!;
      seed = r.seed;
      tspinBonus = r.settings.tspinBonus;
      anchorNow = () => performance.now() + (store.conn.toLocal(r.startAt) - Date.now());
      startPerf = anchorNow();
      if (r.resumed && s0.ownBoard) {
        const ob = s0.ownBoard;
        const cells = decodeBoard(ob.cells);
        const pending: GarbageBatch[] = ob.pending > 0 ? [{ lines: ob.pending, hole: 0, from: '' }] : [];
        if (cells) restore = { cells, pieces: ob.pieces, hold: ob.hold, pending, nowMs: Math.max(0, performance.now() - startPerf) };
      }
    }

    let garbageIn = 0;
    let stats: PracticeStats = { lines: 0, pieces: 0, ms: 0 };
    const loop = new PlayLoop({
      game: { seed, tspinBonus, softDropFactor: handling.sdf },
      input,
      restore,
      send: mode === 'versus' ? (m) => send(m) : undefined,
      takeGarbage:
        mode === 'versus'
          ? () => {
              const got = store.drainGarbage();
              // Tell the player an attack just arrived (the queue grows before anything rises): a cue and a flash.
              if (got.length > 0) {
                playSound('incoming');
                effects.push({ kind: 'flash', at: performance.now(), ms: 260, strength: 0.12 });
              }
              return got.map((g) => ({ lines: g.lines, hole: g.hole, from: g.from }));
            }
          : undefined,
      onEvents(events, before, after) {
        const now = performance.now();
        for (const name of soundsFor(events)) playSound(name);
        for (const e of events) {
          if (e.t === 'lock') {
            const gh = before.active && ghostOf(before);
            if (gh) {
              if (e.info.lines > 0) effects.push({ kind: 'clear', at: now, ms: EFFECT_MS.clear, rows: rowsCompletedBy(before.matrix, gh) });
              else effects.push({ kind: 'lock', at: now, ms: EFFECT_MS.lock, cells: cellsOf(gh) });
            }
            if (e.info.garbageIn > 0) effects.push({ kind: 'flash', at: now, ms: 220, strength: 0.18 });
            if (e.info.lines >= 4 || e.info.perfectClear) effects.push({ kind: 'flash', at: now, ms: 300, strength: 0.25 });
          }
        }
        for (const e of events) if (e.t === 'lock') garbageIn += e.info.garbageIn;
        root.dataset.garbageIn = String(garbageIn);
        stats = { lines: after.stats.lines, pieces: after.stats.pieces, ms: after.lastMs };
      },
    });

    // The player is not in this round (joined late, or spectating): draw an idle board, take no input.
    const inRound = mode === 'practice' || (s0.round!.players.includes(s0.me?.id ?? '') && !s0.places[s0.me?.id ?? '']);
    let cell = 0;
    let dpr = 1;
    let lastNextKey = '';
    let lastPublished = { pending: -1, stage: -1, dead: false, at: 0 };
    let finished = false;
    let lastBoardPieces = -1;
    let raf = 0;
    /** Out of the round by the server's say (or past the reconnect grace) without topping out: input is ignored and
     * the board is dimmed; the loop keeps running like an idle player's, so letting go again needs no catch-up. */
    let held = false;
    let shownHeld = false;
    const offResume = store.conn.on('resume', (m) => {
      const s = store.get();
      if (mode === 'versus' && s.round && s.me && resumeKeepsMe(m, s.round.round, s.me.id)) held = false;
    });
    root.dataset.held = 'false';

    let touch = isTouchUi();
    const miniOf = (c: number) => Math.max(8, Math.round(c * (touch ? MINI_SCALE_TOUCH : MINI_SCALE)));
    const sizeCanvases = () => {
      touch = isTouchUi();
      const area = areaRef.current!;
      const w = area.clientWidth;
      const h = area.clientHeight;
      let c = Math.max(8, Math.floor(Math.min(h / DRAWN_ROWS, w / COLS)));
      if (touch) {
        // Phones: the board, a hold and a next column (4 minis each) and the gaps (one holds the meter) share the width.
        // The area's own width follows the cell in CSS there, so only the root's width and the height decide.
        const fit = (root.clientWidth - 2 * parseFloat(getComputedStyle(root).paddingLeft || '0') - 2 * TOUCH_GAP_PX) / (COLS + 8 * MINI_SCALE_TOUCH + 1.1);
        c = Math.max(8, Math.floor(Math.min(h / DRAWN_ROWS, fit)));
      }
      if (c === cell && dpr === (window.devicePixelRatio || 1)) return;
      cell = c;
      dpr = window.devicePixelRatio || 1;
      frameRef.current!.style.width = `${cell * COLS}px`;
      frameRef.current!.style.height = `${cell * DRAWN_ROWS}px`;
      frameRef.current!.style.setProperty('--cell', `${cell}px`);
      root.style.setProperty('--pf-cell', `${cell}px`);
      const setup = (cv: HTMLCanvasElement, ctx: CanvasRenderingContext2D, cw: number, ch: number) => {
        cv.width = Math.round(cw * dpr);
        cv.height = Math.round(ch * dpr);
        cv.style.width = `${cw}px`;
        cv.style.height = `${ch}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      setup(boardCanvas, board, cell * COLS, cell * DRAWN_ROWS);
      const mini = miniOf(cell);
      root.style.setProperty('--mini', `${mini}px`);
      setup(holdCanvas, hold, mini * 4, mini * 3);
      setup(nextCanvas, next, mini * 4, mini * 3 * NEXT_COUNT);
      lastNextKey = '';
    };

    const draw = (g: GameState) => {
      const now = performance.now();
      for (let i = effects.length - 1; i >= 0; i--) if (now - effects[i].at >= effects[i].ms) effects.splice(i, 1);
      drawBoard(board, g, cell, pal, effects, now, inRound);
      const key = `${g.hold}${g.holdUsed}${g.queue.slice(0, NEXT_COUNT).join('')}`;
      if (key !== lastNextKey) {
        lastNextKey = key;
        const mini = miniOf(cell);
        drawSlot(hold, g.hold, mini, 4, 3, pal, g.holdUsed);
        next.clearRect(0, 0, mini * 4, mini * 3 * NEXT_COUNT);
        g.queue.slice(0, NEXT_COUNT).forEach((k, i) => {
          next.save();
          next.translate(0, i * mini * 3);
          drawSlot(next, k, mini, 4, 3, pal);
          next.restore();
        });
      }
    };

    const publish = (elapsed: number, force = false) => {
      root.dataset.lines = String(loop.state.stats.lines);
      root.dataset.pieces = String(loop.state.stats.pieces);
      root.dataset.dead = String(loop.dead);
      root.dataset.x = String(loop.state.active?.x ?? -1);
      root.dataset.y = String(loop.state.active?.y ?? -1);
      root.dataset.pending = String(loop.pending);
      root.dataset.sent = String(loop.state.stats.sent);
      root.dataset.received = String(loop.state.stats.received);
      root.dataset.elapsed = String(Math.round(Math.max(0, elapsed)));
      root.dataset.seed = String(seed);
      if (loop.state.stats.pieces !== lastBoardPieces || loop.dead) {
        lastBoardPieces = loop.state.stats.pieces;
        root.dataset.board = encodeBoard(loop.state.matrix);
      }
      if (mode !== 'versus') return;
      const pending = loop.pending;
      const stage = suddenDeathStage(Math.max(0, elapsed));
      const now = performance.now();
      const p = lastPublished;
      if (force || pending !== p.pending || stage !== p.stage || loop.dead !== p.dead || now - p.at > 250) {
        lastPublished = { pending, stage, dead: loop.dead, at: now };
        store.setLocal({ pending, stage, dead: loop.dead, elapsedMs: Math.max(0, Math.round(elapsed)) });
      }
    };

    const frozen = () => mode === 'versus' && store.get().roundEnd !== null;

    const step = (renderToo: boolean) => {
      if (finished) return;
      const elapsed = performance.now() - startPerf;
      const s = store.get();
      held = mode === 'versus' && inRound && !loop.dead && heldOut(held, s, store.conn.now());
      if (held !== shownHeld) {
        shownHeld = held;
        root.dataset.held = String(held);
        input.releaseAll();
        setOut(held);
      }
      // Once the server has counted me out (my place is known) nothing can bring this round back: stop the loop.
      if (inRound && !frozen() && !(held && myPlace(s) !== null)) loop.tick(elapsed);
      else input.poll(elapsed);
      if (renderToo && cell > 0) draw(loop.state);
      publish(elapsed);
      if (loop.dead && !finished) {
        finished = true;
        draw(loop.state);
        publish(elapsed, true);
        input.releaseAll();
        if (mode === 'practice') setOver({ ...stats, ms: Math.round(loop.state.lastMs) });
        else setOut(true);
      }
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      step(true);
    };

    const typing = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };

    // A key aimed at a button of the game-over dialog belongs to that button (Enter activates it; Space stays the hard drop and is not let through).
    const inDialog = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('.play-over');

    const repeats = new RepeatGate();
    const onKeyDown = (e: KeyboardEvent) => {
      // The leave dialog is open: no key plays the board (nor scrolls the page), and Space / Enter press its focused
      // button instead.
      if (isLeaveOpen()) {
        if (input.handles(e.code) && blockWhileOpen(e.code, e.target)) e.preventDefault();
        return;
      }
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Enter' && inDialog(e)) return;
      if (repeats.drop(e.code, e.repeat)) {
        if (input.handles(e.code)) e.preventDefault();
        return;
      }
      unlockAudio();
      if (e.code === 'KeyM' && !e.repeat) {
        setMuted(!isMuted());
        return;
      }
      if (mode === 'practice' && e.code === 'Escape') {
        e.preventDefault();
        navigate({ name: 'home' });
        return;
      }
      // R restarts at any time in practice; Enter only on the game-over panel.
      const restartKey = (e.code === 'KeyR' && !input.handles('KeyR')) || (finished && e.code === 'Enter');
      if (mode === 'practice' && restartKey && !e.repeat) {
        e.preventDefault();
        setOver(null);
        setRunId((n) => n + 1);
        return;
      }
      const ti = (TARGET_KEYS as readonly string[]).indexOf(e.code);
      if (mode === 'versus' && ti >= 0 && !e.repeat && inRound && !held) {
        pickTarget(ti);
        return;
      }
      if (mode === 'versus' && !e.repeat && inRound && !held && (e.code === 'Digit0' || e.code === 'Digit9')) {
        const m: TargetMode = e.code === 'Digit0' ? 'random' : 'retaliate';
        if (store.get().round?.settings.allowedTargeting.includes(m)) send({ t: 'target', mode: m });
        return;
      }
      if (!input.handles(e.code)) return;
      e.preventDefault();
      if (!inRound || finished || held) return;
      input.keyDown(e.code, performance.now() - startPerf);
      step(true); // apply now, not at the next frame
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (isLeaveOpen()) {
        // Held keys were let go on opening; Space's keyup presses the focused dialog button.
        if (input.handles(e.code) && blockWhileOpen(e.code, e.target)) e.preventDefault();
        return;
      }
      input.keyUp(e.code, performance.now() - startPerf);
      if (input.handles(e.code)) {
        e.preventDefault();
        if (inRound && !finished) step(true);
      }
    };
    const onBlur = () => input.releaseAll();
    // Opening the leave dialog lets go of every held key (its keyup may never reach the board); closing it ignores
    // auto-repeats of keys still held from before until they are pressed again.
    const offLeave = onLeaveOpen((open) => (open ? input.releaseAll() : repeats.arm()));

    const pickTarget = (i: number) => {
      const s = store.get();
      if (!s.round || !s.me || !s.round.settings.allowedTargeting.includes('manual')) return;
      const seated = s.room?.players ?? [];
      const rank = new Map(seated.map((p) => [p.id, p.seat]));
      const opponents = s.round.players.filter((id) => id !== s.me!.id).sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      const target = opponents[i];
      if (target) send({ t: 'target', mode: 'manual', player: target });
    };

    // The on-screen buttons (TouchControls) press the same keys through the same input handler.
    setTouchSink({
      press(key) {
        unlockAudio();
        if (!inRound || finished || held) return;
        input.keyDown(touchCode(key), performance.now() - startPerf);
        step(true);
      },
      release(key) {
        if (!input.isHeld(touchCode(key))) return;
        input.keyUp(touchCode(key), performance.now() - startPerf);
        if (inRound && !finished) step(true);
      },
      releaseAll() {
        for (const key of GAME_KEYS) if (input.isHeld(touchCode(key))) input.keyUp(touchCode(key), performance.now() - startPerf);
      },
    });

    // A hidden tab gets no animation frames: keep stepping on a slow timer so locks and boards still go out, and
    // the loop catches up fully on the first frame after the tab returns.
    // Some phones stop performance.now() while the screen is off. Coming back, line the round clock up with the wall
    // clock again (forward only), and the loop catches up on its next frame as it always does.
    const onVisible = () => {
      if (document.hidden || !anchorNow) return;
      startPerf = Math.min(startPerf, anchorNow());
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => document.hidden && step(false), 250);
    const ro = new ResizeObserver(() => {
      sizeCanvases();
      draw(loop.state);
    });
    ro.observe(areaRef.current!);
    const onTheme = () => (pal = readPalette());
    const mo = new MutationObserver(onTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    sizeCanvases();
    setOut(false);
    raf = requestAnimationFrame(frame);
    return () => {
      finished = true;
      cancelAnimationFrame(raf);
      clearInterval(timer);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      offLeave();
      document.removeEventListener('visibilitychange', onVisible);
      setTouchSink(null);
      offResume();
      if (mode === 'versus') store.setLocal({ pending: 0, dead: false });
    };
  }, [runKey, mode]);

  const secs = over ? Math.floor(over.ms / 1000) : 0;
  return (
    <div className="playfield" data-testid="playfield" data-mode={mode} ref={rootRef}>
      <aside className="playfield-side playfield-hold">
        <h2 className="label playfield-label">{t('play.hold')}</h2>
        <canvas ref={holdRef} className="slot-canvas" aria-label={t('play.hold')} />
        <button type="button" className="play-mute" aria-pressed={!muted} title={muted ? t('play.soundOn') : t('play.soundOff')} onClick={() => setMuted(!muted)}>
          <svg className="play-mute-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            <path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
            {muted ? <path d="M11 5l4 6M15 5l-4 6" stroke="currentColor" strokeWidth="1.5" fill="none" /> : <path d="M11.5 5.5a3.5 3.5 0 0 1 0 5" stroke="currentColor" strokeWidth="1.5" fill="none" />}
          </svg>
          <span>{t('play.sound')}</span>
        </button>
      </aside>
      <div className="playfield-board" ref={areaRef}>
        <div className="board-frame" ref={frameRef}>
          <div className="board-meter">{meter}</div>
          <canvas ref={boardRef} className="board-canvas" data-testid="board-canvas" aria-label={t('play.board')} />
          {out && mode === 'versus' && <div className="play-out">{t('play.out')}</div>}
          {over && (
            <div className="play-over" role="dialog" aria-label={t('play.over')} data-testid="practice-over">
              <h2>{t('play.over')}</h2>
              <dl>
                <dt>{t('play.lines')}</dt>
                <dd>{over.lines}</dd>
                <dt>{t('play.pieces')}</dt>
                <dd>{over.pieces}</dd>
                <dt>{t('play.time')}</dt>
                <dd>{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`}</dd>
              </dl>
              <div className="play-over-actions">
                <button type="button" autoFocus onClick={() => (setOver(null), setRunId((n) => n + 1))}>
                  {t('play.restart')}
                </button>
                <button type="button" onClick={() => navigate({ name: 'home' })}>
                  {t('play.home')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <aside className="playfield-side playfield-next">
        <h2 className="label playfield-label">{t('play.next')}</h2>
        <canvas ref={nextRef} className="slot-canvas" aria-label={t('play.next')} />
      </aside>
    </div>
  );
}
