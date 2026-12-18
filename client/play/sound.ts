import type { GameEvent } from '../../shared/index.ts';
import { DEFAULT_SOUND, loadSound, saveSound, type SoundPrefs } from '../settings/sound.ts';

/*
 * Small synthesized sound effects (Web Audio, no files). The AudioContext is created on the first key press, as
 * browsers require a user gesture. Volume and mute are the shared sound preferences (settings/sound.ts), which the
 * settings screen edits too.
 */

let prefs: SoundPrefs = loadSound();
const listeners = new Set<() => void>();
let ctx: AudioContext | null = null;

export function isMuted(): boolean {
  return prefs.muted;
}

export function setMuted(m: boolean): void {
  prefs = { ...loadSound(), muted: m };
  saveSound(prefs);
  for (const l of listeners) l();
}

/** Pick up what the settings screen saved (volume, mute); call when a game screen mounts. */
export function refreshSoundPrefs(): void {
  prefs = loadSound();
  for (const l of listeners) l();
}

export function subscribeMuted(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Call from a key/click handler so the context may start. */
export function unlockAudio(): void {
  if (ctx || typeof AudioContext === 'undefined') {
    void ctx?.resume?.();
    return;
  }
  try {
    ctx = new AudioContext();
  } catch {
    ctx = null;
  }
}

// Create the context at the first click, tap or key anywhere (the lobby buttons come before any round), so the first
// key press in a game never pays for opening the audio device (measured: a 100-350 ms stall on that press). Phones
// only let a context start inside a touch that has ended (iOS) and stop it again when the app is switched away, so
// these listeners stay and resume a context that is not running; once it runs they cost one comparison per touch.
if (typeof window !== 'undefined') {
  const early = () => {
    if (ctx && ctx.state === 'running') return;
    unlockAudio();
  };
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) window.addEventListener(type, early, { capture: true, passive: true });
}

interface Tone {
  f: number;
  /** End frequency (slide). */
  to?: number;
  ms: number;
  type?: OscillatorType;
  gain?: number;
  delay?: number;
}

function play(tones: Tone[]): void {
  if (prefs.muted || !ctx || ctx.state === 'closed') return;
  const t0 = ctx.currentTime;
  for (const tn of tones) {
    const start = t0 + (tn.delay ?? 0) / 1000;
    const end = start + tn.ms / 1000;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = tn.type ?? 'square';
    osc.frequency.setValueAtTime(tn.f, start);
    if (tn.to) osc.frequency.exponentialRampToValueAtTime(tn.to, end);
    const peak = (tn.gain ?? 0.06) * 0.8 * (prefs.volume / DEFAULT_SOUND.volume);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g).connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  }
}

export type SoundName = 'incoming' | 'move' | 'rotate' | 'hold' | 'land' | 'lock' | 'clear1' | 'clear2' | 'clear3' | 'clear4' | 'garbage' | 'topOut' | 'attack';

const SOUNDS: Record<SoundName, Tone[]> = {
  move: [{ f: 520, ms: 28, type: 'triangle', gain: 0.03 }],
  rotate: [{ f: 660, to: 760, ms: 40, type: 'triangle', gain: 0.04 }],
  hold: [{ f: 400, to: 300, ms: 70, type: 'sine', gain: 0.06 }],
  land: [{ f: 130, to: 90, ms: 50, type: 'sine', gain: 0.07 }],
  lock: [{ f: 180, to: 80, ms: 90, type: 'triangle', gain: 0.09 }],
  clear1: [{ f: 520, ms: 90, type: 'triangle' }, { f: 780, ms: 130, type: 'triangle', delay: 70 }],
  clear2: [{ f: 520, ms: 80, type: 'triangle' }, { f: 660, ms: 80, type: 'triangle', delay: 70 }, { f: 880, ms: 140, type: 'triangle', delay: 140 }],
  clear3: [{ f: 520, ms: 70, type: 'triangle' }, { f: 660, ms: 70, type: 'triangle', delay: 60 }, { f: 780, ms: 70, type: 'triangle', delay: 120 }, { f: 1040, ms: 160, type: 'triangle', delay: 180 }],
  clear4: [
    { f: 440, ms: 70, type: 'sawtooth', gain: 0.05 },
    { f: 660, ms: 70, type: 'sawtooth', gain: 0.05, delay: 60 },
    { f: 880, ms: 70, type: 'sawtooth', gain: 0.05, delay: 120 },
    { f: 1320, ms: 260, type: 'sawtooth', gain: 0.06, delay: 180 },
  ],
  incoming: [{ f: 880, ms: 60, type: 'square', gain: 0.05 }, { f: 660, ms: 90, type: 'square', gain: 0.05, delay: 70 }],
  garbage: [{ f: 110, to: 60, ms: 160, type: 'sawtooth', gain: 0.08 }],
  attack: [{ f: 300, to: 900, ms: 120, type: 'sine', gain: 0.05 }],
  topOut: [{ f: 330, to: 90, ms: 700, type: 'sawtooth', gain: 0.08 }],
};

export function playSound(name: SoundName): void {
  play(SOUNDS[name]);
}

/** Map engine events to sounds: a lock that clears lines gets its own sound instead of the plain thud. */
export function soundsFor(events: readonly GameEvent[]): SoundName[] {
  const out: SoundName[] = [];
  let moved = false;
  for (const e of events) {
    switch (e.t) {
      case 'move':
        if (!moved) out.push('move');
        moved = true;
        break;
      case 'rotate':
        out.push('rotate');
        break;
      case 'hold':
        out.push('hold');
        break;
      case 'land':
        out.push('land');
        break;
      case 'lock': {
        const i = e.info;
        if (i.lines > 0) out.push(`clear${Math.min(i.lines, 4)}` as SoundName);
        else out.push('lock');
        if (i.garbageIn > 0) out.push('garbage');
        if (i.sent > 0) out.push('attack');
        break;
      }
      case 'topOut':
        out.push('topOut');
        break;
    }
  }
  return out;
}
