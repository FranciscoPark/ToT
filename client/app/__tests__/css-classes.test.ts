import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Every stylesheet under client/ owns its class names: a class selector may appear in one sheet only. Two sheets
 * defining `.seats` or `.btn` both apply to the same element and mix (that broke the waiting room), so the lanes use
 * their own names (lobby: `lb-`) and this test fails when a name shows up in two files. Utilities shared across
 * screens live in client/app/app.css; SHARED lists them (a class there may be *used* anywhere, but only app.css
 * defines it).
 */

const CLIENT = fileURLToPath(new URL('../../', import.meta.url));
/** Shared utility classes: defined in app.css only. */
const SHARED_SHEET = 'app/app.css';
const SHARED: string[] = ['label', 'conn-banner'];
/**
 * The versus screen's frame classes belong to screens/game.css (grid areas, --cell, --opp-size); hud/hud.css paints
 * the HUD pieces inside them and may refine these in compound selectors (`.top-bar > div`, `.game-screen
 * .opponent-rail`). Only those two sheets may name them; a third sheet naming one still fails.
 */
const FRAME_SHEET = 'screens/game.css';
const FRAME_REFINED_BY = 'hud/hud.css';
const FRAME = ['game-screen', 'game-center', 'top-bar', 'opponent-rail', 'spectator-view'];

function sheets(dir = CLIENT): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : sheets(p);
    return p.endsWith('.css') ? [p] : [];
  });
}

/** Class names in the selectors of a sheet (comments, declarations, strings and @-rule preludes stripped). */
export function classesIn(css: string): Set<string> {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = new Set<string>();
  // Selector text = everything before a `{`, minus at-rule preludes such as @media (...) and @keyframes names.
  for (const m of noComments.matchAll(/([^{}]+)\{/g)) {
    const prelude = m[1].trim();
    if (prelude.startsWith('@')) continue;
    for (const c of prelude.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.add(c[1]);
  }
  return out;
}

describe('stylesheet class names', () => {
  const files = sheets().map((f) => ({ file: relative(CLIENT, f).replaceAll('\\', '/'), classes: classesIn(readFileSync(f, 'utf8')) }));

  it('finds the stylesheets', () => {
    expect(files.map((f) => f.file.replaceAll('\\', '/'))).toEqual(expect.arrayContaining(['app/app.css', 'lobby/lobby.css', 'hud/hud.css', 'play/play.css', 'screens/game.css']));
  });

  it('no class is defined in two sheets', () => {
    const owner = new Map<string, string[]>();
    for (const { file, classes } of files) for (const c of classes) owner.set(c, [...(owner.get(c) ?? []), file]);
    const allowed = (c: string, fs: string[]) => FRAME.includes(c) && fs.every((f) => f === FRAME_SHEET || f === FRAME_REFINED_BY);
    const clashes = [...owner].filter(([c, fs]) => fs.length > 1 && !allowed(c, fs)).map(([c, fs]) => `.${c}: ${fs.join(', ')}`);
    expect(clashes, `a class may live in one sheet only:\n${clashes.join('\n')}`).toEqual([]);
  });

  it('frame classes are defined in the frame sheet', () => {
    const frame = files.find((f) => f.file === FRAME_SHEET)!;
    for (const c of FRAME) expect(frame.classes.has(c), c).toBe(true);
  });

  it('shared utilities are defined in the shared sheet', () => {
    const shared = files.find((f) => f.file === SHARED_SHEET)!;
    for (const c of SHARED) expect(shared.classes.has(c), c).toBe(true);
  });

  it('the lobby sheet only defines lb- names or names unique to it (spot check of the old collisions)', () => {
    const lobby = files.find((f) => f.file === 'lobby/lobby.css')!;
    for (const c of ['btn', 'panel', 'seats', 'seat', 'field', 'input', 'room-screen', 'home-screen', 'segmented', 'wordmark']) expect(lobby.classes.has(c), c).toBe(false);
  });

  it('the parser sees selectors, not declarations or at-rule names', () => {
    expect([...classesIn('/* .no */ .a, .b > .c:hover { color: red; } @media (min-width: 1.5rem) { .d { margin: 0.5rem } } @keyframes k { from { x: 1 } }')].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
