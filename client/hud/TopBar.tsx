import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';

/** VERSUS-HUD LANE: room code, round, elapsed time, sudden-death stage, connection/rtt. */
export function TopBar() {
  const { t } = useI18n();
  const code = useStore((s) => s.room?.code ?? '');
  const round = useStore((s) => s.room?.round ?? 0);
  return (
    <header className="top-bar">
      <span className="room-code">{code}</span>
      <span>{t('hud.round', { n: round })}</span>
    </header>
  );
}
