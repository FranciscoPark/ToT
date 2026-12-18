import { useEffect, useState } from 'react';
import { navigate } from '../app/router.ts';
import { LANGS, type MessageKey, useI18n } from '../i18n/index.ts';
import { type GameKey, type Handling, loadHandling, saveHandling } from '../settings/handling.ts';
import { loadSound, saveSound, type SoundPrefs } from '../settings/sound.ts';
import { getTheme, setTheme, THEMES, type ThemeId } from '../theme/theme.ts';
import { bindKey, GAME_KEYS, keyLabel, MAX_KEYS_PER_ACTION, RANGES, resetHandling, resetKeys, setNumber, unbindKey } from './handlingForm.ts';
import './lobby.css';

/** Settings: key bindings, DAS/ARR/SDF, sound, theme, language. Everything is stored per browser as it changes. */
export function SettingsScreen() {
  const { t, lang, setLang } = useI18n();
  const [handling, setHandling] = useState<Handling>(loadHandling);
  const [sound, setSound] = useState<SoundPrefs>(loadSound);
  const [theme, setThemeState] = useState<ThemeId>(getTheme);

  const changeHandling = (h: Handling) => {
    setHandling(h);
    saveHandling(h);
  };
  const changeSound = (s: SoundPrefs) => {
    setSound(s);
    saveSound(s);
  };

  return (
    <main className="lobby settings-screen" data-testid="settings">
      <header className="settings-head">
        <button type="button" className="lb-btn ghost" data-testid="settings-back" onClick={() => navigate({ name: 'home' })}>
          ← {t('settings.back')}
        </button>
        <h1>{t('settings.title')}</h1>
      </header>

      <div className="settings-grid">
        <KeysPanel handling={handling} onChange={changeHandling} />

        <div className="settings-col">
          <section className="lb-panel" aria-labelledby="handling-h">
            <h2 id="handling-h">{t('settings.handling')}</h2>
            <Slider
              label={t('settings.das')}
              testId="das"
              value={handling.dasMs}
              range={RANGES.dasMs}
              display={t('settings.ms', { n: handling.dasMs })}
              onChange={(v) => changeHandling(setNumber(handling, 'dasMs', v))}
            />
            <Slider
              label={t('settings.arr')}
              testId="arr"
              value={handling.arrMs}
              range={RANGES.arrMs}
              display={handling.arrMs === 0 ? t('settings.arr.instant') : t('settings.ms', { n: handling.arrMs })}
              onChange={(v) => changeHandling(setNumber(handling, 'arrMs', v))}
            />
            <Slider
              label={t('settings.sdf')}
              testId="sdf"
              value={handling.sdf}
              range={RANGES.sdf}
              display={t('settings.times', { n: handling.sdf })}
              onChange={(v) => changeHandling(setNumber(handling, 'sdf', v))}
            />
          </section>

          <section className="lb-panel" aria-labelledby="sound-h">
            <h2 id="sound-h">{t('settings.sound')}</h2>
            <Slider
              label={t('settings.volume')}
              testId="volume"
              value={Math.round(sound.volume * 100)}
              range={{ min: 0, max: 100, step: 5 }}
              display={`${Math.round(sound.volume * 100)}%`}
              onChange={(v) => changeSound({ ...sound, volume: v / 100 })}
            />
            <label className="lb-check">
              <input type="checkbox" data-testid="mute" checked={sound.muted} onChange={(e) => changeSound({ ...sound, muted: e.target.checked })} />
              <span>{t('settings.mute')}</span>
            </label>
          </section>

          <section className="lb-panel" aria-labelledby="theme-h">
            <h2 id="theme-h">{t('settings.theme')}</h2>
            <div className="theme-picker" role="radiogroup" aria-label={t('settings.theme')}>
              {THEMES.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={theme === id}
                  data-theme={id}
                  data-testid={`theme-${id}`}
                  className="theme-card"
                  onClick={() => {
                    setTheme(id);
                    setThemeState(id);
                  }}
                >
                  <span className="lb-theme-swatch" aria-hidden="true">
                    <i /> <i /> <i />
                  </span>
                  <span>{t(`settings.theme.${id}` as MessageKey)}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="lb-panel" aria-labelledby="lang-h">
            <h2 id="lang-h">{t('settings.language')}</h2>
            <div className="lb-segmented" role="radiogroup" aria-label={t('settings.language')}>
              {LANGS.map((l) => (
                <button key={l.id} type="button" role="radio" aria-checked={lang === l.id} data-testid={`lang-${l.id}`} lang={l.id} onClick={() => setLang(l.id)}>
                  {l.label}
                </button>
              ))}
            </div>
          </section>

          <button
            type="button"
            className="lb-btn ghost"
            data-testid="reset-all"
            onClick={() => {
              changeHandling(resetHandling());
              changeSound({ volume: 0.6, muted: false });
            }}
          >
            {t('settings.resetAll')}
          </button>
        </div>
      </div>
    </main>
  );
}

function Slider({ label, testId, value, range, display, onChange }: { label: string; testId: string; value: number; range: { min: number; max: number; step: number }; display: string; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span className="slider-top">
        <span>{label}</span>
        <output data-testid={`${testId}-value`}>{display}</output>
      </span>
      <input type="range" data-testid={`${testId}-range`} min={range.min} max={range.max} step={range.step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function KeysPanel({ handling, onChange }: { handling: Handling; onChange: (h: Handling) => void }) {
  const { t } = useI18n();
  const [capturing, setCapturing] = useState<GameKey | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setCapturing(null);
        return;
      }
      const r = bindKey(handling, capturing, e.code);
      if (!r.ok) {
        setNote(
          r.reason === 'full'
            ? t('settings.key.full', { max: MAX_KEYS_PER_ACTION })
            : r.reason === 'taken'
              ? t('settings.key.taken', { from: t(`settings.key.${r.owner}` as MessageKey) })
              : t('settings.key.reserved'),
        );
        return;
      }
      onChange(r.handling);
      setNote(r.stolenFrom ? t('settings.key.moved', { from: t(`settings.key.${r.stolenFrom}` as MessageKey) }) : null);
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, handling, onChange, t]);

  return (
    <section className="lb-panel lb-keys" aria-labelledby="keys-h" data-testid="keys-panel">
      <div className="panel-head">
        <h2 id="keys-h">{t('settings.keys')}</h2>
        <button type="button" className="lb-btn ghost small" data-testid="reset-keys" onClick={() => (setNote(null), onChange(resetKeys(handling)))}>
          {t('settings.key.resetKeys')}
        </button>
      </div>
      <p className="muted hint">{t('settings.keys.hint')}</p>
      <ul className="keylist">
        {GAME_KEYS.map((action) => (
          <li key={action} data-testid={`key-row-${action}`}>
            <span className="key-action">{t(`settings.key.${action}` as MessageKey)}</span>
            <span className="key-caps">
              {handling.keys[action].map((code) => (
                <span key={code} className="keycap" data-code={code}>
                  {keyLabel(code)}
                  {handling.keys[action].length > 1 && (
                    <button type="button" className="keycap-x" aria-label={t('settings.key.remove', { key: keyLabel(code) })} data-testid={`unbind-${action}-${code}`} onClick={() => onChange(unbindKey(handling, action, code))}>
                      ×
                    </button>
                  )}
                </span>
              ))}
              {capturing === action ? (
                <span className="keycap capture" data-testid="capturing" role="status">
                  {t('settings.key.press')}
                </span>
              ) : (
                handling.keys[action].length < MAX_KEYS_PER_ACTION && (
                  <button type="button" className="keycap add" aria-label={`${t('settings.key.add')}: ${t(`settings.key.${action}` as MessageKey)}`} data-testid={`bind-${action}`} onClick={() => (setNote(null), setCapturing(action))}>
                    +
                  </button>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
      {note && (
        <p className="field-msg" role="status" data-testid="key-note">
          {note}
        </p>
      )}
    </section>
  );
}
