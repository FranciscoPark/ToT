import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * decision_needed.md is append-only and numbered in order. Two lanes that append at the same time can both take the
 * next number (PR #22 and PR #23 both wrote a 27); the numbers are what code comments and docs cite, so they must
 * stay unique and in sequence, and the owner list at the top must link to sections that exist under those titles.
 */
const text = readFileSync(new URL('../../decision_needed.md', import.meta.url), 'utf8');
const headings = [...text.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), title: m[2] }));

describe('decision_needed.md', () => {
  it('sections are numbered 1, 2, 3, ... with no repeat or gap', () => {
    expect(headings.length).toBeGreaterThan(0);
    expect(headings.map((h) => h.n)).toEqual(headings.map((_, i) => i + 1));
  });

  it('every link in the owner list names an existing section by its number and title', () => {
    const links = [...text.matchAll(/^- \[(\d+)\. ([^\]]+)\]\(#([^)]+)\)$/gm)];
    expect(links.length).toBeGreaterThan(0);
    for (const [, n, title, anchor] of links) {
      expect(headings.find((h) => h.n === Number(n))?.title, `link to ${n}`).toBe(title);
      expect(anchor).toBe(`${n}-${title}`.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-'));
    }
  });
});
