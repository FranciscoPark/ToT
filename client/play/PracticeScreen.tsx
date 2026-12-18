import { useI18n } from '../i18n/index.ts';
import { loadHandling } from '../settings/handling.ts';
import { controlsHint } from './controlsHint.ts';
import { PlayField } from './PlayField.tsx';
import { TouchControls } from './TouchControls.tsx';
import { usePlayLock, useTouchUi } from './touchUi.ts';

/** PLAY LANE: solo practice at /practice (no server). `?seed=N` fixes the piece order (tests, bug reports). */
export function PracticeScreen() {
  const { t } = useI18n();
  const touch = useTouchUi();
  usePlayLock(touch);
  return (
    <div className="practice-screen" data-testid="practice">
      <PlayField mode="practice" />
      {touch ? (
        <div className="practice-pads">
          <TouchControls />
        </div>
      ) : (
        <p className="practice-help">{controlsHint(loadHandling().keys, { mode: 'practice' }, t)}</p>
      )}
    </div>
  );
}
