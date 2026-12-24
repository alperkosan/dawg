import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { INSTRUMENT_CATEGORIES, MULTI_SAMPLER_PRESETS, createInstrumentFromPreset } from '../../src/config/instrumentCategories';
import { STUDIO_RECORDINGS } from '../../src/config/studioRecordings';
import { instrumentKind, nameFromFile } from '../../src/config/instrumentNames';
import { envelopeAt, recordingFor } from '../../src/features/instrument_editor/panel/recording';
import { effectRegistry } from '../../src/lib/audio/EffectRegistry';
import { useInstrumentsStore } from '../../src/store/useInstrumentsStore';
import { useMixerStore } from '../../src/store/useMixerStore';
import { MultiSampleInstrument } from '../../src/lib/audio/instruments/sample/MultiSampleInstrument';

const publicDir = path.resolve('public');
const presets = MULTI_SAMPLER_PRESETS.acoustic.presets;

describe('studio instruments', () => {
  it('ships every recording a preset asks for', () => {
    const missing = presets.flatMap((p) => p.multiSamples).filter((s) => !fs.existsSync(path.join(publicDir, s.url)));
    expect(missing).toEqual([]);
  });

  it('covers every velocity at every recorded note, without overlap', () => {
    Object.values(STUDIO_RECORDINGS).forEach((samples) => {
      [...new Set(samples.map((s) => s.midiNote))].forEach((note) => {
        const layers = samples.filter((s) => s.midiNote === note).map((s) => s.velocityRange || { min: 0, max: 127 });
        for (let v = 0; v <= 127; v++) expect(layers.filter((l) => v >= l.min && v <= l.max)).toHaveLength(1);
      });
    });
  });

  it('picks the recording by how hard the key is hit and hands the loop to the voice', () => {
    const map = (id) => {
      const samples = STUDIO_RECORDINGS[id];
      const fake = { multiSamples: samples, sampleBuffers: new Map(samples.map((s) => [s.url, { url: s.url }])) };
      Object.setPrototypeOf(fake, MultiSampleInstrument.prototype);
      fake.sampleMap = fake._buildSampleMap();
      return (note, velocity) => fake._getSampleMapping(note, velocity);
    };
    const rhodes = map('rhodes-mk1');
    expect(new Set([30, 80, 120].map((v) => rhodes(62, v).url)).size).toBe(3);
    const strings = map('strings-studio');
    expect(strings(60, 90).sustainLoop.end).toBeGreaterThan(strings(60, 90).sustainLoop.start);
  });

  it('brings a room the reverb understands', () => {
    const knobs = Object.fromEntries(effectRegistry.effects.get('ModernReverb').parameters.map((p) => [p.name, p]));
    presets.forEach((p) => Object.entries(p.room).forEach(([name, value]) => {
      expect(value, `${p.name} ${name}`).toBeGreaterThanOrEqual(knobs[name].minValue);
      expect(value, `${p.name} ${name}`).toBeLessThanOrEqual(knobs[name].maxValue);
    }));
  });

  it('puts the room on an empty channel only, and not on the saved instrument', () => {
    const track = (id, insertEffects) => ({ id, name: id, type: 'track', insertEffects, sends: [] });
    useMixerStore.setState({ mixerTracks: [track('empty', []), track('busy', [{ id: 'x', type: 'OTT', settings: {} }])], handleMixerEffectAdd: (...added) => { calls.push(added); } });
    const calls = [];
    const add = (mixerTrackId) => useInstrumentsStore.getState().handleAddNewInstrument(createInstrumentFromPreset(INSTRUMENT_CATEGORIES.MULTI_SAMPLER, presets[1], { mixerTrackId }));
    add('empty');
    add('busy');
    expect(calls).toEqual([['empty', 'ModernReverb', presets[1].room]]);
    expect(useInstrumentsStore.getState().instruments.some((i) => 'room' in i)).toBe(false);
  });

  it('shows the recording the instrument really plays', () => {
    const samples = STUDIO_RECORDINGS['rhodes-mk1'];
    const fake = { multiSamples: samples, sampleBuffers: new Map(samples.map((s) => [s.url, { url: s.url }])) };
    Object.setPrototypeOf(fake, MultiSampleInstrument.prototype);
    fake.sampleMap = fake._buildSampleMap();
    for (const note of [21, 48, 57, 60, 63, 88, 108]) for (const velocity of [20, 80, 120]) expect(recordingFor(samples, note, velocity).url).toBe(fake._getSampleMapping(note, velocity).url);
  });

  it('draws the envelope the dials ask for', () => {
    const v = { envelopeEnabled: true, attack: 100, decay: 100, sustain: 50, release: 400 };
    expect([-1, 0.05, 0.1, 0.15, 0.5].map((t) => envelopeAt(v, t))).toEqual([0, 0.5, 1, expect.closeTo(0.75), 0.5]);
    expect(envelopeAt(v, 0.7, 0.5)).toBeCloseTo(0.25);
    expect(envelopeAt(v, 1, 0.5)).toBe(0);
  });

  it('gives the drum hits readable names and the right drawing', () => {
    const kinds = { Live_Kick: 'kick', Live_Open_Hat: 'open-hat', Live_Cross_Stick: 'rim', Live_Ride_Bell: 'cymbal', Darbuka_Dum: 'drum', Bendir: 'drum', Zil: 'cymbal', Trap_808_C2: 'sub', Hand_Clap: 'clap', Claves: 'drum' };
    Object.entries(kinds).forEach(([file, kind]) => expect([file, instrumentKind(nameFromFile(`${file}.flac`))]).toEqual([file, kind]));
  });
});
