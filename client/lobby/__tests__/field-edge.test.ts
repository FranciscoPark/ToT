import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* Hallmark gate 40: a text field's edge must read at 3:1 against what surrounds it. `--field-edge` is that token
 * (themes.test.ts checks it against every surface); the lobby inputs must use it, not the hairline `--l-line`. */
describe('lobby text fields', () => {
  it('draw their edge with --field-edge', () => {
    const css = readFileSync(new URL('../lobby.css', import.meta.url), 'utf8');
    const rule = /\.lobby \.lb-input\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/border:\s*1px solid var\(--field-edge\)/);
  });
});
