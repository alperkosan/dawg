import { describe, expect, it } from 'vitest';
import { DAY_PARTS, dayPartAt } from '../../src/utils/dayPart';

const lum = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('dayPart', () => {
  it('covers the whole day', () => {
    const day = Array.from({ length: 24 }, (_, h) => dayPartAt(h));
    expect(day.slice(0, 5).every((p) => p === 'night')).toBe(true);
    expect(day.slice(5, 11).every((p) => p === 'morning')).toBe(true);
    expect(day.slice(11, 17).every((p) => p === 'day')).toBe(true);
    expect(day.slice(17, 21).every((p) => p === 'evening')).toBe(true);
    expect(day.slice(21).every((p) => p === 'night')).toBe(true);
  });

  it('keeps text readable at every hour', () => {
    for (const p of Object.values(DAY_PARTS)) {
      expect(contrast(p.ink, p.base)).toBeGreaterThan(9);
      if (p.top) expect(contrast(p.ink, p.top)).toBeGreaterThan(6);
      expect(contrast(p.hot, p.base)).toBeGreaterThan(4);
    }
  });

  it('keeps the faintest text readable too', () => {
    // 0.36 is the weakest ink the entry screens use for text
    for (const p of Object.values(DAY_PARTS)) {
      const a = 0.36 * p.k;
      expect(contrast(p.ink.map((v, i) => v * a + p.base[i] * (1 - a)), p.base)).toBeGreaterThan(4.5);
    }
  });
});
