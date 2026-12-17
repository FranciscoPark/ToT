/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Cvd, type Rgba, colour, contrast, deltaE, oklchChroma, oklchHue, over, parseThemeSheet, simulate } from '../themeTokens.ts';

// Read as files: tokens.css is the single source of the theme tokens.
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const CSS = read('../tokens.css');
const INDEX_HTML = read('../../../index.html');
const sheet = parseThemeSheet(CSS);
const ALL = ['night', 'paper', 'neon'];
const PIECES = ['i', 'o', 't', 's', 'z', 'j', 'l'].map((p) => `--piece-${p}`);
/** Every cell colour a board can show: the seven pieces and garbage. */
const CELLS = [...PIECES, '--garbage'];

/** `fg` on `bg`: a see-through fg is painted over `under` (the bg itself unless given) first. */
const ratio = (theme: string, fg: string, bg: string, under = bg) => {
  const base = over(colour(sheet, theme, bg), colour(sheet, theme, under));
  return contrast(over(colour(sheet, theme, fg), base), base);
};

/** Text: 4.5:1. [text, surface, painted over (for a see-through surface)] */
const TEXT: [string, string, string?][] = [
  ...['--bg', '--surface', '--surface-2', '--board'].flatMap((bg): [string, string][] => [
    ['--text', bg],
    ['--muted', bg],
  ]),
  ['--accent-ink', '--accent'],
  ['--accent-ink', '--accent-hi'],
  ['--danger', '--bg'],
  ['--danger', '--surface'],
  ['--danger-ink', '--danger'],
  ['--danger-text', '--danger-surface'],
  ['--ok', '--surface'],
  ['--ok', '--surface-2'],
  // Countdown and round result: text on the scrim over the board and over the page.
  ['--text', '--scrim', '--board'],
  ['--text', '--scrim', '--bg'],
  ['--muted', '--scrim', '--board'],
];

/** Edges, rings, outlines, the meter and every board cell: 3:1 against what they sit on. */
const NON_TEXT: [string, string, string?][] = [
  ['--field-edge', '--bg'],
  ['--field-edge', '--surface'],
  ['--field-edge', '--surface-2'],
  ...['--bg', '--surface', '--surface-2', '--board'].map((bg): [string, string] => ['--focus', bg]),
  // Large text only (the room code on the waiting room): 3:1.
  ['--accent', '--bg'],
  ['--target', '--surface'],
  ['--target', '--bg'],
  ['--incoming', '--surface'],
  ['--incoming', '--bg'],
  ['--opp-cell', '--board'],
  ['--meter-fill', '--meter-track'],
  ['--danger', '--meter-track'],
  ['--ghost-edge', '--board'],
  ...CELLS.map((c): [string, string] => [c, '--board']),
  // The play lane's canvas paints the board on --surface (client/play/render.ts).
  ...CELLS.map((c): [string, string] => [c, '--surface']),
  ['--fg', '--surface'],
];

