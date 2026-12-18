import type { GameKey } from '../settings/handling.ts';

/*
 * The link between the on-screen buttons (TouchControls) and the running round (PlayField). PlayField registers a sink
 * while a round is mounted; the buttons call press/release. Nothing is queued: a press with no round running is
 * dropped, so a late touch can never act on the next round.
 */
export interface TouchSink {
  press(key: GameKey): void;
  release(key: GameKey): void;
  /** Let go of every held button (touch cancelled, app switched, round ended). */
  releaseAll(): void;
}

let sink: TouchSink | null = null;

export function setTouchSink(next: TouchSink | null): void {
  sink = next;
}

export const touchBus: TouchSink = {
  press: (key) => sink?.press(key),
  release: (key) => sink?.release(key),
  releaseAll: () => sink?.releaseAll(),
};
