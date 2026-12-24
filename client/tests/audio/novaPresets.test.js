import { describe, it, expect } from 'vitest';
import { ZENITH_SYNTH_PRESETS } from '../../src/config/instrumentCategories';
import { getZenithPreset, getZenithPresetNames, getZenithPresetsByCategory } from '../../src/lib/audio/synth/zenithPresets';

const listed = Object.values(ZENITH_SYNTH_PRESETS).flatMap((g) => g.presets);

describe('Nova factory presets', () => {
  it('shows every preset once in the picker, under a name of its own', () => {
    expect(listed.map((p) => p.presetName).sort()).toEqual(getZenithPresetNames().sort());
    expect(new Set(listed.map((p) => p.id)).size).toBe(listed.length);
    expect(new Set(listed.map((p) => p.name)).size).toBe(listed.length);
  });

  it('sorts every preset into one category', () => {
    expect(Object.values(getZenithPresetsByCategory()).flat().sort()).toEqual(getZenithPresetNames().sort());
  });

  it('describes a playable sound', () => {
    listed.forEach(({ presetName }) => {
      const p = getZenithPreset(presetName);
      expect(p.oscillators.some((o) => o.enabled !== false && o.level > 0), presetName).toBe(true);
      expect(p.masterVolume, presetName).toBeGreaterThan(0);
      expect(p.macros.length, presetName).toBeGreaterThan(0);
    });
  });
});
