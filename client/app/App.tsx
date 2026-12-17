import { GameScreen } from '../screens/GameScreen.tsx';
import { HomeScreen } from '../lobby/HomeScreen.tsx';
import { ResultsScreen } from '../lobby/ResultsScreen.tsx';
import { RoomScreen } from '../lobby/RoomScreen.tsx';
import { SettingsScreen } from '../lobby/SettingsScreen.tsx';
import { PracticeScreen } from '../play/PracticeScreen.tsx';
import { useStore } from '../store/store.ts';
import { ConnectionBanner } from './ConnectionBanner.tsx';
import { useRoute } from './router.ts';

/**
 * Which screen shows: inside a room the room phase decides; otherwise the path does.
 * lobby -> RoomScreen; countdown/playing/roundEnd -> GameScreen; matchEnd -> ResultsScreen.
 */
export function App() {
  const route = useRoute();
  const phase = useStore((s) => s.room?.phase ?? null);
  // DEV only: the styled shells without a server (/?shell=game, /?shell=room; docs/DESIGN.md).
  const shell = import.meta.env.DEV ? new URLSearchParams(location.search).get('shell') : null;
  let screen;
  if (shell === 'game') screen = <GameScreen />;
  else if (shell === 'room') screen = <RoomScreen />;
  else if (phase === 'lobby') screen = <RoomScreen />;
  else if (phase === 'countdown' || phase === 'playing' || phase === 'roundEnd') screen = <GameScreen />;
  else if (phase === 'matchEnd') screen = <ResultsScreen />;
  else if (route.name === 'practice') screen = <PracticeScreen />;
  else if (route.name === 'settings') screen = <SettingsScreen />;
  else screen = <HomeScreen joinCode={route.name === 'join' ? route.code : null} />;
  return (
    <>
      <ConnectionBanner />
      {screen}
    </>
  );
}
