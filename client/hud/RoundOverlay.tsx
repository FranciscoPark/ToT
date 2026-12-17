import { useI18n, type T } from '../i18n/index.ts';
import { store, useStore } from '../store/store.ts';
import { iAmOut, myPlace, overlayOf, type OverlayVM, type RankRow } from './model.ts';
import { useNow } from './useNow.ts';
import './hud.css';

function Ranking({ rows, t }: { rows: RankRow[]; t: T }) {
  return (
    <table className="ranking" data-testid="ranking">
      <thead>
        <tr>
          <th>{t('hud.rank')}</th>
          <th>{t('hud.player')}</th>
          <th>{t('hud.sent')}</th>
          <th>{t('hud.winsCol')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-me={r.me} data-place={r.place}>
            <td>{r.place}</td>
            <td>{r.name}</td>
            <td>{t('hud.lines', { n: r.sent })}</td>
            <td>{r.wins}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OverlayView({ o, t }: { o: OverlayVM; t: T }) {
  switch (o.kind) {
    case 'countdown':
      return (
        <div className="overlay overlay-count" data-testid="countdown" role="status" aria-live="assertive">
          <span className="count-n" key={o.n}>
            {o.n}
          </span>
        </div>
      );
    case 'go':
      return (
        <div className="overlay overlay-count" data-testid="go" aria-hidden="true">
          <span className="count-n count-go">{t('hud.go')}</span>
        </div>
      );
    case 'round':
      return (
        <div className="overlay overlay-card" data-testid="round-result" role="dialog" aria-label={t('hud.roundResult')}>
          <div className="card">
            <h2>{o.winner ? t('hud.roundWinner', { name: o.winner }) : t('hud.draw')}</h2>
            <Ranking rows={o.rows} t={t} />
            <p className="card-foot">{o.matchOver ? t('hud.matchOver') : o.nextInSec !== null ? t('hud.nextRound', { n: o.nextInSec }) : ''}</p>
          </div>
        </div>
      );
    case 'match':
      return (
        <div className="overlay overlay-card" data-testid="match-result" role="dialog" aria-label={t('hud.matchResult')}>
          <div className="card card-match">
            <p className="card-kicker">{t('hud.matchResult')}</p>
            <h2>{t('hud.matchWinner', { name: o.winner })}</h2>
            {o.rows.length > 0 && <Ranking rows={o.rows} t={t} />}
          </div>
        </div>
      );
    default:
      return null;
  }
}

/** Countdown, "go", KO banner, round result (5 s) and match result overlays. */
export function RoundOverlay() {
  const { t } = useI18n();
  const state = useStore((s) => s);
  const phase = state.room?.phase;
  const now = useNow(phase === 'countdown' || phase === 'playing' || phase === 'roundEnd', 100);
  const o = overlayOf(state, now, (ms) => store.conn.toLocal(ms));
  const out = iAmOut(state) && phase === 'playing' && o.kind === 'none';
  const place = myPlace(state);
  return (
    <>
      <OverlayView o={o} t={t} />
      {out && (
        <div className="ko-banner" data-testid="ko" role="status">
          <span className="ko-label">KO</span>
          {place !== null && <span className="ko-place">{t('hud.place', { n: place })}</span>}
          <span className="ko-note">{t('hud.koWatching')}</span>
        </div>
      )}
    </>
  );
}