describe('theme token blocks', () => {
  it('has a block for every theme the picker offers; night is the default block', async () => {
    const { THEMES, DEFAULT_THEME } = await import('../theme.ts');
    expect(THEMES).toEqual(ALL);
    expect(DEFAULT_THEME).toBe('night');
    expect([...sheet.themes.keys()].sort()).toEqual(['neon', 'paper']);
  });

  it('every theme sets every colour token of the default block', () => {
    const coloured = [...sheet.root].filter(([, v]) => /^(#|rgba?\(|var\(--piece)/.test(v)).map(([k]) => k);
    expect(coloured.length).toBeGreaterThan(35);
    for (const theme of ['paper', 'neon']) {
      const missing = coloured.filter((k) => !sheet.themes.get(theme)!.has(k));
      expect(missing, theme).toEqual([]);
    }
  });

  it('every checked token resolves to a colour in every theme', () => {
    const tokens = [...TEXT, ...NON_TEXT].flat().filter((x): x is string => typeof x === 'string');
    for (const theme of ALL) for (const t of tokens) expect(() => colour(sheet, theme, t), `${theme} ${t}`).not.toThrow();
  });

  it('pieces are plain hex (canvas renderers read them with token())', () => {
    for (const theme of ALL) for (const p of CELLS) expect(sheet.themes.get(theme)?.get(p) ?? sheet.root.get(p), `${theme} ${p}`).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('keeps colour and font literals inside tokens.css (the stylesheets use tokens only)', () => {
    for (const file of ['../../app/app.css', '../../screens/game.css']) {
      const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/gi), file).toBeNull();
      expect(css.match(/font-family:(?!\s*var\()/g), file).toBeNull();
    }
  });
});

describe('contrast in every theme', () => {
  for (const theme of ALL) {
    it(`${theme}: text 4.5:1; edges, rings, outlines and board cells 3:1`, () => {
      const fails: string[] = [];
      for (const [pairs, min] of [
        [TEXT, 4.5],
        [NON_TEXT, 3],
      ] as const) {
        for (const [fg, bg, under] of pairs) {
          const r = ratio(theme, fg, bg, under);
          if (r < min) fails.push(`${fg}/${bg}${under ? `/${under}` : ''} ${r.toFixed(2)}`);
        }
      }
      expect(fails).toEqual([]);
    });
  }
});

describe('pieces stay apart in every theme', () => {
  const at = (theme: string, t: string) => colour(sheet, theme, t);
  const minPair = (theme: string, see: (c: Rgba) => Rgba) => {
    let min = Infinity;
    let pair = '';
    for (let i = 0; i < CELLS.length; i++)
      for (let j = i + 1; j < CELLS.length; j++) {
        const d = deltaE(see(at(theme, CELLS[i])), see(at(theme, CELLS[j])));
        if (d < min) [min, pair] = [d, `${CELLS[i]} ${CELLS[j]}`];
      }
    return { min, pair };
  };

  for (const theme of ALL) {
    it(`${theme}: the seven pieces and garbage differ by delta E 25+, and 12+ for protan, deutan and tritan vision`, () => {
      const normal = minPair(theme, (c) => c);
      expect(normal.min, normal.pair).toBeGreaterThanOrEqual(25);
      for (const kind of ['protan', 'deutan', 'tritan'] as Cvd[]) {
        const r = minPair(theme, (c) => simulate(c, kind));
        expect(r.min, `${kind}: ${r.pair}`).toBeGreaterThanOrEqual(12);
      }
    });

    it(`${theme}: the danger red is not the accent, and garbage is a grey`, () => {
      expect(deltaE(at(theme, '--danger'), at(theme, '--accent'))).toBeGreaterThanOrEqual(30);
      expect(oklchChroma(at(theme, '--garbage'))).toBeLessThan(0.04);
    });
  }

  // The colour each piece has in the classic, trademarked look, which ToT must not reuse. Every chromatic piece sits at
  // least 45 degrees of OKLCH hue away from its classic colour; a neutral piece (chroma under 0.04) has no hue to copy.
  const CLASSIC: Record<string, string> = {
    '--piece-i': '#00f0f0',
    '--piece-o': '#f0f000',
    '--piece-t': '#a000f0',
    '--piece-s': '#00f000',
    '--piece-z': '#f00000',
    '--piece-j': '#0000f0',
    '--piece-l': '#f0a000',
  };
  const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  for (const theme of ALL) {
    it(`${theme}: no piece wears its classic colour`, () => {
      for (const p of PIECES) {
        const c = at(theme, p);
        if (oklchChroma(c) < 0.04) continue;
        const classic = colour(parseThemeSheet(`:root, [data-theme] { --x: ${CLASSIC[p]}; }`), 'night', '--x');
        expect(hueGap(oklchHue(c), oklchHue(classic)), `${theme} ${p}`).toBeGreaterThanOrEqual(45);
      }
    });
  }
});

/** A minimal Storage stand-in (the unit tests run in Node). */
function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), map: m };
}

describe('theme preference', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function load(storage: unknown) {
    vi.resetModules();
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('document', { documentElement: root });
    return { th: await import('../theme.ts'), root };
  }

  it('night by default; a saved pick is applied and kept; unknown values fall back', async () => {
    const store = fakeStorage();
    const { th, root } = await load(store);
    expect(th.getTheme()).toBe('night');
    th.setTheme('paper');
    expect(store.map.get('tot.theme')).toBe('paper');
    expect(root.dataset.theme).toBe('paper');
    expect((await load(store)).th.getTheme()).toBe('paper');
    expect((await load(fakeStorage({ 'tot.theme': 'classic' }))).th.getTheme()).toBe('night');
  });

  it('survives blocked storage', async () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const { th, root } = await load(blocked);
    expect(th.getTheme()).toBe('night');
    th.setTheme('neon');
    expect(root.dataset.theme).toBe('neon');
  });
});

describe('the first-paint script in index.html', () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(INDEX_HTML)![1];
  const paint = (saved: string | null) => {
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(script, { localStorage: { getItem: () => saved }, document: { documentElement: root } });
    return root.dataset.theme;
  };

  it('knows the same key, ids and default as theme.ts', async () => {
    const { THEMES } = await import('../theme.ts');
    expect(INDEX_HTML).toContain(`localStorage.getItem('tot.theme')`);
    expect(INDEX_HTML).toContain(`/^(${THEMES.join('|')})$/`);
    for (const t of THEMES) expect(paint(t)).toBe(t);
    expect(paint(null)).toBe('night');
    expect(paint('classic')).toBe('night');
  });
});

it('contrast, delta E and hue helpers', () => {
  const black: Rgba = [0, 0, 0, 1];
  const white: Rgba = [255, 255, 255, 1];
  expect(contrast(black, white)).toBeCloseTo(21, 5);
  expect(deltaE(black, black)).toBe(0);
  expect(over([0, 0, 0, 0.5], white)[0]).toBeCloseTo(127.5, 5);
  expect(oklchHue([255, 0, 0, 1])).toBeCloseTo(29.2, 0);
  expect(simulate(white, 'deutan').slice(0, 3).every((v) => Math.abs(v - 255) < 1)).toBe(true);
});
