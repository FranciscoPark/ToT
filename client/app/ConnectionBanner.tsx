import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.ts';
import { graceLeftMs } from '../net/connection.ts';
import { store, useStore } from '../store/store.ts';

/**
 * Shown over every screen while the link is down: "reconnecting 7s"; past the grace "out this round, seat held,
 * reconnecting" (the server holds the seat, decision #25); "connection lost" once the server says the seat is gone.
 */
export function ConnectionBanner() {
  const { t } = useI18n();
  const conn = useStore((s) => s.conn);
  const outdated = conn.status === 'lost' && store.conn.outdated;
  const inRound = useStore((s) => s.room?.phase === 'countdown' || s.room?.phase === 'playing');
  const [now, setNow] = useState(() => store.conn.now());
  useEffect(() => {
    if (conn.status !== 'reconnecting') return;
    const id = setInterval(() => setNow(store.conn.now()), 250);
    return () => clearInterval(id);
  }, [conn.status]);
  if (conn.status === 'reconnecting') {
    const seconds = Math.ceil((graceLeftMs(conn, now) ?? 0) / 1000);
    return (
      <div className="conn-banner" role="status" data-status="reconnecting">
        {seconds > 0 ? t('conn.reconnecting', { seconds }) : t(inRound ? 'conn.heldRound' : 'conn.heldSeat')}
      </div>
    );
  }
  if (outdated)
    return (
      <div className="conn-banner" role="alert" data-status="lost" data-reason="outdated">
        {t('conn.outdated')}
        <button type="button" className="conn-reload" data-testid="reload" onClick={() => location.reload()}>
          {t('conn.reload')}
        </button>
      </div>
    );
  if (conn.status === 'lost')
    return (
      <div className="conn-banner" role="alert" data-status="lost">
        {t('conn.lost')}
      </div>
    );
  return null;
}
