import { useEffect, useRef } from 'react';
import { navigate } from '../app/router.ts';
import { useI18n } from '../i18n/index.ts';
import { store, useStore } from '../store/store.ts';
import { escapeOpensLeave, isLeaveOpen, setLeaveOpen, useLeaveOpen } from './leave.ts';
import { leaveKind } from './model.ts';
import './hud.css';

/** The top bar's "Leave" button: opens the confirmation (it never leaves on its own). */
export function LeaveButton() {
  const { t } = useI18n();
  return (
    <button type="button" className="leave-btn" data-testid="leave-open" aria-haspopup="dialog" onClick={() => setLeaveOpen(true)}>
      {t('hud.leave')}
    </button>
  );
}

/**
 * The game screen's leave confirmation. Escape (with no dialog open) opens it as the top bar's button does. Leaving
 * takes the lobby's path: the `leave` message (the server puts me out of a live round at once, frees my seat and
 * passes the host on), then home.
 */
export function LeaveDialog() {
  const open = useLeaveOpen();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!escapeOpensLeave(e, isLeaveOpen())) return;
      e.preventDefault();
      setLeaveOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      setLeaveOpen(false);
    };
  }, []);
  return open ? <LeaveBox /> : null;
}

function LeaveBox() {
  const { t } = useI18n();
  const kind = useStore((s) => leaveKind({ me: s.me, places: s.places, local: { dead: s.local.dead }, room: s.room, round: s.round }));
  const stayRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    stayRef.current?.focus();
    // Capture phase, and stopped there: the Escape that closes must not reach the listener that opens.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLeaveOpen(false);
      } else if (e.key === 'Tab') {
        const f = boxRef.current?.querySelectorAll<HTMLElement>('button');
        if (!f || f.length === 0) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
        else if (!boxRef.current?.contains(document.activeElement)) (e.preventDefault(), first.focus());
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // Back to what had focus, except the top bar's Leave button: focused during a round, a later Enter (or a
      // rebound Space) would open the dialog again. Nothing keeps focus then.
      if (opener && opener !== document.body && opener.isConnected && !opener.matches('[data-testid="leave-open"]')) opener.focus();
      else (document.activeElement as HTMLElement | null)?.blur?.();
    };
  }, []);

  const leave = () => {
    setLeaveOpen(false);
    store.conn.leave();
    navigate({ name: 'home' }, true);
  };

  return (
    <div className="leave-backdrop" onClick={(e) => e.target === e.currentTarget && setLeaveOpen(false)}>
      <div
        ref={boxRef}
        className="hud-card leave-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-title"
        aria-describedby={kind === 'round' ? 'leave-note' : undefined}
        data-testid="leave-dialog"
        data-kind={kind}
      >
        <h2 id="leave-title">{kind === 'watch' ? t('hud.leaveWatchTitle') : t('hud.leaveTitle')}</h2>
        {kind === 'round' && (
          <p id="leave-note" className="leave-note">
            {t('hud.leaveRound')}
          </p>
        )}
        <div className="leave-actions">
          <button ref={stayRef} type="button" className="leave-stay" data-testid="leave-stay" onClick={() => setLeaveOpen(false)}>
            {t('hud.leaveStay')}
          </button>
          <button type="button" className="leave-confirm" data-testid="leave-confirm" onClick={leave}>
            {t('hud.leaveConfirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
