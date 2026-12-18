import { useEffect, useRef, useState } from 'react';
import { HANDICAP_STEPS, type HandicapStep, MAX_PLAYERS, MAX_WINS_TO_MATCH, MIN_WINS_TO_MATCH, type PlayerView, TARGET_MODES, type TargetMode } from '../../shared/index.ts';
import { inviteUrl, navigate } from '../app/router.ts';
import { errorText, type MessageKey, useI18n } from '../i18n/index.ts';
import { send, store, useStore } from '../store/store.ts';
import { canStart, handicapLabel, matchMinutes, readyHintKey, readyPlayers, ROOM_TOAST_ERRORS, seatSlots, startHint, toggleTargeting } from './forms.ts';
import { HowToPlayButton } from './HowToPlay.tsx';
import './lobby.css';

/** Waiting room: seats and ready state, host settings, invite link, spectators, start. */
export function RoomScreen() {
  const { t } = useI18n();
  const room = useStore((s) => s.room);
  const me = useStore((s) => s.me);
  const lanUrls = useStore((s) => s.lanUrls);
  const lastError = useStore((s) => s.lastError);
  const [hostNote, setHostNote] = useState<string | null>(null);
  const prevHost = useRef<string | null>(null);

  // Tell everyone when the host badge moves (the host left).
  useEffect(() => {
    if (!room) return;
    const was = prevHost.current;
    prevHost.current = room.hostId;
    if (was && was !== room.hostId) {
      const h = [...room.players, ...room.spectators].find((p) => p.id === room.hostId);
      if (h) setHostNote(t('room.hostMoved', { name: h.name }));
    }
  }, [room?.hostId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hostNote) return;
    const id = setTimeout(() => setHostNote(null), 5000);
    return () => clearTimeout(id);
  }, [hostNote]);

  // Refusals worth showing (not the host, not enough players...) for a few seconds.
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!lastError || !ROOM_TOAST_ERRORS.includes(lastError.code)) return;
    setToast(errorText(t, lastError.code));
    store.clearError();
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [lastError]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!room || !me) return <main className="lobby lb-room-screen" data-testid="room" />;
  const isHost = room.hostId === me.id;
  const mine = room.players.find((p) => p.id === me.id);
  const url = inviteUrl(room.code, lanUrls);
  const ready = readyPlayers(room).length;
  const startable = canStart(room, me.id);
  const hint = startHint(room, me.id);
  const leave = () => {
    store.conn.leave();
    navigate({ name: 'home' }, true);
  };

  return (
    <main className="lobby lb-room-screen" data-testid="room" data-host={isHost ? 'me' : 'other'}>
      <header className="lb-room-head">
        <div>
          <p className="eyebrow">{t('room.code')}</p>
          <p className="lb-room-code" data-testid="room-code">
            {room.code}
          </p>
        </div>
        <InviteLink url={url} />
        <HowToPlayButton />
        <button type="button" className="lb-btn ghost" data-testid="leave" onClick={leave}>
          {t('room.leave')}
        </button>
      </header>

      {(hostNote || toast) && (
        <p className="toast" role="status" data-testid="toast">
          {toast ?? hostNote}
        </p>
      )}

      <div className="room-grid">
        <section className="lb-panel" aria-labelledby="players-h">
          <div className="panel-head">
            <h2 id="players-h">{t('room.players', { n: room.players.length, max: MAX_PLAYERS })}</h2>
            <span className="muted" data-testid="ready-count">
              {t('room.readyCount', { n: ready, total: room.players.length })}
            </span>
          </div>
          <ul className="lb-seats" data-testid="players">
            {isHost && (
              <li className="lb-seat-head" aria-hidden="true">
                <span className="lb-hc-heads">
                  <span>{t('room.handicap.send')}</span>
                  <span>{t('room.handicap.receive')}</span>
                </span>
              </li>
            )}
            {seatSlots(room).map((p, i) =>
              p ? <SeatRow key={p.id} p={p} meId={me.id} hostId={room.hostId} isHost={isHost} /> : (
                <li key={`empty-${i}`} className="lb-seat empty">
                  <span className="lb-seat-no">{i + 1}</span>
                  <span className="muted">{t('room.emptySeat')}</span>
                </li>
              ),
            )}
          </ul>

          <div className="room-actions">
            {mine ? (
              <button
                type="button"
                className={mine.ready ? 'lb-btn' : 'lb-btn primary'}
                data-testid="ready"
                aria-pressed={mine.ready}
                onClick={() => send({ t: 'ready', ready: !mine.ready })}
              >
                {mine.ready ? t('room.unready') : t('room.ready')}
              </button>
            ) : (
              <p className="muted" data-testid="spectating-note">
                {t('room.spectating')}
              </p>
            )}
            {isHost && (
              <button type="button" className="lb-btn primary" data-testid="start" disabled={!startable} onClick={() => send({ t: 'start' })}>
                {t('room.start')}
              </button>
            )}
          </div>
          {readyHintKey(mine) && (
            <p className="muted hint" data-testid="ready-hint">
              {t('room.readyHint')}
            </p>
          )}
          <p className="muted hint" data-testid="start-hint">
            {t(hint.key, 'n' in hint ? { n: hint.n } : undefined)}
          </p>
        </section>

        <div className="room-side">
          <SettingsPanel isHost={isHost} />
        <section className="lb-panel spectators" data-testid="spectators" aria-labelledby="spec-h">
            <h2 id="spec-h">{t('room.spectators', { n: room.spectators.length })}</h2>
            {room.spectators.length === 0 ? (
              <p className="muted">{t('room.noSpectators')}</p>
            ) : (
              <ul className="chips">
                {room.spectators.map((s) => (
                  <li key={s.id} className={s.connected ? 'lb-chip' : 'lb-chip off'}>
                    {s.name}
                    {s.id === me.id && <small>{t('room.you')}</small>}
                    {s.id === room.hostId && <b className="badge host">{t('room.host')}</b>}
                  </li>
                ))}
              </ul>
            )}
            {mine ? (
              <button type="button" className="lb-btn ghost small" data-testid="to-spectate" onClick={() => send({ t: 'spectate', on: true })}>
                {t('room.watch')}
              </button>
            ) : (
              <button
                type="button"
                className="lb-btn ghost small"
                data-testid="to-seat"
                disabled={room.players.length >= MAX_PLAYERS}
                title={room.players.length >= MAX_PLAYERS ? t('room.noSeat') : undefined}
                onClick={() => send({ t: 'spectate', on: false })}
              >
                {t('room.sit')}
              </button>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

function SeatRow({ p, meId, hostId, isHost }: { p: PlayerView; meId: string; hostId: string; isHost: boolean }) {
  const { t } = useI18n();
  const handicapped = p.handicap.send !== 1 || p.handicap.receive !== 1;
  const setHandicap = (patch: Partial<PlayerView['handicap']>) => send({ t: 'handicap', player: p.id, handicap: { ...p.handicap, ...patch } });
  return (
    <li className={`lb-seat${p.id === meId ? ' me' : ''}${p.connected ? '' : ' off'}`} data-testid="seat" data-name={p.name} data-ready={p.ready} data-host={p.id === hostId}>
      <span className="lb-seat-no">{p.seat + 1}</span>
      <span className="lb-seat-name">
        <span className="seat-text" title={p.name}>
          {p.name}
        </span>
        {p.id === meId && <small>{t('room.you')}</small>}
        {p.id === hostId && (
          <b className="badge host" data-testid="host-badge">
            {t('room.host')}
          </b>
        )}
      </span>
      <span className="seat-state">
        {!p.connected ? (
          <b className="badge warn">{t('room.offline')}</b>
        ) : p.ready ? (
          <b className="badge ok">{t('room.isReady')}</b>
        ) : (
          <span className="muted">{t('room.notReady')}</span>
        )}
      </span>
      <span className="lb-seat-handicap">
        {isHost ? (
          <>
            <HandicapSelect which="send" value={p.handicap.send} name={p.name} onChange={(v) => setHandicap({ send: v })} />
            <HandicapSelect which="receive" value={p.handicap.receive} name={p.name} onChange={(v) => setHandicap({ receive: v })} />
          </>
        ) : (
          handicapped && (
            <>
              {p.handicap.send !== 1 && <b className="badge">{t('room.handicap.badgeSend', { pct: handicapLabel(p.handicap.send) })}</b>}
              {p.handicap.receive !== 1 && <b className="badge">{t('room.handicap.badgeReceive', { pct: handicapLabel(p.handicap.receive) })}</b>}
            </>
          )
        )}
      </span>
    </li>
  );
}

/** Off / 75% / 50% for one direction of one player (the host's control). */
function HandicapSelect({ which, value, name, onChange }: { which: 'send' | 'receive'; value: HandicapStep; name: string; onChange: (v: HandicapStep) => void }) {
  const { t } = useI18n();
  return (
    <label className="lb-hc">
      <span className="lb-hc-label" aria-hidden="true">
        {t(which === 'send' ? 'room.handicap.send' : 'room.handicap.receive')}
      </span>
    <select
      className="lb-select"
      data-testid={`handicap-${which}`}
      value={String(value)}
      aria-label={`${name}: ${t(which === 'send' ? 'room.handicap.send' : 'room.handicap.receive')}`}
      onChange={(e) => onChange(Number(e.target.value) as HandicapStep)}
    >
      {HANDICAP_STEPS.map((s) => (
        <option key={s} value={String(s)}>
          {s === 1 ? t('room.handicap.off') : handicapLabel(s)}
        </option>
      ))}
    </select>
    </label>
  );
}

function SettingsPanel({ isHost }: { isHost: boolean }) {
  const { t } = useI18n();
  const settings = useStore((s) => s.room?.settings);
  if (!settings) return null;
  const wins = Array.from({ length: MAX_WINS_TO_MATCH - MIN_WINS_TO_MATCH + 1 }, (_, i) => MIN_WINS_TO_MATCH + i);
  return (
    <section className="lb-panel" aria-labelledby="settings-h" data-testid="settings-panel">
      <div className="panel-head">
        <h2 id="settings-h">{t('room.settings')}</h2>
        {!isHost && <span className="muted">{t('room.settingsReadonly')}</span>}
      </div>

      <fieldset className="setting" disabled={!isHost}>
        <legend>{t('room.wins')}</legend>
        <div className="lb-segmented" role="radiogroup" aria-label={t('room.wins')}>
          {wins.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={settings.winsToMatch === n}
              data-testid={`wins-${n}`}
              onClick={() => send({ t: 'settings', settings: { winsToMatch: n } })}
            >
              {n}
            </button>
          ))}
        </div>
        <p className="muted hint" data-testid="match-length">
          {(() => {
            const [lo, hi] = matchMinutes(settings.winsToMatch);
            return t('room.wins.estimate', { n: settings.winsToMatch, lo, hi });
          })()}
        </p>
      </fieldset>

      <fieldset className="setting" disabled={!isHost}>
        <legend>{t('room.targeting')}</legend>
        <div className="lb-checks">
          {TARGET_MODES.map((m: TargetMode) => {
            const on = settings.allowedTargeting.includes(m);
            const last = on && settings.allowedTargeting.length === 1;
            return (
              <label key={m} className="lb-check">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={last || !isHost}
                  data-testid={`target-${m}`}
                  onChange={() => send({ t: 'settings', settings: { allowedTargeting: toggleTargeting(settings.allowedTargeting, m, TARGET_MODES) } })}
                />
                <span>{t(`room.target.${m}` as MessageKey)}</span>
              </label>
            );
          })}
        </div>
        <p className="muted hint">{t('room.targeting.hint')}</p>
      </fieldset>

      <fieldset className="setting" disabled={!isHost}>
        <legend>{t('room.tspin')}</legend>
        <div className="lb-segmented" role="radiogroup" aria-label={t('room.tspin')}>
          <button type="button" role="radio" aria-checked={!settings.tspinBonus} data-testid="tspin-off" onClick={() => send({ t: 'settings', settings: { tspinBonus: false } })}>
            {t('room.tspin.off')}
          </button>
          <button type="button" role="radio" aria-checked={settings.tspinBonus} data-testid="tspin-on" onClick={() => send({ t: 'settings', settings: { tspinBonus: true } })}>
            {t('room.tspin.on')}
          </button>
        </div>
      </fieldset>
    </section>
  );
}

function InviteLink({ url }: { url: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state === 'idle') return;
    const id = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(id);
  }, [state]);
  const copy = async () => {
    input.current?.select();
    try {
      // The LAN address is plain http (not a secure context), so the async clipboard may be missing.
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(url);
      else if (!document.execCommand('copy')) throw new Error('copy');
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="invite">
      <label className="eyebrow" htmlFor="invite-url">
        {t('room.invite')}
      </label>
      <div className="invite-row">
        <input id="invite-url" ref={input} className="lb-input" data-testid="invite-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="lb-btn" data-testid="copy-invite" onClick={copy}>
          {state === 'copied' ? t('room.copied') : t('room.copy')}
        </button>
      </div>
      {state === 'failed' && (
        <p className="field-msg error" role="alert">
          {t('room.copyFailed')}
        </p>
      )}
    </div>
  );
}
