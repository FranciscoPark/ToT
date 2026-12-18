import { useSyncExternalStore } from 'react';

/*
 * Whether the "leave the match?" dialog is open. The top bar's button and Escape open it (LeaveDialog.tsx); the play
 * lane (PlayField) reads it so no game key plays the board while it is open: Space and Enter then press the dialog's
 * focused button instead. The round keeps running on the server meanwhile (it cannot pause for one player).
 */
let open = false;
const listeners = new Set<(open: boolean) => void>();

export function isLeaveOpen(): boolean {
  return open;
}

export function setLeaveOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  for (const fn of [...listeners]) fn(open);
}

/** Called with the new value on every change; returns the unsubscribe. */
export function onLeaveOpen(fn: (open: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLeaveOpen(): boolean {
  return useSyncExternalStore(onLeaveOpen, isLeaveOpen, isLeaveOpen);
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & { target: EventTarget | null };

/**
 * True when this keydown should open the leave dialog: a plain Escape (not held down, no modifier), no dialog open
 * yet, not typed into a field. Escape cannot be bound to a game action (client/lobby/handlingForm.ts reserves it).
 */
export function escapeOpensLeave(e: KeyLike, isOpen: boolean): boolean {
  if (isOpen || e.key !== 'Escape' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const el = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  return !(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
}

/** Keys the dialog's own buttons act on (activate, move focus): never blocked when they come from inside the dialog. */
const DIALOG_KEYS = new Set(['Space', 'Enter', 'NumpadEnter', 'Tab']);

/**
 * While the dialog is open, should the play lane cancel this game key's default action (page scroll by arrows or
 * Space)? Yes, except Space / Enter / Tab aimed at the dialog itself, which must still press or move between its buttons.
 */
export function blockWhileOpen(code: string, target: EventTarget | null): boolean {
  const el = target as { closest?: (sel: string) => unknown } | null;
  const inDialog = !!el?.closest?.('[data-testid="leave-dialog"]');
  return !(inDialog && DIALOG_KEYS.has(code));
}

/**
 * After the dialog closes, a key still held from before sends auto-repeat keydowns; the board must not read them as
 * fresh presses (wrong auto-shift timing, or a hard drop when Space is held). Armed on close: repeats are dropped
 * until that key is pressed anew.
 */
export class RepeatGate {
  private fresh: Set<string> | null = null;
  arm(): void {
    this.fresh = new Set();
  }
  /** True when this keydown is a stale repeat to ignore. */
  drop(code: string, repeat: boolean): boolean {
    if (!this.fresh) return false;
    if (!repeat) {
      this.fresh.add(code);
      return false;
    }
    return !this.fresh.has(code);
  }
}
