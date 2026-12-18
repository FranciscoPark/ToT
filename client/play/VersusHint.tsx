import { useNow } from '../hud/useNow.ts';
import { useI18n } from '../i18n/index.ts';
import { loadHandling } from '../settings/handling.ts';
import { store, useStore } from '../store/store.ts';
import { controlsHint } from './controlsHint.ts';
import './play.css';

/** How long into the round the hint stays up (ms). */
export const HINT_MS = 6000;

/**
 * One line under the board, only in round 1 of a match (the countdown and the first seconds): the player's own keys
 * and, where the room allows them, the target keys. The caller leaves it out on phones and for spectators.
 */
export function VersusHint() {
  const { t } = useI18n();
  const round = useStore((s) => s.round);
  const phase = useStore((s) => s.room?.phase);
  // The room-wide round id never resets; matchRound counts within the match (old room views have none).
  const matchRound = useStore((s) => s.room?.matchRound ?? s.round?.round);
  const live = matchRound === 1 && (phase === 'countdown' || phase === 'playing');
  const now = useNow(live, 500);
  if (!live || !round) return null;
  if (phase === 'playing' && now - store.conn.toLocal(round.startAt) > HINT_MS) return null;
  const text = controlsHint(loadHandling().keys, { mode: 'versus', allowed: round.settings.allowedTargeting }, t);
  return (
    <p className="versus-hint" data-testid="versus-hint">
      {text}
    </p>
  );
}
