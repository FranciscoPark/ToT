import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef } from 'react';
import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import type { GameKey } from '../settings/handling.ts';
import { touchBus } from './touchBus.ts';
import './touch.css';

/*
 * On-screen buttons for phones (decision 28 in decision_needed.md). Two thumb groups: left = move and soft drop,
 * right = rotate, hold and hard drop. Every button feeds the same InputHandler the keyboard feeds (through touchBus),
 * so DAS/ARR, held keys and the one-shot actions behave exactly as on a PC.
 *
 *  - move and soft drop are held: they act at the touch and repeat while the finger stays; sliding the thumb from
 *    one to the next hands the hold over without lifting.
 *  - rotate and hold act at the touch (no waiting for the lift, so a fast player keeps pace).
 *  - hard drop acts at the LIFT, and only if the finger is still on the button after a short press: sliding off,
 *    pressing for long or a cancelled touch (palm, system gesture) do nothing.
 */

/** A hard drop must be released within this long of the touch. */
export const HARD_DROP_MAX_MS = 500;
/** ...and inside the button grown by this much (px). */
export const HARD_DROP_SLACK_PX = 6;

const HELD: GameKey[] = ['left', 'right', 'softDrop'];

const ICONS: Record<string, ReactNode> = {
  left: <path d="M15 5l-8 7 8 7z" fill="currentColor" />,
  right: <path d="M9 5l8 7-8 7z" fill="currentColor" />,
  softDrop: <path d="M5 8h14l-7 9z" fill="currentColor" />,
  ccw: (
    <>
      <path d="M8 6H4V2" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.6 6.4A8 8 0 1 1 4 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  ),
  cw: (
    <>
      <path d="M16 6h4V2" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.4 6.4A8 8 0 1 0 20 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  ),
  hardDrop: (
    <>
      <path d="M5 4h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 7v9m-5-4l5 5 5-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 21h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
};

type Pressing = { id: number; key: GameKey; at: number; rect: DOMRect };

export function TouchControls({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  const pressing = useRef(new Map<number, Pressing>());
  const root = useRef<HTMLDivElement>(null);
  // Out of the round (topped out, spectating): the buttons dim and stop taking touches.
  const dead = useStore((s) => s.local.dead);

  // Let go of everything (switching apps, a locked screen, knocked out) so no direction sticks and no button stays lit.
  const letGo = () => {
    pressing.current.clear();
    root.current?.querySelectorAll<HTMLElement>('[data-pressed="true"]').forEach((el) => (el.dataset.pressed = 'false'));
    touchBus.releaseAll();
  };
  const letGoRef = useRef(letGo);
  letGoRef.current = letGo;
  useEffect(() => {
    if (dead) letGoRef.current();
  }, [dead]);
  useEffect(() => {
    const letGo = () => letGoRef.current();
    const onHide = () => document.hidden && letGo();
    window.addEventListener('blur', letGo);
    window.addEventListener('pagehide', letGo);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('blur', letGo);
      window.removeEventListener('pagehide', letGo);
      document.removeEventListener('visibilitychange', onHide);
      letGo();
    };
  }, []);

  /** Another finger is on this key too (two thumbs on one button): it stays held until the last one lifts. */
  const heldByOther = (key: GameKey, id: number) => {
    for (const p of pressing.current.values()) if (p.id !== id && p.key === key) return true;
    return false;
  };

  const setPressed = (key: GameKey, on: boolean) => {
    const el = root.current?.querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (el) el.dataset.pressed = String(on);
  };

  const down = (key: GameKey) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button > 0 && e.pointerType === 'mouse') return;
    if (pressing.current.has(e.pointerId)) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    pressing.current.set(e.pointerId, { id: e.pointerId, key, at: performance.now(), rect: e.currentTarget.getBoundingClientRect() });
    setPressed(key, true);
    if (key === 'hardDrop') return; // acts at the lift
    touchBus.press(key);
    if (!HELD.includes(key)) {
      touchBus.release(key); // one-shot: the press is the action
    }
  };

  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = pressing.current.get(e.pointerId);
    if (!p || !HELD.includes(p.key)) return;
    // Slide to a neighbouring held button: hand the hold over without lifting the thumb.
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-key]');
    const next = under?.dataset.key as GameKey | undefined;
    if (!next || next === p.key || !HELD.includes(next)) return;
    if (!heldByOther(p.key, p.id)) {
      touchBus.release(p.key);
      setPressed(p.key, false);
    }
    pressing.current.set(e.pointerId, { ...p, key: next });
    setPressed(next, true);
    touchBus.press(next);
  };

  const end = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const p = pressing.current.get(e.pointerId);
    if (!p) return;
    pressing.current.delete(e.pointerId);
    if (heldByOther(p.key, p.id)) return;
    setPressed(p.key, false);
    if (p.key === 'hardDrop') {
      const r = p.rect;
      const s = HARD_DROP_SLACK_PX;
      const inside = e.clientX >= r.left - s && e.clientX <= r.right + s && e.clientY >= r.top - s && e.clientY <= r.bottom + s;
      if (!cancelled && inside && performance.now() - p.at <= HARD_DROP_MAX_MS) {
        touchBus.press('hardDrop');
        touchBus.release('hardDrop');
      }
      return;
    }
    if (HELD.includes(p.key)) touchBus.release(p.key);
  };

  const btn = (key: GameKey, label: string, cls: string, face: ReactNode) => (
    <button
      type="button"
      tabIndex={-1}
      disabled={dead}
      className={`tc-btn ${cls}`}
      data-key={key}
      data-testid={`tc-${key}`}
      aria-label={label}
      onPointerDown={down(key)}
      onPointerMove={move}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
      onLostPointerCapture={(e) => end(e, true)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {face}
    </button>
  );
  const icon = (key: string) => (
    <svg className="tc-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      {ICONS[key]}
    </svg>
  );

  return (
    <div className="tc-root" data-testid="touch-controls" ref={root}>
      <div className="tc-pad tc-pad-left" role="group" aria-label={t('play.touch.move')}>
        {btn('left', t('play.touch.left'), 'tc-left', icon('left'))}
        {btn('right', t('play.touch.right'), 'tc-right', icon('right'))}
        {btn('softDrop', t('play.touch.soft'), 'tc-soft', icon('softDrop'))}
      </div>
      <div className="tc-pad tc-pad-right" role="group" aria-label={t('play.touch.act')}>
        {btn('ccw', t('play.touch.ccw'), 'tc-ccw', icon('ccw'))}
        {btn('cw', t('play.touch.cw'), 'tc-cw', icon('cw'))}
        {btn(
          'hold',
          t('play.hold'),
          'tc-hold',
          <span className="tc-text">{t('play.hold')}</span>,
        )}
        {btn(
          'hardDrop',
          t('play.touch.drop'),
          'tc-drop',
          <>
            {icon('hardDrop')}
            <span className="tc-text">{t('play.touch.drop')}</span>
          </>,
        )}
      </div>
      {children}
    </div>
  );
}
