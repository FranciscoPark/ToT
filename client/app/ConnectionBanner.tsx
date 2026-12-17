import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';

/**
 * Shown over every screen while the link is down: "reconnecting 7s"; past the grace "out this round, seat held,
 * reconnecting" (the server holds the seat, decision #24); "connection lost" once the server says the seat is gone.
 */
export function ConnectionBanner() {
  const { t } = useI18n();
  const conn = useStore((s) => s.conn);
  const inRound = useStore((s) => s.room?.phase === 'countdown' || s.room?.phase === 'playing');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (conn.status !== 'reconnecting') return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [conn.status]);
  if (conn.status === 'reconnecting') {
    const seconds = Math.max(0, Math.ceil(((conn.deadline ?? now) - now) / 1000));
    return (
      <div className="conn-banner" role="status" data-status="reconnecting">
        {seconds > 0 ? t('conn.reconnecting', { seconds }) : t(inRound ? 'conn.heldRound' : 'conn.heldSeat')}
      </div>
    );
  }
  if (conn.status === 'lost')
    return (
      <div className="conn-banner" role="alert" data-status="lost">
        {t('conn.lost')}
      </div>
    );
  return null;
}
