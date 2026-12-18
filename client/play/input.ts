import type { Action } from '../../shared/index.ts';
import { DEFAULT_HANDLING, type GameKey, type Handling } from '../settings/handling.ts';

/*
 * Keyboard input as a pure state machine, so DAS/ARR can be tested with a fake clock. The DOM layer feeds it
 * keyDown/keyUp with a timestamp (ms, any monotonic clock); the game loop calls poll(now) every frame and gets the
 * engine actions due up to `now`. Nothing here touches the network or the DOM.
 *
 * Touch buttons call keyDown/keyUp with touchCode(key). Left/right: the press moves one cell at once; after dasMs the piece repeats every arrMs (arrMs 0 = to the wall).
 * Holding both, the most recent press wins; releasing it hands control back to the other direction, whose DAS stays
 * charged. Soft drop is held state. Rotations, hold and hard drop fire once per press (key repeat is ignored).
 */

type Dir = 'left' | 'right';

export const GAME_KEYS: GameKey[] = ['left', 'right', 'softDrop', 'hardDrop', 'cw', 'ccw', 'hold'];
/** The code an on-screen button sends for a game key (never a real KeyboardEvent.code, so remapping cannot clash). */
export const touchCode = (key: GameKey): string => `touch:${key}`;

/** Never emit more repeats than this in one poll (a long stall just walks the piece to the wall). */
const MAX_REPEATS_PER_POLL = 12;

export class InputHandler {
  private handling: Handling;
  private codeToKey = new Map<string, GameKey>();
  private held = new Set<string>();
  /** Pending one-shot actions, in press order. */
  private queue: Action[] = [];
  /** Direction press order: last entry is the active one. */
  private dirs: { dir: Dir; since: number }[] = [];
  /** Time up to which repeats of the active direction were already emitted. */
  private emittedTo = 0;
  private activeSince = -1;
  private soft = false;
  private softSent = false;

  constructor(handling: Handling = DEFAULT_HANDLING) {
    this.handling = handling;
    this.setHandling(handling);
  }

  setHandling(h: Handling): void {
    this.handling = h;
    this.codeToKey.clear();
    for (const [key, codes] of Object.entries(h.keys) as [GameKey, string[]][]) for (const c of codes) this.codeToKey.set(c, key);
    // The on-screen buttons press the same keys through virtual codes, so touch shares DAS/ARR and the held-key rules.
    for (const key of GAME_KEYS) this.codeToKey.set(touchCode(key), key);
  }

  /** True when this code is one of the game's keys (so the DOM layer can preventDefault). */
  handles(code: string): boolean {
    return this.codeToKey.has(code);
  }

  keyDown(code: string, now: number): void {
    const key = this.codeToKey.get(code);
    if (!key) return;
    if (this.held.has(code)) return; // OS key repeat
    this.held.add(code);
    switch (key) {
      case 'left':
      case 'right':
        this.dirs = this.dirs.filter((d) => d.dir !== key);
        this.dirs.push({ dir: key, since: now });
        this.queue.push({ t: key });
        this.activeSince = now;
        this.emittedTo = now;
        break;
      case 'softDrop':
        this.soft = true;
        break;
      case 'hardDrop':
        this.queue.push({ t: 'hardDrop' });
        break;
      case 'cw':
        this.queue.push({ t: 'cw' });
        break;
      case 'ccw':
        this.queue.push({ t: 'ccw' });
        break;
      case 'hold':
        this.queue.push({ t: 'hold' });
        break;
    }
  }

  keyUp(code: string, now: number): void {
    const key = this.codeToKey.get(code);
    this.held.delete(code);
    if (!key) return;
    if (key === 'left' || key === 'right') {
      // Another code may still hold the same direction.
      if (this.isDirHeld(key)) return;
      const wasActive = this.dirs.length > 0 && this.dirs[this.dirs.length - 1].dir === key;
      this.dirs = this.dirs.filter((d) => d.dir !== key);
      if (wasActive && this.dirs.length > 0) {
        // The older direction resumes; its DAS charge continues from its own press.
        this.activeSince = this.dirs[this.dirs.length - 1].since;
        this.emittedTo = now;
      }
    } else if (key === 'softDrop') {
      if (!this.isKeyHeld('softDrop')) this.soft = false;
    }
  }

  isHeld(code: string): boolean {
    return this.held.has(code);
  }

  /** Forget everything held (window blur, round end). */
  releaseAll(): void {
    this.held.clear();
    this.dirs = [];
    this.soft = false;
    this.queue = [];
  }

  private isKeyHeld(key: GameKey): boolean {
    for (const c of this.held) if (this.codeToKey.get(c) === key) return true;
    return false;
  }

  private isDirHeld(dir: Dir): boolean {
    return this.isKeyHeld(dir);
  }

  /** Actions due up to `now`, in order. */
  poll(now: number): Action[] {
    const out = this.queue;
    this.queue = [];
    const active = this.dirs[this.dirs.length - 1];
    if (active) {
      const { dasMs, arrMs } = this.handling;
      const dasEnd = this.activeSince + dasMs;
      if (now >= dasEnd) {
        if (arrMs <= 0) {
          // Every poll: a new piece spawns mid-hold and must slide too (a blocked slide is a no-op).
          out.push({ t: active.dir === 'left' ? 'leftWall' : 'rightWall' });
          this.emittedTo = now;
        } else {
          // Repeats land at dasEnd, dasEnd + arr, ...; emittedTo is the last repeat time handled (or the press).
          let next = Math.max(dasEnd, this.emittedTo >= dasEnd ? this.emittedTo + arrMs : dasEnd);
          let n = 0;
          while (next <= now && n < MAX_REPEATS_PER_POLL) {
            out.push({ t: active.dir });
            this.emittedTo = next;
            next += arrMs;
            n++;
          }
          if (next <= now) this.emittedTo = now; // stalled: skip the rest
        }
      }
    }
    if (this.soft !== this.softSent) {
      out.push({ t: 'softDrop', on: this.soft });
      this.softSent = this.soft;
    }
    return out;
  }
}
