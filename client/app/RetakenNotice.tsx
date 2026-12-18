import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';

const SHOW_MS = 4000;

/**
 * Says, on whatever screen the room opens on, that this join took a held seat back by nickname (decision #33):
 * same seat, wins and host role as before the disconnect. The other players see only the usual reconnect.
 */
export function RetakenNotice() {
  const { t } = useI18n();
  const at = useStore((s) => s.retakenAt);
  const inGame = useStore((s) => s.room?.phase === 'countdown' || s.room?.phase === 'playing' || s.room?.phase === 'roundEnd');
  // Derived from the store like HostNotice: a cleared retakenAt (left the room, a later resume) hides it at once.
  const [dismissed, setDismissed] = useState<number | null>(null);
  useEffect(() => {
    if (at === null) return;
    const id = setTimeout(() => setDismissed(at), SHOW_MS);
    return () => clearTimeout(id);
  }, [at]);
  if (at === null || at === dismissed) return null;
  return (
    <p className="retaken-notice" data-place={inGame ? 'top' : 'bottom'} role="status" data-testid="retaken-notice">
      {t('conn.retaken')}
    </p>
  );
}
