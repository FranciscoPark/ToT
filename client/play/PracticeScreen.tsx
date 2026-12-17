import { useI18n } from '../i18n/index.ts';
import { PlayField } from './PlayField.tsx';

/** PLAY LANE: solo practice at /practice (no server). `?seed=N` fixes the piece order (tests, bug reports). */
export function PracticeScreen() {
  const { t } = useI18n();
  return (
    <div className="practice-screen" data-testid="practice">
      <PlayField mode="practice" />
      <p className="practice-help">{t('play.help')}</p>
    </div>
  );
}
