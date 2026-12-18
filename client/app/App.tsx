import { useEffect } from 'react';
import { GameScreen } from '../screens/GameScreen.tsx';
import { HomeScreen } from '../lobby/HomeScreen.tsx';
import { ResultsScreen } from '../lobby/ResultsScreen.tsx';
import { RoomScreen } from '../lobby/RoomScreen.tsx';
import { SettingsScreen } from '../lobby/SettingsScreen.tsx';
import { PracticeScreen } from '../play/PracticeScreen.tsx';
import { useStore } from '../store/store.ts';
import { ConnectionBanner } from './ConnectionBanner.tsx';
import { HostNotice } from './HostNotice.tsx';
import { RetakenNotice } from './RetakenNotice.tsx';
import { useRoute } from './router.ts';

/**
 * Which screen shows: inside a room the room phase decides; otherwise the path does.
 * lobby -> RoomScreen; countdown/playing/roundEnd -> GameScreen; matchEnd -> ResultsScreen.
 */
export function App() {
  const route = useRoute();
  const phase = useStore((s) => s.room?.phase ?? null);
  // DEV only: the screens without a server, fed with mock room data (/?shell=room|game|results; client/app/devShell.ts).
  const shell = import.meta.env.DEV ? new URLSearchParams(location.search).get('shell') : null;
  useEffect(() => {
    if (shell) void import('./devShell.ts').then((m) => m.applyShell(shell));
  }, [shell]);
  let screen;
  if (phase === 'lobby') screen = <RoomScreen />;
  else if (phase === 'countdown' || phase === 'playing' || phase === 'roundEnd') screen = <GameScreen />;
  else if (phase === 'matchEnd') screen = <ResultsScreen />;
  else if (route.name === 'practice') screen = <PracticeScreen />;
  else if (route.name === 'settings') screen = <SettingsScreen />;
  else screen = <HomeScreen joinCode={route.name === 'join' ? route.code : null} />;
  return (
    <>
      <ConnectionBanner />
      <HostNotice />
      <RetakenNotice />
      {screen}
    </>
  );
}
