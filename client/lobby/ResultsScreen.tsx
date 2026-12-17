import { navigate } from '../app/router.ts';
import { useI18n } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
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
  if (!room || !me) return <main className="lobby results-screen" data-testid="results" />;

  const tally = getTally();
  const wins = (id: string) => matchEnd?.wins[id] ?? room.players.find((p) => p.id === id)?.wins ?? 0;
  const rows = [...room.players].sort((a, b) => wins(b.id) - wins(a.id) || (tally.sent[b.id] ?? 0) - (tally.sent[a.id] ?? 0) || a.seat - b.seat);
  // Equal wins share a rank.
  const ranks = rows.map((p, i) => (i > 0 && wins(rows[i - 1].id) === wins(p.id) ? 0 : i + 1));
  for (let i = 1; i < ranks.length; i++) if (ranks[i] === 0) ranks[i] = ranks[i - 1];
  const winnerId = matchEnd?.winner ?? rows[0]?.id;
  const winner = room.players.find((p) => p.id === winnerId);
  const mine = room.players.find((p) => p.id === me.id);
  const asked = room.players.filter((p) => p.ready).length;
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
              <tr key={p.id} data-testid="result-row" data-name={p.name} className={p.id === winnerId ? 'winner' : undefined}>
                <td>{ranks[i]}</td>
                <td>
                  {p.name}
                  {p.id === me.id && <small className="you">{t('room.you')}</small>}
                  {p.id === room.hostId && <b className="badge host">{t('room.host')}</b>}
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
      </div>
    </main>
  );
}
