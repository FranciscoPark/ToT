import { GarbageMeter } from '../hud/GarbageMeter.tsx';
import { OpponentRail } from '../hud/OpponentRail.tsx';
import { RoundOverlay } from '../hud/RoundOverlay.tsx';
import { SpectatorView } from '../hud/SpectatorView.tsx';
import { TopBar } from '../hud/TopBar.tsx';
import { PlayField } from '../play/PlayField.tsx';
import { useStore } from '../store/store.ts';

/**
 * The versus screen frame (base-owned): top bar, opponents left (2) and right (3), own board in the centre with the
 * garbage meter on its edge, overlays on top. Lanes fill the slots: play -> PlayField, versus-hud -> everything
 * else. Layout is CSS grid in client/hud/hud.css (the one sheet that styles .game-screen), sized from the viewport, so a later touch layout only swaps CSS.
 */
export function GameScreen() {
  const spectator = useStore((s) => s.me?.spectator ?? false);
  return (
    <div className="game-screen">
      <TopBar />
      <OpponentRail side="left" />
      <main className="game-center">{spectator ? <SpectatorView /> : <PlayField mode="versus" meter={<GarbageMeter />} />}</main>
      <OpponentRail side="right" />
      <RoundOverlay />
    </div>
  );
}
