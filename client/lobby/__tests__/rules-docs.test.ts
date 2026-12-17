import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as C from '../../../shared/constants.ts';
import { DEFAULT_SETTINGS, HANDICAP_STEPS } from '../../../shared/protocol.ts';
import { msPerRowAtLevel } from '../../../shared/timing.ts';
import { DEFAULT_HANDLING } from '../../settings/handling.ts';
import { RANGES } from '../handlingForm.ts';

const read = (f: string) => readFileSync(new URL(`../../../docs/${f}`, import.meta.url), 'utf8');
// Spaces are dropped and ~ read as -, so "500 ms" and "1~12" match "500ms" and "1-12".
const flat = (t: string) => t.replace(/\s+/g, '').replace(/~/g, '-');
const docs = { ko: read('RULES.md'), en: read('RULES.en.md') };

/** Each fact is a string that must appear in both rulebooks; the numbers come from the code. */
const facts: [string, string][] = [
  ['board width', `${C.COLS}`],
  ['visible rows', `${C.VISIBLE_ROWS}`],
  ['next pieces', `${C.NEXT_COUNT}`],
  ['lock delay', `${C.LOCK_DELAY_MS}ms`],
  ['lock resets', `${C.MAX_LOCK_RESETS}`],
  ['garbage cap', `${C.GARBAGE_CAP_PER_LOCK}`],
  ['grace', `${C.RECONNECT_GRACE_MS / 1000}`],
  ['heartbeat timeout', `${C.HEARTBEAT_TIMEOUT_MS / 1000}`],
  ['countdown', `${C.COUNTDOWN_MS / 1000}`],
  ['round result', `${C.ROUND_RESULT_MS / 1000}`],
  ['players', `${C.MAX_PLAYERS}`],
  ['min to start', `${C.MIN_PLAYERS_TO_START}`],
  ['code length', `${C.ROOM_CODE_LENGTH}`],
  ['name length', `1-${C.NAME_MAX_LENGTH}`],
  ['default wins', `${DEFAULT_SETTINGS.winsToMatch}`],
  ['wins range', `${C.MIN_WINS_TO_MATCH}-${C.MAX_WINS_TO_MATCH}`],
  ['max level', `${C.MAX_LEVEL}`],
  ['DAS', `DAS ${C.DEFAULT_DAS_MS}`],
  ['ARR', `ARR ${C.DEFAULT_ARR_MS}`],
  ['soft drop', `x ${C.DEFAULT_SDF}`],
  ['DAS range', `${RANGES.dasMs.min}-${RANGES.dasMs.max}`],
  ['ARR range', `${RANGES.arrMs.min}-${RANGES.arrMs.max}`],
  ['SDF range', `${RANGES.sdf.min}-${RANGES.sdf.max}`],
  ['sudden death start', `${Math.floor(C.SUDDEN_DEATH_START_MS / 60000)}:00`],
  ['sudden death step', `${C.SUDDEN_DEATH_STEP_MS / 1000}`],
  ['handicap steps', HANDICAP_STEPS.filter((s) => s !== 1).map((s) => `${Math.round(s * 100)}%`).join('/')],
  ['base level', `${Math.round(msPerRowAtLevel(1))}`],
  ...[2, 3, 4, 5, 6, 8, 10].map((l): [string, string] => [`level ${l}`, `${Math.round(msPerRowAtLevel(l))}`]),
];

describe('rulebooks match the code', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: numbers`, () => {
      for (const [name, text] of facts) expect(flat(docs[lang]), `${name} (${text})`).toContain(flat(text));
    });
    it(`${lang}: attack table`, () => {
      const rows = C.ATTACK_TABLE.map((sent, i) => (i === 0 ? null : `| ${i}${lang === 'ko' ? '줄' : ''} | ${sent} |`)).filter(Boolean) as string[];
      for (const r of rows) expect(docs[lang]).toContain(r);
      expect(docs[lang]).toContain(`+${C.B2B_BONUS}`);
    });
    it(`${lang}: t-spin tables`, () => {
      // single/double/triple 2/4/6; mini 0 and 1
      expect(C.TSPIN_TABLE.slice(1).join('/')).toBe('2/4/6');
      expect(docs[lang]).toMatch(lang === 'ko' ? /1줄은 2, 2줄은 4, 3줄은 6줄/ : /single[^.]*2[^.]*double[^.]*4[^.]*triple[^.]*6/);
      expect(C.TSPIN_MINI_TABLE.join('/')).toBe('0/0/1');
    });
    it(`${lang}: default key bindings`, () => {
      expect(DEFAULT_HANDLING.keys.hardDrop).toEqual(['Space']);
      expect(docs[lang]).toContain('Space');
    });
    it(`${lang}: seat held past the grace`, () => {
      const minutes = C.LOBBY_SEAT_HOLD_MS / 60000;
      expect(flat(docs[lang])).toContain(flat(lang === 'ko' ? `대기실에서는 ${minutes}분` : `${minutes} minutes in the waiting room`));
      expect(flat(docs[lang])).toContain(flat(lang === 'ko' ? `${C.MAX_ABSENT_ROUNDS}라운드 연속` : `${C.MAX_ABSENT_ROUNDS} rounds in a row`));
    });
    it(`${lang}: no forbidden name`, () => expect(docs[lang].toLowerCase()).not.toContain('tetris'));
  }
});
