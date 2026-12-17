import { useEffect, useState } from 'react';

/** Local clock reading that refreshes every `everyMs` while `active` (tab timers may stall; the next tick catches up). */
export function useNow(active: boolean, everyMs = 200): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [active, everyMs]);
  return active ? Math.max(now, Date.now() - everyMs) : now;
}
