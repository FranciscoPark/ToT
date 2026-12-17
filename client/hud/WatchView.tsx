import { useEffect, useRef, useState } from 'react';
import { useI18n, type T } from '../i18n/index.ts';
import { useStore } from '../store/store.ts';
import { BoardWall, useWall } from './SpectatorView.tsx';
import { KO_BEAT_MS, myPlace, outThisRound, type OpponentVM } from './model.ts';
import './hud.css';

/** Out for this round, and whether the short KO beat is over (then the watching layout takes the screen). */
export function useWatching(): { out: boolean; watching: boolean; place: number | null } {
  const room = useStore((s) => s.room);
  const me = useStore((s) => s.me);
  const places = useStore((s) => s.places);
  const dead = useStore((s) => s.local.dead);
  const out = outThisRound({ room, me, places, local: { dead } });
  const [beatOver, setBeatOver] = useState(false);
  useEffect(() => {
    if (!out) {
      setBeatOver(false);
      return;
    }
    const id = setTimeout(() => setBeatOver(true), KO_BEAT_MS);
    return () => clearTimeout(id);
  }, [out]);
  return { out, watching: out && beatOver, place: myPlace({ me, places }) };
}

/** My own dead board as a small dimmed card: a snapshot of the play lane's canvas taken when watching starts. */
function OwnCard({ place, t }: { place: number | null; t: T }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const name = useStore((s) => s.room?.players.find((p) => p.id === s.me?.id)?.name ?? '');
  useEffect(() => {
    const src = document.querySelector<HTMLCanvasElement>('.game-center .board-canvas');
    const dst = ref.current;
    const ctx = dst?.getContext('2d');
    if (!src || !dst || !ctx || !src.width || !src.height) return;
    dst.width = Math.round(src.width / 4);
    dst.height = Math.round(src.height / 4);
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
  }, []);
  return (
    <figure className="spec own-card" data-testid="own-card" data-out="true">
      <figcaption className="spec-head">
        <span className="opp-name" title={name}>{name}</span>
        <span className="opp-wins">{t('hud.you')}</span>
      </figcaption>
      <div className="own-card-board">
        <canvas ref={ref} aria-hidden="true" />
        <span className="opp-out">
          <span className="opp-out-label">KO</span>
          {place !== null && <span className="opp-out-place">{t('hud.place', { n: place })}</span>}
        </span>
      </div>
    </figure>
  );
}

/**
 * After my elimination: first a beat with the KO and my rank over my own board, then the remaining boards take the
 * centre (live first, out ones dimmed with rank, who aims at whom), my board a small card. The play lane's field
 * stays mounted underneath (hidden), so nothing about the round or the reconnect logic changes; the next countdown
 * clears my place and this disappears.
 */
export function WatchBody({ list, place, t }: { list: OpponentVM[]; place: number | null; t: T }) {
  return <BoardWall list={list} t={t} className="watch-view" extra={<OwnCard place={place} t={t} />} />;
}

export function WatchLayer() {
  const { t } = useI18n();
  const { out, watching, place } = useWatching();
  const list = useWall();
  if (!out) return null;
  if (!watching)
    return (
      <div className="hud-overlay ko-beat" data-testid="ko-beat" role="status">
        <div className="hud-card ko-beat-card">
          <span className="ko-beat-ko">KO</span>
          {place !== null && <span className="ko-beat-place">{t('hud.place', { n: place })}</span>}
          <span className="hud-card-foot">{t('hud.koWatching')}</span>
        </div>
      </div>
    );
  return <WatchBody list={list} place={place} t={t} />;
}
