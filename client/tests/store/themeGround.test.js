import { describe, expect, it } from 'vitest';
import { defaultThemes } from '@/store/useThemeStore';

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

// Matrix Code is a black terminal on purpose.
const BLACK_ON_PURPOSE = ['Matrix Code'];

describe.each(defaultThemes.map((theme) => [theme.name, theme.zenith]))('%s', (name, zenith) => {
  it.skipIf(BLACK_ON_PURPOSE.includes(name))('does not sink its ground to black', () => {
    expect(luminance(zenith['bg-primary'])).toBeGreaterThan(0.0075);
  });

  it('rises from ground to panel to raised surface', () => {
    const steps = ['bg-primary', 'bg-secondary', 'bg-tertiary'].map((key) => luminance(zenith[key]));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('keeps its quiet text readable on a panel', () => {
    expect(contrast(zenith['text-secondary'], zenith['bg-secondary'])).toBeGreaterThan(5.3);
    expect(contrast(zenith['text-tertiary'], zenith['bg-secondary'])).toBeGreaterThan(3.8);
  });
});
