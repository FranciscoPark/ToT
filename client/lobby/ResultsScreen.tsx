import { MIN_PLAYERS_TO_START } from '../../shared/index.ts';
import { useNow } from '../hud/useNow.ts';
import { useEffect, useState } from 'react';
import { navigate } from '../app/router.ts';
import { errorText, useI18n } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
import { secondsLeft } from './countdown.ts';
import { ROOM_TOAST_ERRORS, rematchAsked, startNowCount } from './forms.ts';
import { rankPlayers } from './rank.ts';
import { getTally } from './tally.ts';
import './lobby.css';

/**
 * Final results (phase matchEnd): standings by round wins, lines sent over the match, "play again" (rematch) and
 * leave. A player who pressed "play again" shows as ready; when every seated player did, the server starts anew.
 */
export function ResultsScreen() {
  const { t } = useI18n();
  const room = useStore((s) => s.room);
  const me = useStore((s) => s.me);
  const matchEnd = useStore((s) => s.matchEnd);
  const lastError = useStore((s) => s.lastError);
  const now = useNow(true, 250);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!lastError || !ROOM_TOAST_ERRORS.includes(lastError.code)) return;
    setToast(errorText(t, lastError.code));
    store.clearError();
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [lastError]); // eslint-disable-line react-hooks/exhaustive-deps
  // An error that arrives here must not resurface on the waiting room later.
  useEffect(() => () => store.clearError(), []);
  if (!room || !me) return <main className="lobby results-screen" data-testid="results" />;

  const tally = getTally();
  const wins = (id: string) => matchEnd?.wins[id] ?? room.players.find((p) => p.id === id)?.wins ?? 0;
  const ranked = rankPlayers([...room.players].sort((a, b) => a.seat - b.seat).map((p) => ({ p, id: p.id, wins: wins(p.id), places: tally.places[p.id] ?? [], sent: tally.sent[p.id] ?? 0 })));
  const rows = ranked.map((r) => r.p);
  const ranks = ranked.map((r) => r.rank);
  const winnerId = matchEnd?.winner ?? rows[0]?.id;
  const winner = room.players.find((p) => p.id === winnerId);
  const mine = room.players.find((p) => p.id === me.id);
  const asked = rematchAsked(room);
  const isHost = room.hostId === me.id;
  const left = secondsLeft(room.phaseEndsAt, now, (ms) => store.conn.toLocal(ms));
  const hasTally = tally.rounds > 0;

  return (
    <main className="lobby results-screen" data-testid="results">
      <div className="results-card">
        <p className="eyebrow">{t('results.title')}</p>
        <h1 className="results-winner" data-testid="winner">
          {winner ? t('results.winner', { name: winner.name }) : t('results.title')}
        </h1>

        <table className="results-table" data-testid="standings">
          <thead>
            <tr>
              <th scope="col">{t('results.rank')}</th>
              <th scope="col">{t('results.player')}</th>
              <th scope="col" className="num">
                {t('results.wins')}
              </th>
              <th scope="col" className="num">
                {t('results.sent')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={p.id} data-testid="result-row" data-name={p.name} className={[p.id === winnerId ? 'winner' : '', p.id === me.id ? 'me' : ''].filter(Boolean).join(' ') || undefined} aria-current={p.id === me.id ? 'true' : undefined}>
                <td>{ranks[i]}</td>
                <td>
                  {p.name}
                  {p.id === me.id && <span className="visually-hidden">{` (${t('room.you')})`}</span>}
                  {p.id === room.hostId && <b className="badge host">{t('room.host')}</b>}
                  {p.ready && <b className="badge ok" data-testid="asked">{t('results.asked')}</b>}
                  {!p.connected && <b className="badge warn">{t('room.offline')}</b>}
                </td>
                <td className="num">{wins(p.id)}</td>
                <td className="num">{hasTally ? (tally.sent[p.id] ?? 0) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="results-actions">
          {mine ? (
            <button
              type="button"
              className="lb-btn primary"
              data-testid="rematch"
              disabled={mine.ready}
              onClick={() => send({ t: 'rematch' })}
            >
              {mine.ready ? t('results.rematchSent', { n: asked, total: room.players.length }) : t('results.rematch')}
            </button>
          ) : (
            <p className="muted">{t('results.spectatorNote')}</p>
          )}
          {isHost && mine && (
            <button
              type="button"
              className="lb-btn"
              data-testid="results-start"
              disabled={startNowCount(room, me.id) < MIN_PLAYERS_TO_START}
              onClick={() => {
                // Starting now counts as the host's own rematch, or the host would watch their own match.
                if (!mine.ready) send({ t: 'rematch' });
                // When the host was the last one to ask, the server starts by itself.
                if (!room.players.every((p) => p.ready || p.id === me.id)) send({ t: 'start' });
              }}
            >
              {t('results.startNow')}
            </button>
          )}
          <button
            type="button"
            className="lb-btn ghost"
            data-testid="results-leave"
            onClick={() => {
              store.conn.leave();
              navigate({ name: 'home' }, true);
            }}
          >
            {t('results.leave')}
          </button>
        </div>
        {toast && (
          <p className="toast" role="status" data-testid="toast">
            {toast}
          </p>
        )}
        {left !== null && (
          <p className="muted hint" data-testid="results-countdown" data-seconds={left}>
            {t('results.countdown', { n: left })}
          </p>
        )}
      </div>
    </main>
  );
}
