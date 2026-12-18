import type { TargetMode } from '../../shared/index.ts';
import type { MessageKey, T } from '../i18n/index.ts';
import { keyLabel } from '../lobby/handlingForm.ts';
import type { GameKey, Handling } from '../settings/handling.ts';

export interface HintOptions {
  /** Practice adds mute, restart and home; versus adds the target keys the room allows. */
  mode: 'practice' | 'versus';
  /** The room's allowed targeting modes (versus only). */
  allowed?: readonly TargetMode[];
}

const labels = (codes: readonly string[]) => codes.map(keyLabel).join('/');

/**
 * The one-line controls reminder, from the player's own bindings (the Settings screen's key labels). Pure: `t`
 * supplies the words, so it is the same in Korean and English and easy to test.
 */
export function controlsHint(keys: Handling['keys'], opts: HintOptions, t: T): string {
  const k = (a: GameKey) => labels(keys[a]);
  const part = (key: MessageKey, text: string) => t(key, { keys: text });
  const parts = [
    part('play.hint.move', `${k('left')} ${k('right')}`),
    part('play.hint.softDrop', k('softDrop')),
    part('play.hint.hardDrop', k('hardDrop')),
    part('play.hint.cw', k('cw')),
    part('play.hint.ccw', k('ccw')),
    part('play.hint.hold', k('hold')),
  ];
  if (opts.mode === 'practice') {
    parts.push(part('play.hint.mute', 'M'), part('play.hint.restart', 'R'), part('play.hint.home', 'Esc'));
  } else {
    const allowed = opts.allowed ?? [];
    if (allowed.includes('manual')) parts.push(part('play.hint.pick', '1–5'));
    if (allowed.includes('random')) parts.push(part('play.hint.random', '0'));
    if (allowed.includes('retaliate')) parts.push(part('play.hint.retaliate', '9'));
  }
  return parts.join(' · ');
}
