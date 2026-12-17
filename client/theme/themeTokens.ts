/*
 * Reads the theme token blocks out of tokens.css and resolves them to colours, for the checks in
 * __tests__/themes.test.ts. Understands what the token blocks use: hex, rgb()/rgba() and var().
 * The first block `:root, [data-theme]` is the default theme (night); `[data-theme='x']` blocks override it.
 */

export type Rgba = [number, number, number, number];
type Block = Map<string, string>;

export interface ThemeSheet {
  root: Block;
  themes: Map<string, Block>;
}

export function parseThemeSheet(css: string): ThemeSheet {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sheet: ThemeSheet = { root: new Map(), themes: new Map() };
  for (const [, sel, body] of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const s = sel.trim().replace(/\s+/g, ' ');
    const decls: Block = new Map();
    for (const d of body.split(';')) {
      const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d);
      if (m) decls.set(m[1], m[2]);
    }
    if (s === ':root, [data-theme]') sheet.root = decls;
    else {
      const t = /^\[data-theme='(\w+)'\]$/.exec(s);
      if (t) sheet.themes.set(t[1], decls);
    }
  }
  return sheet;
}

/** The raw value of a token in a theme: its own block, then the default block. */
export function rawToken(sheet: ThemeSheet, theme: string, name: string): string | undefined {
  return sheet.themes.get(theme)?.get(name) ?? sheet.root.get(name);
}

export function parseColour(v: string): Rgba | null {
  v = v.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    const n = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2) || 'ff', 16));
    return [n[0], n[1], n[2], n[3] / 255];
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  return null;
}

/** A token resolved to a colour in a theme (throws if it is not one). */
export function colour(sheet: ThemeSheet, theme: string, name: string, depth = 0): Rgba {
  const raw = rawToken(sheet, theme, name);
  if (raw === undefined) throw new Error(`${theme}: no ${name}`);
  if (depth > 10) throw new Error(`${theme}: ${name} loops`);
  const ref = /^var\((--[\w-]+)\)$/.exec(raw);
  if (ref) return colour(sheet, theme, ref[1], depth + 1);
  const c = parseColour(raw);
  if (!c) throw new Error(`${theme}: ${name} is not a colour (${raw})`);
  return c;
}

/** `fg` painted over `bg` (bg opaque). */
export function over(fg: Rgba, bg: Rgba): Rgba {
  const a = fg[3];
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1) as Rgba;
}

const toLinear = (c: number) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number) => {
  v = Math.min(1, Math.max(0, v));
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
};

function luminance([r, g, b]: Rgba): number {
  const [R, G, B] = [r, g, b].map(toLinear);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/** WCAG contrast ratio of two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function lab(c: Rgba): [number, number, number] {
  const [R, G, B] = c.slice(0, 3).map(toLinear);
  const xyz = [(0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, 0.2126 * R + 0.7152 * G + 0.0722 * B, (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const [fx, fy, fz] = xyz.map(f);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** How far apart two colours look (CIE76 delta E: about 2.3 is just noticeable, 20 and up reads as a different colour). */
export function deltaE(a: Rgba, b: Rgba): number {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Colour-vision deficiency, full severity (Machado, Oliveira and Fernandes 2009), applied in linear sRGB. */
export type Cvd = 'protan' | 'deutan' | 'tritan';
const CVD: Record<Cvd, number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

/** How `c` looks to someone with the given colour-vision deficiency. */
export function simulate(c: Rgba, kind: Cvd): Rgba {
  const l = c.slice(0, 3).map(toLinear);
  return [...CVD[kind].map((row) => fromLinear(row[0] * l[0] + row[1] * l[1] + row[2] * l[2])), c[3]] as Rgba;
}

/** OKLCH hue in degrees (0-360) of an opaque colour. */
export function oklchHue([r, g, b]: Rgba): number {
  const [R, G, B] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360;
}

/** OKLCH chroma of an opaque colour. */
export function oklchChroma([r, g, b]: Rgba): number {
  const [R, G, B] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return Math.hypot(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
}
