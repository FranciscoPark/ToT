import { createRoot } from 'react-dom/client';
import { ConnectionBanner } from '../../app/ConnectionBanner.tsx';
import { GameScreen } from '../../screens/GameScreen.tsx';
import { HowToPlayDialog } from '../../lobby/HowToPlay.tsx';
import { setLeaveOpen } from '../leave.ts';
import { setLang, type Lang } from '../../i18n/index.ts';
import { store } from '../../store/store.ts';
import { applyTheme, setTheme, type ThemeId } from '../../theme/theme.ts';
import '../../theme/tokens.css';
import '../../app/app.css';
import { applyScenario, emitTo, scenario, type ScenarioOptions } from './fixtures.ts';
import { startStress } from './stress.ts';
import type { RoomPhase, ServerMsg } from '../../../shared/index.ts';

/*
 * Preview page for the HUD browser tests (e2e/hud-*.e2e.mjs): the real GameScreen over the real store, fed fake
 * states from fixtures.ts. Served by Vite's dev server from the e2e file only; it is not part of the app build.
 */
applyTheme();
Object.assign(window, {
  __hud: {
    apply: (o: ScenarioOptions) => applyScenario(store, scenario(o)),
    emit: (m: ServerMsg) => emitTo(store, m),
    local: (p: Parameters<typeof store.setLocal>[0]) => store.setLocal(p),
    phase: (p: RoomPhase) => emitTo(store, { t: 'room', room: { ...store.get().room!, phase: p } }),
    stress: (o: Parameters<typeof startStress>[1]) => startStress(store, o),
    lang: (l: Lang) => setLang(l),
    theme: (t: ThemeId) => setTheme(t),
    send: (() => {
      const sent: unknown[] = [];
      const orig = store.conn.send.bind(store.conn);
      store.conn.send = ((m: unknown) => (sent.push(m), undefined)) as typeof store.conn.send;
      void orig;
      return sent;
    })(),
  },
});

/*
 * URL states for tools that can only load a page (the Hallmark linter with --url):
 *   ?s=<JSON ScenarioOptions>   start in that scenario, e.g. ?s={"players":4,"phase":"roundEnd"}
 *   &dead=<place>               and I was knocked out a while ago (the watching layout, not the KO beat)
 *   ?view=howto                 the how-to-play dialog instead of the game screen
 */
const q = new URLSearchParams(location.search);
const opts = q.get('s');
if (opts) {
  applyScenario(store, scenario(JSON.parse(opts) as ScenarioOptions));
  const place = Number(q.get('dead'));
  if (place) emitTo(store, { t: 'dead', player: 'p1', place, at: Date.now() - 60_000 });
}
// ?leave=1: the leave confirmation open on top of the game screen.
if (q.get('leave')) setLeaveOpen(true);

createRoot(document.getElementById('root')!).render(
  q.get('view') === 'howto' ? (
    <HowToPlayDialog onClose={() => {}} />
  ) : (
    <>
      <ConnectionBanner />
      <GameScreen />
    </>
  ),
);
