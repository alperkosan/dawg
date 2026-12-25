import { describe, expect, it } from 'vitest';
import { defaultThemes, isLightTheme } from '@/store/useThemeStore';

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('light themes', () => {
  it('are told apart from the dark ones by their background', () => {
    for (const theme of defaultThemes) expect(isLightTheme(theme), theme.name).toBe(theme.category === 'light');
    expect(defaultThemes.some((theme) => theme.category === 'light')).toBe(true);
  });

  it('keep their lettering readable on every surface', () => {
    for (const theme of defaultThemes.filter(isLightTheme)) {
      for (const bg of ['bg-primary', 'bg-secondary', 'bg-tertiary']) {
        for (const text of ['text-primary', 'text-secondary']) {
          expect(contrast(theme.zenith[text], theme.zenith[bg]), `${text} on ${bg}`).toBeGreaterThan(4.5);
        }
        expect(contrast(theme.zenith['text-tertiary'], theme.zenith[bg]), `text-tertiary on ${bg}`).toBeGreaterThan(3.5);
      }
    }
  });
});
