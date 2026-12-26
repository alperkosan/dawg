import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { stagePaint } from '@/features/mixer/stage/stagePaint';
import { SCREEN } from '@/components/plugins/kit/plates';

const root = document.documentElement;
const wear = (vars) => {
  Object.entries(vars).forEach(([name, value]) => root.style.setProperty(`--zenith-${name}`, value));
  globalStyleCache.invalidate();
};

describe('the paint of the 3D mixer', () => {
  afterEach(() => { root.removeAttribute('style'); globalStyleCache.invalidate(); });

  it('takes ground, floor and lettering from the theme', () => {
    wear({ shade: '1', 'bg-primary': '#0E1720', 'bg-secondary': '#121D2B', 'text-primary': '#F2F3F5' });
    expect(stagePaint()).toMatchObject({ light: false, ground: '#0E1720', floor: '#121D2B', ink: '#F2F3F5' });
  });

  it('paints instead of glowing on a light ground, with a deeper red for what is covered', () => {
    const dark = stagePaint();
    wear({ shade: '0.4', 'bg-primary': '#DDD9D1' });
    const light = stagePaint();
    expect(light.light).toBe(true);
    expect(light.covered).not.toBe(dark.covered);
  });
});

it('draws the screen of a plugin in the colour its style gives it', () => {
  const css = readFileSync('src/components/plugins/kit/kit.css', 'utf8');
  expect(css).toContain(`--screen: ${SCREEN};`);
});
