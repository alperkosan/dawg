import { describe, it, expect, beforeEach } from 'vitest';
import { patchToEngine, patchToPreset, pickPatch, readPatch } from '@/lib/audio/synth/synthPatch';
import { isCustomWavetable, isUserWave, makeUserWave, userWaveName, waveHarmonics } from '@/lib/audio/synth/WavetableBank';
import { importPack, listPresets, packText, savePreset } from '@/services/instrumentPresets';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';

const KEYS = 'Crystal FM Keys';
const saw = (length, periods = 1) => Float32Array.from({ length }, (_, i) => 2 * (((i * periods) / length) % 1) - 1);

describe('a synth sound survives saving and sharing', () => {
  beforeEach(() => localStorage.clear());

  it('keeps every section, not just oscillators and filter', () => {
    const patch = readPatch('zenith', { presetName: KEYS });
    patch.fm.depth = 3.2;
    patch.effects.reverb.wet = 0.7;
    patch.transient.level = 0.5;
    patch.modSlots = [{ enabled: true, source: 'lfo_2', destination: 'filter.cutoff', amount: 0.4, curve: 'linear' }];
    const instrument = { id: 'x', name: 'Mine', type: 'zenith', presetName: KEYS, ...patch };
    const [saved] = JSON.parse(JSON.stringify(ProjectSerializer.serializeInstruments({ instruments: [instrument] }, { samples: [] })));
    expect(readPatch('zenith', saved)).toEqual(patch);
    expect(patchToPreset('zenith', saved)).toMatchObject({ fm: { depth: 3.2 }, modulation: patch.modSlots, effects: { reverb: { wet: 0.7 } } });
  });

  it('leaves untouched instruments on their factory preset', () => {
    expect(patchToPreset('zenith', { presetName: KEYS })).toBeNull();
    expect(pickPatch('zenith', { presetName: KEYS, id: 'a', name: 'b' })).toEqual({});
  });

  it('carries the Volt LFO target and effects', () => {
    const patch = readPatch('vasynth', { presetName: 'Pad', lfo1: { frequency: 3, depth: 0.5, target: 'osc.pitch' }, reverb: { wet: 0.6 } });
    expect(patchToPreset('vasynth', patch)).toMatchObject({ lfoTarget: 'osc.pitch', lfo: { frequency: 3 }, effects: { reverb: { wet: 0.6 } } });
    expect(patchToEngine('vasynth', patch, ['filter'])).toEqual({ filterSettings: patch.filter });
  });

  it('packs travel as one file, keep both sounds of the same name and skip repeats', () => {
    const wave = makeUserWave(saw(600), 44100, 'Göl');
    const patch = readPatch('zenith', { presetName: KEYS });
    patch.oscillators[0].waveform = wave;
    savePreset('zenith', 'Lake', patch);
    const text = packText('Pack', 'zenith', listPresets('zenith').user);

    expect(importPack(text)).toEqual({});
    localStorage.clear();
    savePreset('zenith', 'Lake', readPatch('zenith', { presetName: KEYS }));
    expect(importPack(text)).toEqual({ zenith: 1 });
    const user = listPresets('zenith').user;
    expect(user.map((p) => p.name)).toEqual(['Lake', 'Lake 2']);
    expect(user[1].patch).toEqual(patch);
  });

  it('refuses files without presets and drops unknown keys', () => {
    expect(() => importPack('hello')).toThrow();
    expect(() => importPack('{"format":"dawg-preset-pack"}')).toThrow();
    importPack(JSON.stringify({ format: 'dawg-preset-pack', presets: [{ name: 'A', engine: 'zenith', patch: { evil: 1, masterVolume: 0.4 } }] }));
    expect(listPresets('zenith').user[0].patch).not.toHaveProperty('evil');
    expect(listPresets('zenith').user[0].patch.masterVolume).toBe(0.4);
  });
});

describe('own waves', () => {
  it('reads the harmonics of a single-cycle file', () => {
    const name = makeUserWave(saw(600), 44100, 'My saw');
    expect(isUserWave(name) && isCustomWavetable(name)).toBe(true);
    expect(userWaveName(name)).toBe('My saw');
    const { real, imag } = waveHarmonics(name);
    const size = (k) => Math.hypot(real[k], imag[k]);
    expect(size(2) / size(1)).toBeCloseTo(0.5, 1);
    expect(size(4) / size(1)).toBeCloseTo(0.25, 1);
  });

  it('finds one cycle in a longer recording', () => {
    const { real, imag } = waveHarmonics(makeUserWave(saw(44100, 220), 44100, 'Note'));
    const size = (k) => Math.hypot(real[k], imag[k]);
    expect(size(2) / size(1)).toBeCloseTo(0.5, 1);
    expect(size(3) / size(1)).toBeCloseTo(0.33, 1);
  });

  it('returns null for silence', () => {
    expect(makeUserWave(new Float32Array(1000), 44100, 'x')).toBeNull();
  });
});
