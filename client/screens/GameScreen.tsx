import { GarbageMeter } from '../hud/GarbageMeter.tsx';
import { OpponentRail } from '../hud/OpponentRail.tsx';
import { RoundOverlay } from '../hud/RoundOverlay.tsx';
import { SpectatorView } from '../hud/SpectatorView.tsx';
import { TopBar } from '../hud/TopBar.tsx';
import { PlayField } from '../play/PlayField.tsx';
import { TouchControls } from '../play/TouchControls.tsx';
import { useTouchUi, usePlayLock, useWakeLock } from '../play/touchUi.ts';
import { useStore } from '../store/store.ts';
import './game.css';

/**
 * The versus screen frame (base-owned): top bar, opponents left (2) and right (3), own board in the centre with the
 * garbage meter on its edge, overlays on top. Lanes fill the slots: play -> PlayField, versus-hud -> everything
 * else. Layout is CSS grid in game.css, sized from the viewport, so a later touch layout only swaps CSS.
 *
 * On a phone (useTouchUi) the same pieces get the thumb pads and the page locks (no scroll, zoom or text selection,
 * screen kept awake); the opponents then sit in one wrapper so portrait can lay them out as a single strip.
 */
export function GameScreen() {
  const spectator = useStore((s) => s.me?.spectator ?? false);
  const touch = useTouchUi();
  usePlayLock(touch);
  useWakeLock(touch);
  const rails = (
    <>
      <OpponentRail side="left" />
      <OpponentRail side="right" />
    </>
  );
  return (
    <div className="game-screen">
      <TopBar />
      {touch ? <div className="opp-strip">{rails}</div> : rails}
      <main className="game-center">{spectator ? <SpectatorView /> : <PlayField mode="versus" meter={<GarbageMeter />} />}</main>
      {touch && !spectator && <TouchControls />}
      <RoundOverlay />
    </div>
  );
}
