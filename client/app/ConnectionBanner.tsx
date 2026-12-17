import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';

/** Shown over every screen while the link is down: "reconnecting 7s" or "connection lost". */
export function ConnectionBanner() {
  const { t } = useI18n();
  const conn = useStore((s) => s.conn);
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
        {t('conn.reconnecting', { seconds })}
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
