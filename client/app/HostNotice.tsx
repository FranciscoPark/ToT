import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';

const SHOW_MS = 4000;

/** Tells everyone, on any screen, that the host badge moved (the host left or dropped). The new host gets their own wording. */
export function HostNotice() {
  const { t } = useI18n();
  const change = useStore((s) => s.hostChange);
  const inGame = useStore((s) => s.room?.phase === 'countdown' || s.room?.phase === 'playing' || s.room?.phase === 'roundEnd');
  // Derived from the store: a cleared hostChange (resume, leaving the room) hides the notice at once, so nothing can stick.
  const [dismissed, setDismissed] = useState<typeof change>(null);
  useEffect(() => {
    if (!change) return;
    const id = setTimeout(() => setDismissed(change), SHOW_MS);
    return () => clearTimeout(id);
  }, [change]);
  const shown = change && change !== dismissed ? change : null;
  if (!shown) return null;
  return (
    <p className="host-notice" data-place={inGame ? 'top' : 'bottom'} role="status" data-testid="host-notice" data-self={shown.self ? 'true' : 'false'}>
      {shown.self ? t('host.you') : t('host.moved', { name: shown.name })}
    </p>
  );
}
