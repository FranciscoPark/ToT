import { useEffect, useSyncExternalStore } from 'react';

/*
 * Phone behaviour for the game screen. The touch UI (on-screen buttons, the opponents in a strip, no keyboard hints)
 * shows on touch screens and in narrow windows; a PC window at 1280 x 720 with a keyboard never matches, so its layout
 * and behaviour stay as they were. The same query is repeated in the stylesheets (client/screens/game.css,
 * client/play/play.css, client/play/touch.css, client/hud/hud.css): keep them in step.
 */
export const TOUCH_QUERY = '(pointer: coarse), (max-width: 760px)';

const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function';

export function isTouchUi(): boolean {
  return hasMatchMedia && window.matchMedia(TOUCH_QUERY).matches;
}

function subscribe(cb: () => void): () => void {
  if (!hasMatchMedia) return () => {};
  const mq = window.matchMedia(TOUCH_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/** True on touch screens and narrow windows. Re-renders when the window crosses the line (rotation, resize). */
export function useTouchUi(): boolean {
  return useSyncExternalStore(subscribe, isTouchUi, () => false);
}

/**
 * While `active`: the page cannot scroll, pull to refresh, pinch zoom or select text (html.play-lock in app.css, the
 * viewport meta, and the iOS gesture events that CSS cannot stop). Everything is put back when it turns off.
 */
export function usePlayLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    html.classList.add('play-lock');
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const before = meta?.content ?? null;
    if (meta) meta.content = `${before ?? 'width=device-width, initial-scale=1.0'}, maximum-scale=1, user-scalable=no`;
    const stop = (e: Event) => e.preventDefault();
    // Safari pinch; the long-press menu; a touch drag that starts on the page itself (the buttons and cards are
    // clicked, never dragged, so nothing in the game needs a scroll).
    document.addEventListener('gesturestart', stop);
    document.addEventListener('gesturechange', stop);
    document.addEventListener('contextmenu', stop);
    const onMove = (e: TouchEvent) => {
      if (e.touches.length > 1 || e.cancelable) e.preventDefault();
    };
    document.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      html.classList.remove('play-lock');
      if (meta && before !== null) meta.content = before;
      document.removeEventListener('gesturestart', stop);
      document.removeEventListener('gesturechange', stop);
      document.removeEventListener('contextmenu', stop);
      document.removeEventListener('touchmove', onMove);
    };
  }, [active]);
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', cb: () => void): void;
}

/**
 * Keep the screen on while `active` (a round). Where the Wake Lock API is missing or refuses (plain http on some
 * browsers, low battery) this does nothing and the game works as before. The browser drops the lock whenever the tab
 * is hidden, so it is asked for again when the tab is visible.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    const wl = (navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
    if (!active || !wl) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let live = true;
    const acquire = async () => {
      if (!live || sentinel || document.visibilityState !== 'visible') return;
      try {
        const s = await wl.request('screen');
        if (!live) {
          void s.release().catch(() => {});
          return;
        }
        sentinel = s;
        s.addEventListener('release', () => {
          if (sentinel === s) sentinel = null;
        });
      } catch {
        /* refused: the screen may dim, nothing else changes */
      }
    };
    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    void acquire();
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => {});
      sentinel = null;
    };
  }, [active]);
}
