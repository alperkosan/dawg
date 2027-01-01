import { expect, it } from 'vitest';
import { ZENITH_SYNTH_PRESETS } from '@/config/instrumentCategories';
import { presetLabel } from '@/config/instrumentNames';
import { BACKS } from '@/config/layers';
import { ZENITH_PRESETS } from '@/lib/audio/synth/zenithPresets';
import { listPresets } from '@/services/instrumentPresets';

const ALL = Object.values(ZENITH_SYNTH_PRESETS).flatMap(({ presets }) => presets);
const RETIRED = ALL.filter(({ retired }) => retired);
const ids = (playing) => listPresets('zenith', false, null, false, playing).factory.map((p) => p.id);

it('thirteen sounds of Nova are no longer offered, all others are', () => {
  expect(RETIRED.map(({ name }) => name).sort()).toEqual([
    'Anthem Lead', 'Chrome Bass', 'Crystal Keys', 'Gold Brass', 'Kalimba', 'Midnight Keys', 'Paper Harp', 'Ping Pulse', 'Punch Bass', 'Shifting Keys', 'Stutter Lead', 'Telephone', 'Velvet Reed',
  ]);
  expect(ids()).toEqual(ALL.filter(({ retired }) => !retired).map((p) => `factory:${p.presetName}`));
  for (const { presetName } of RETIRED) expect(BACKS.some((back) => back.sound.presetName === presetName)).toBe(false);
});

it.each(RETIRED.map((p) => [p.name, p.presetName]))('%s in a saved song plays on, and its window still names it and nothing else that is gone', (name, presetName) => {
  expect(ZENITH_PRESETS[presetName]).toBeTruthy();
  expect(presetLabel(presetName)).toBe(name);
  const here = ids(`factory:${presetName}`);
  expect(here).toContain(`factory:${presetName}`);
  expect(here).toHaveLength(ids().length + 1);
});
