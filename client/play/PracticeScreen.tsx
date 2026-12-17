import { PlayField } from './PlayField.tsx';

/** PLAY LANE: solo practice at /practice (no server). */
export function PracticeScreen() {
  return (
    <div className="practice-screen">
      <PlayField mode="practice" />
    </div>
  );
}
