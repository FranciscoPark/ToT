import { type FormEvent, useEffect, useRef, useState } from 'react';
import { NAME_MAX_LENGTH, ROOM_CODE_LENGTH } from '../../shared/index.ts';
import { navigate } from '../app/router.ts';
import { errorText, LANGS, type MessageKey, useI18n } from '../i18n/index.ts';
import { store, useStore } from '../store/store.ts';
import { HowToPlayButton } from './HowToPlay.tsx';
import { checkCode, checkName, errorField, normalizeCode } from './forms.ts';
import { loadName, saveName } from './prefs.ts';
import './lobby.css';

type Pending = { at: number; spectate: boolean };
interface Shown {
  field: 'name' | 'code' | 'form';
  /** Message key, or a server error code to translate with errorText. */
  key?: MessageKey;
  code?: string;
  params?: Record<string, string | number>;
}

/**
 * Home and invite link (`/r/CODE`): nickname, create room, join by code, practice, settings. Also the landing
 * place after a reload: a saved session is resumed here, and screens switch to the room as soon as the server's
 * welcome arrives (App follows room.phase).
 */
export function HomeScreen({ joinCode }: { joinCode: string | null }) {
  const { t, lang, setLang } = useI18n();
  const conn = store.conn;
  const status = useStore((s) => s.conn.status);
  const lastError = useStore((s) => s.lastError);

  const [name, setName] = useState(loadName);
  const [typedCode, setTypedCode] = useState(joinCode ?? '');
  const [pending, setPending] = useState<Pending | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const mountedAt = useRef(Date.now());
  // Another tab with this tab's token took the seat (e.g. "Duplicate tab"): say so, and offer to take it back here.
  // Never resumed by itself (the saved session is gone), or the two tabs would take the seat from each other forever.
  const [replaced, setReplaced] = useState(() => conn.replacedRoom);
  // The room whose seat was given up after the link stayed down: offered for a rejoin below.
  const [lostRoom, setLostRoom] = useState<{ code: string; name: string } | null>(null);
  const [offerSpectate, setOfferSpectate] = useState(false);
  // The server was updated since this page loaded (badVersion): only a reload helps. Said once, with a reload button.
  const [outdated, setOutdated] = useState(false);
  const saved = conn.savedSession;
  const [resuming, setResuming] = useState(() => !!saved && (!joinCode || joinCode === saved.code));
  const nameRef = useRef<HTMLInputElement>(null);
  const code = joinCode ?? typedCode;

  // Back here after the link died for good (grace over) or never worked: normalise the connection and say so.
  useEffect(() => {
    if (status === 'lost') {
      const gone = conn.lostRoom;
      const wrongBuild = conn.outdated;
      conn.leave();
      setResuming(false);
      setPending(null);
      if (wrongBuild) {
        setLostRoom(null);
        setShown(null);
        setOutdated(true);
        return;
      }
      setLostRoom(gone);
      setShown(gone ? null : { field: 'form', key: resuming ? 'home.sessionExpired' : 'home.lost' });
    }
  }, [status, conn, resuming]);

  // A saved session (reload inside a room): rejoin it, the room screen takes over on welcome.
  useEffect(() => {
    // The `replaced` error that brought this tab here is told by the panel below, not again on every visit home.
    if (store.get().lastError?.code === 'replaced') store.clearError();
    if (resuming && status === 'idle') conn.resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The server refused something we sent: show it at the right field and reset the half-open connection.
  useEffect(() => {
    if (!lastError || lastError.at < mountedAt.current) return;
    if (lastError.code === 'badVersion') {
      // The lost state above says it, with the reload button.
      store.clearError();
      return;
    }
    if (lastError.code === 'replaced') {
      // Taken over while resuming here: the panel says it, nothing more to reset.
      store.clearError();
      setResuming(false);
      setPending(null);
      setReplaced(conn.replacedRoom);
      return;
    }
    if (lastError.at < (pending?.at ?? Infinity)) {
      if (resuming) {
        setResuming(false);
        setShown({ field: 'form', key: 'home.sessionExpired' });
      }
      return;
    }
    const field = errorField(lastError.code);
    setShown(lastError.code === 'nameTaken' && lastError.detail === 'held' ? { field, key: 'home.nameHeld' } : { field, code: lastError.code });
    setOfferSpectate(lastError.code === 'roomFull' && !pending?.spectate);
    setPending(null);
    store.clearError();
    conn.leave();
  }, [lastError, pending, conn, resuming]);

  const submit = (kind: 'create' | 'join', spectate = false) => {
    setShown(null);
    setOfferSpectate(false);
    const n = checkName(name);
    if (!n.ok) {
      setShown({ field: 'name', key: `form.name.${n.reason}` as MessageKey, params: { max: NAME_MAX_LENGTH } });
      nameRef.current?.focus();
      return;
    }
    let target = '';
    if (kind === 'join') {
      const c = checkCode(code);
      if (!c.ok) {
        setShown({ field: 'code', key: `form.code.${c.reason}` as MessageKey });
        return;
      }
      target = c.code;
    }
    saveName(n.name);
    // Going on without the room the other tab has (the notice stays while the form is still wrong).
    setReplaced(null);
    store.clearError();
    setPending({ at: Date.now(), spectate });
    if (kind === 'create') conn.create(n.name);
    else conn.join(target, n.name, spectate || undefined);
  };

  const rejoin = (spectate: boolean) => {
    if (!lostRoom) return;
    store.clearError();
    setShown(null);
    setPending({ at: Date.now(), spectate });
    conn.join(lostRoom.code, lostRoom.name, spectate || undefined);
    setLostRoom(null);
  };

  const takeBack = () => {
    store.clearError();
    setShown(null);
    setReplaced(null);
    if (conn.takeBack()) setResuming(true);
  };

  const dismissReplaced = () => {
    conn.dismissReplaced();
    setReplaced(null);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(joinCode || typedCode ? 'join' : 'create');
  };

  const busy = pending !== null || status === 'connecting';
  const message = (field: Shown['field']) => {
    if (!shown || shown.field !== field) return null;
    if (shown.key) return t(shown.key, shown.params);
    return shown.code ? errorText(t, shown.code) : null;
  };
  const nameErr = message('name');
  const codeErr = message('code');
  const formErr = message('form');

  if (resuming && !shown) {
    return (
      <main className="lobby lb-home-screen" data-testid="home" data-state="resuming">
        <div className="home-card">
          <h1 className="lb-wordmark">{t('app.name')}</h1>
          <p className="muted" role="status" data-testid="resuming">
            {t('home.resuming')}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="lobby lb-home-screen" data-testid="home">
      <div className="home-card">
        <header className="home-head">
          <h1 className="lb-wordmark">{t('app.name')}</h1>
          <p className="muted">{t('home.tagline')}</p>
        </header>

        {lostRoom && (
          <div className="lost-panel" role="alert" data-testid="lost-panel">
            <p>
              <strong>{t('home.seatLost', { code: lostRoom.code })}</strong>
            </p>
            <div className="lost-actions">
              <button type="button" className="lb-btn primary" data-testid="rejoin" onClick={() => rejoin(false)}>
                {t('home.rejoin')}
              </button>
              <button type="button" className="lb-btn" data-testid="rejoin-spectator" onClick={() => rejoin(true)}>
                {t('home.joinAsSpectator')}
              </button>
              <button type="button" className="lb-btn ghost" data-testid="lost-home" onClick={() => setLostRoom(null)}>
                {t('home.toHome')}
              </button>
            </div>
          </div>
        )}

        {outdated && (
          <div className="lost-panel" role="alert" data-testid="outdated-panel">
            <p>
              <strong>{t('conn.outdated')}</strong>
            </p>
            <div className="lost-actions">
              <button type="button" className="lb-btn primary" data-testid="reload" onClick={() => location.reload()}>
                {t('conn.reload')}
              </button>
            </div>
          </div>
        )}

        {replaced && (
          <div className="lost-panel" role="alert" data-testid="replaced-panel">
            <p>
              <strong>{t('home.replaced', { code: replaced.code })}</strong>
            </p>
            <p className="muted">{t('home.replacedHint')}</p>
            <div className="lost-actions">
              <button type="button" className="lb-btn primary" data-testid="take-back" onClick={takeBack}>
                {t('home.takeBack')}
              </button>
              <button type="button" className="lb-btn ghost" data-testid="replaced-home" onClick={dismissReplaced}>
                {t('home.toHome')}
              </button>
            </div>
          </div>
        )}

        {joinCode && (
          <p className="invite-note" data-testid="invite-note">
            <strong>{t('home.invited', { code: joinCode })}</strong>
            <span>{t('home.invitedHint')}</span>
          </p>
        )}

        <form className="home-form" onSubmit={onSubmit} noValidate>
          <label className="lb-field">
            <span className="field-label">{t('home.name')}</span>
            <input
              ref={nameRef}
              className="lb-input"
              data-testid="name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('home.namePlaceholder', { max: NAME_MAX_LENGTH })}
              autoComplete="off"
              autoFocus
              maxLength={NAME_MAX_LENGTH * 2}
              aria-invalid={nameErr ? true : undefined}
              aria-describedby="name-msg"
            />
            <span id="name-msg" className={nameErr ? 'field-msg error' : 'field-msg'} role={nameErr ? 'alert' : undefined} data-testid="name-error">
              {nameErr ?? t('home.nameHelp', { max: NAME_MAX_LENGTH })}
            </span>
          </label>

          {!joinCode && (
            <div className="home-actions">
              <button type="button" className="lb-btn primary" data-testid="create" disabled={busy} onClick={() => submit('create')}>
                {t('home.create')}
              </button>
            </div>
          )}

          {!joinCode && (
            <div className="divider" aria-hidden="true">
              <span>{t('home.joinTitle')}</span>
            </div>
          )}

          <div className="join-row">
            {!joinCode && (
              <label className="lb-field code-field">
                <span className="field-label">{t('home.code')}</span>
                <input
                  className="lb-input code-input"
                  data-testid="code-input"
                  value={typedCode}
                  onChange={(e) => setTypedCode(normalizeCode(e.target.value))}
                  onPaste={(e) => {
                    e.preventDefault();
                    setTypedCode(normalizeCode(e.clipboardData.getData('text')));
                  }}
                  placeholder={t('home.codePlaceholder')}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={ROOM_CODE_LENGTH * 6}
                  aria-invalid={codeErr ? true : undefined}
                  aria-describedby="code-msg"
                />
              </label>
            )}
            <button
              type="button"
              className={joinCode ? 'lb-btn primary wide' : 'lb-btn'}
              data-testid="join"
              disabled={busy}
              onClick={() => submit('join')}
            >
              {t('home.join')}
            </button>
          </div>
          <span id="code-msg" className={codeErr ? 'field-msg error' : 'field-msg'} role={codeErr ? 'alert' : undefined} data-testid="code-error">
            {codeErr}
          </span>

          {joinCode ? (
            <button type="button" className="lb-btn ghost wide" data-testid="join-spectator" disabled={busy} onClick={() => submit('join', true)}>
              {t('home.watchOnly')}
            </button>
          ) : (
            offerSpectate && (
              <button type="button" className="lb-btn" data-testid="join-spectator" disabled={busy} onClick={() => submit('join', true)}>
                {t('home.joinAsSpectator')}
              </button>
            )
          )}

          {busy && (
            <p className="muted" role="status" data-testid="busy">
              {t('home.connecting')}
            </p>
          )}
          {formErr && (
            <p className="form-error" role="alert" data-testid="form-error">
              {formErr}
            </p>
          )}
        </form>

        <footer className="home-foot">
          {joinCode ? (
            <button type="button" className="link" onClick={() => navigate({ name: 'home' })}>
              {t('home.otherRoom')}
            </button>
          ) : (
            <>
              <button type="button" className="lb-btn ghost" data-testid="practice" onClick={() => navigate({ name: 'practice' })}>
                {t('home.practice')}
              </button>
              <HowToPlayButton />
              <button type="button" className="lb-btn ghost" data-testid="open-settings" onClick={() => navigate({ name: 'settings' })}>
                {t('home.settings')}
              </button>
            </>
          )}
        </footer>

        <div className="home-lang" role="radiogroup" aria-label={t('settings.language')} data-testid="home-lang">
          {LANGS.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={lang === l.id} data-testid={`home-lang-${l.id}`} lang={l.id} onClick={() => setLang(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
