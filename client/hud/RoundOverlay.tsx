import { useI18n, type T } from '../i18n/index.ts';
import { store, useStore } from '../store/store.ts';
import { getTally } from '../lobby/tally.ts';
import { overlayOf, type OverlayVM, type RankRow } from './model.ts';
import { useNow } from './useNow.ts';
import { WatchLayer } from './WatchView.tsx';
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
            <td>{r.name ?? t('hud.leftName')}</td>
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
        <div className="hud-overlay" data-testid="countdown" role="status" aria-live="assertive">
          <span className="hud-count" key={o.n}>
            {o.n}
          </span>
        </div>
      );
    case 'go':
      return (
        <div className="hud-overlay" data-testid="go" aria-hidden="true">
          <span className="hud-count hud-count-go">{t('hud.go')}</span>
        </div>
      );
    case 'round':
      return (
        <div className="hud-overlay hud-overlay-card" data-testid="round-result" role="dialog" aria-label={t('hud.roundResult')}>
          <div className="hud-card">
            <h2>{o.winner ? t('hud.roundWinner', { name: o.winner }) : t('hud.draw')}</h2>
            <Ranking rows={o.rows} t={t} />
            <p className="hud-card-foot">{o.matchOver ? t('hud.matchOver') : o.nextInSec !== null ? t('hud.nextRound', { n: o.nextInSec }) : ''}</p>
          </div>
        </div>
      );
    case 'match':
      return (
        <div className="hud-overlay hud-overlay-card" data-testid="match-result" role="dialog" aria-label={t('hud.matchResult')}>
          <div className="hud-card hud-card-match">
            <p className="hud-card-kicker">{t('hud.matchResult')}</p>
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
  const room = useStore((s) => s.room);
  const round = useStore((s) => s.round);
  const me = useStore((s) => s.me);
  const roundEnd = useStore((s) => s.roundEnd);
  const matchEnd = useStore((s) => s.matchEnd);
  const phase = room?.phase;
  // Ticks only while something time-based can be on screen: the countdown, the result's own countdown, and the
  // first moments of a round ("go"). A round in full swing does not re-render this at all.
  const justStarted = phase === 'playing' && !!round && Date.now() - store.conn.toLocal(round.startAt) < 1500;
  const now = useNow(phase === 'countdown' || phase === 'roundEnd' || justStarted, 100);
  const o = overlayOf({ room, round, me, roundEnd, matchEnd }, now, (ms) => store.conn.toLocal(ms), getTally());
  return (
    <>
      <WatchLayer />
      <OverlayView o={o} t={t} />
    </>
  );
}
