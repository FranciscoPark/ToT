/**
 * Whole seconds left until the server's `phaseEndsAt` (server epoch ms), at local time `now`. Rounds up so the text
 * shows "1" until the very end, never "0"; null when the phase has no deadline. `toLocal` maps server time to local.
 */
export function secondsLeft(phaseEndsAt: number | null, now: number, toLocal: (serverMs: number) => number): number | null {
  if (phaseEndsAt === null) return null;
  return Math.max(0, Math.ceil((toLocal(phaseEndsAt) - now) / 1000));
}
