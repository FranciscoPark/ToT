import {
  type ClientMsg,
  createGame,
  encodeBoard,
  type GameEvent,
  type GameOptions,
  type GameState,
  type GarbageBatch,
  pendingLines,
  receiveGarbage,
  restoreGame,
  step,
  suddenDeathStage,
} from '../../shared/index.ts';
import type { InputHandler } from './input.ts';

/*
 * The own-board game loop, without a DOM: tick(nowMs) takes the input due, queued garbage, and steps the shared
 * engine to `nowMs` (ms since the round start). A tick after a long pause (background tab, a slow frame) walks the
 * engine forward in CATCHUP_MS slices first, so gravity and lock delay play out in the right order and the game
 * catches up instead of freezing. Network messages leave through `sink` only on lock / top-out, never on a key press.
 */

/** Longest span the engine is stepped in one go while catching up. */
export const CATCHUP_MS = 50;

export type SinkMsg = Extract<ClientMsg, { t: 'board' | 'attack' | 'dead' }>;

export interface PlayLoopOptions {
  game: GameOptions;
  input: InputHandler;
  /** Outgoing messages (versus). Practice passes nothing. */
  send?: (msg: SinkMsg) => void;
  /** Garbage the server has sent since the last call (store.drainGarbage mapped to batches). */
  takeGarbage?: () => GarbageBatch[];
  /** Resume from the server's copy of the board (page reload) instead of a fresh game. */
  restore?: { cells: readonly number[]; pieces: number; hold: GameState['hold']; pending?: GarbageBatch[]; nowMs: number };
  /** Called with every step's events (sound, effects). */
  onEvents?: (events: GameEvent[], before: GameState, after: GameState, nowMs: number) => void;
}

export class PlayLoop {
  state: GameState;
  private seq = 0;
  private deadSent = false;
  private opts: PlayLoopOptions;
  constructor(opts: PlayLoopOptions) {
    this.opts = opts;
    this.state = opts.restore ? restoreGame({ ...opts.game, ...opts.restore }) : createGame(opts.game);
  }

  get dead(): boolean {
    return this.state.dead;
  }

  get pending(): number {
    return pendingLines(this.state);
  }

  /** Advance to `nowMs`. Before the start (nowMs < 0) input is discarded and nothing moves. */
  tick(nowMs: number): void {
    const { input } = this.opts;
    const actions = input.poll(nowMs);
    if (this.state.dead) return;
    if (nowMs < 0) return;
    for (const b of this.opts.takeGarbage?.() ?? []) this.state = receiveGarbage(this.state, b);
    // Catch up in slices so a long gap plays out like it would have in real time.
    while (!this.state.dead && nowMs - this.state.lastMs > CATCHUP_MS) this.advance([], this.state.lastMs + CATCHUP_MS);
    if (!this.state.dead) this.advance(actions, nowMs);
  }

  private advance(actions: Parameters<typeof step>[1], at: number): void {
    const before = this.state;
    const r = step(before, actions, at);
    this.state = r.state;
    if (r.events.length === 0) return;
    this.opts.onEvents?.(r.events, before, r.state, at);
    const send = this.opts.send;
    if (!send) return;
    let locked = false;
    for (const e of r.events) {
      if (e.t === 'lock') {
        locked = true;
        if (e.info.sent > 0) send({ t: 'attack', lines: e.info.sent, seq: ++this.seq });
      }
    }
    if (locked) {
      const s = r.state;
      send({ t: 'board', cells: encodeBoard(s.matrix), pending: pendingLines(s), pieces: s.stats.pieces, hold: s.hold });
    }
    if (r.state.dead && !this.deadSent) {
      this.deadSent = true;
      send({ t: 'dead', at });
    }
  }

  get stage(): number {
    return suddenDeathStage(this.state.lastMs);
  }
}
