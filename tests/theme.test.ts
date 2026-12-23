// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/ui/theme/tokens.css', 'utf8');
const block = (selector: string) => Object.fromEntries([...css.slice(css.indexOf(`\n${selector} {`)).split('}')[0].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
type Rgb = [number, number, number];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const tint = (c: Rgb, bg: Rgb) => c.map((v, i) => v * 0.15 + bg[i] * 0.85) as Rgb;

describe.each([['OLED Study', ':root'], ['Daylight Paper', ':root.light']])('%s', (_name, selector) => {
  const t = block(selector);
  it('keeps text readable (4.5:1) on every surface and on its own tint', () => {
    const weak: string[] = [];
    for (const surface of ['bg', 'panel', 'panel2']) {
      for (const text of ['ink', 'muted', 'accent', 'good', 'warn', 'bad']) if (contrast(rgb(t[text]), rgb(t[surface])) < 4.5) weak.push(`${text} on ${surface}`);
    }
    for (const text of ['accent', 'good', 'warn', 'bad']) if (contrast(rgb(t[text]), tint(rgb(t[text]), rgb(t.panel))) < 4.5) weak.push(`${text} badge`);
    if (contrast(rgb(t['accent-ink']), rgb(t['accent-solid'])) < 4.5) weak.push('button');
    expect(weak).toEqual([]);
  });
});
it('Daylight Paper uses the #FAFAF8 surface', () => expect(block(':root.light').bg).toBe('#fafaf8'));
