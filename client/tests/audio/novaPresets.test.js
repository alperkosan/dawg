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

  const all = getZenithPresetNames().map((name) => ({ name, ...getZenithPreset(name) }));
  const uses = (p, source) => p.modulation.some((r) => r.enabled && r.amount && r.source === source);
  const names = (list) => list.map((p) => p.name);

  it('answers to the mod wheel in every sound', () => {
    expect(names(all.filter((p) => !uses(p, 'mod_wheel')))).toEqual([]);
  });

  it('has sounds for everything the synth can do', () => {
    const synced = all.filter((p) => p.lfos.some((l, i) => l.tempoSync && uses(p, `lfo_${i + 1}`)));
    expect(synced.length).toBeGreaterThanOrEqual(6);
    const filters = all.map((p) => p.filter.type.replace('24', ''));
    for (const type of ['highpass', 'bandpass', 'notch']) expect(filters, type).toContain(type);
    expect(all.filter((p) => uses(p, 'aftertouch')).length).toBeGreaterThanOrEqual(3);
    expect(getZenithPresetsByCategory().FX.length).toBeGreaterThanOrEqual(7);
  });

  it('only moves oscillators that sound', () => {
    for (const p of all) {
      for (const { destination, amount } of p.modulation) {
        const n = destination.match(/^osc\.(\d)/)?.[1];
        if (n && amount) expect(p.oscillators[n - 1].enabled, `${p.name} ${destination}`).not.toBe(false);
        if (destination.endsWith('.morph') && amount) expect(p.oscillators[n - 1].waveformB, `${p.name} ${destination}`).toBeTruthy();
      }
    }
  });

  it('brightens a highpass sound without thinning it out', () => {
    const p = all.find((x) => x.filter.type.startsWith('highpass'));
    expect(p.macros.find((m) => m.name === 'Bright').targets.map((t) => t.path)).not.toContain('filter.cutoff');
  });
});
