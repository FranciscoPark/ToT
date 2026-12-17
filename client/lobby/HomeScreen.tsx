import { useI18n } from '../i18n/index.ts';

/** LOBBY LANE: nickname, create room, join by code (prefilled from an invite link), practice, settings. */
export function HomeScreen({ joinCode }: { joinCode: string | null }) {
  const { t } = useI18n();
  return (
    <main className="home-screen" data-testid="home">
      <h1 className="wordmark">{t('app.name')}</h1>
      <p>{joinCode}</p>
    </main>
  );
}
