import { useI18n } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import { ColourBoard } from './MiniBoard.tsx';
import { opponents } from './model.ts';
import './hud.css';

/** What a spectator sees in the centre: every board (no own board), larger, with name, wins, who each aims at, and rank when out. */
export function SpectatorView() {
  const { t } = useI18n();
  const all = opponents(useStore((s) => s));
  return (
    <div className="spectator-view" data-testid="spectator-view" data-count={all.length} style={{ ['--n' as string]: Math.max(1, all.length) }}>
      {all.map((o) => (
        <figure className="spec" key={o.id} data-out={o.place !== null} data-testid={`spec-${o.name}`}>
          <figcaption className="spec-head">
            <span className="opp-name">{o.name}</span>
            <span className="opp-wins">{t('hud.wins', { n: o.wins })}</span>
            {o.aimsAt && o.place === null && <span className="spec-aim">→ {o.aimsAt}</span>}
          </figcaption>
          <div className="opp-frame">
            <ColourBoard cells={o.cells} />
            {o.pending > 0 && o.place === null && <span className="opp-pending">{o.pending}</span>}
            {o.place !== null && (
              <span className="opp-out">
                <span className="opp-out-label">KO</span>
                <span className="opp-out-place">{t('hud.place', { n: o.place })}</span>
              </span>
            )}
          </div>
        </figure>
      ))}
    </div>
  );
}
