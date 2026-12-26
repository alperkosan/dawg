import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { INSTRUMENT_CATEGORIES, MULTI_SAMPLER_PRESETS, createInstrumentFromPreset } from '../../src/config/instrumentCategories';
import { STUDIO_RECORDINGS } from '../../src/config/studioRecordings';
import { instrumentKind, nameFromFile } from '../../src/config/instrumentNames';
import { envelopeAt, recordingFor } from '../../src/features/instrument_editor/panel/recording';
import { useInstrumentsStore } from '../../src/store/useInstrumentsStore';
import { useMixerStore } from '../../src/store/useMixerStore';
import { readPatch } from '../../src/lib/audio/synth/synthPatch';
import { MultiSampleInstrument } from '../../src/lib/audio/instruments/sample/MultiSampleInstrument';

const publicDir = path.resolve('public');
const presets = MULTI_SAMPLER_PRESETS.acoustic.presets;

describe('studio instruments', () => {
  it('ships every recording a preset asks for', () => {
    const missing = presets.flatMap((p) => p.multiSamples).filter((s) => !fs.existsSync(path.join(publicDir, s.url)));
    expect(missing).toEqual([]);
  });

  it('has a recording near every key for every velocity, and never two at once', () => {
    Object.entries(STUDIO_RECORDINGS).forEach(([id, samples]) => {
      const notes = samples.map((s) => s.midiNote);
      for (const velocity of [1, 30, 60, 90, 110, 127]) {
        for (let note = Math.min(...notes); note <= Math.max(...notes); note++) expect(Math.abs(recordingFor(samples, note, velocity).midiNote - note), `${id} ${note} ${velocity}`).toBeLessThanOrEqual(3);
      }
      // The flutes have soft recordings on every other note only; the nearest one plays
      const whole = !/flute/.test(id);
      [...new Set(samples.map((s) => s.midiNote))].forEach((note) => {
        const takes = Object.groupBy(samples.filter((s) => s.midiNote === note), (s) => s.roundRobinIndex ?? 0);
        Object.values(takes).forEach((take) => {
          const layers = take.map((s) => s.velocityRange || { min: 0, max: 127 });
          for (let v = 0; v <= 127; v++) {
            const found = layers.filter((l) => v >= l.min && v <= l.max).length;
            if (whole) expect(found).toBe(1); else expect(found).toBeLessThanOrEqual(1);
          }
        });
      });
    });
  });

  it('picks the recording by how hard the key is hit and hands the loop to the voice', () => {
    const map = (id) => {
      const samples = STUDIO_RECORDINGS[id];
      const fake = { data: {}, roundRobinCounters: new Map(), multiSamples: samples, sampleBuffers: new Map(samples.map((s) => [s.url, { url: s.url }])) };
      Object.setPrototypeOf(fake, MultiSampleInstrument.prototype);
      fake.sampleMap = fake._buildSampleMap();
      return (note, velocity) => fake._getSampleMapping(note, velocity);
    };
    const rhodes = map('rhodes-mk1');
    expect(new Set([30, 80, 120].map((v) => rhodes(62, v).url)).size).toBe(3);
    const guitar = map('electric-guitar');
    const plucks = [1, 2, 3].map(() => guitar(64, 110).url);
    expect(plucks[0]).not.toBe(plucks[1]);
    expect(plucks[2]).toBe(plucks[0]);
    expect(guitar(64, 60).url).not.toMatch(/_v2_/);
    const strings = map('strings-studio');
    expect(strings(60, 90).sustainLoop.end).toBeGreaterThan(strings(60, 90).sustainLoop.start);
  });

  it('adds no effect to the channel: what goes on it is up to the user', () => {
    const calls = [];
    useMixerStore.setState({
      mixerTracks: [{ id: 'empty', name: 'empty', type: 'track', insertEffects: [], sends: [] }],
      handleMixerEffectAdd: (...added) => { calls.push(added); }
    });
    presets.forEach((preset) => useInstrumentsStore.getState().handleAddNewInstrument(createInstrumentFromPreset(INSTRUMENT_CATEGORIES.MULTI_SAMPLER, preset, { mixerTrackId: 'empty' })));
    expect(calls).toEqual([]);
  });

  it('shows the recording the instrument really plays', () => {
    const samples = STUDIO_RECORDINGS['rhodes-mk1'];
    const fake = { data: {}, multiSamples: samples, sampleBuffers: new Map(samples.map((s) => [s.url, { url: s.url }])) };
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

  it('draws a natural release: most of it is gone at once', () => {
    const v = { envelopeEnabled: true, attack: 0, decay: 0, sustain: 100, release: 600, releaseShape: 'natural' };
    expect(envelopeAt(v, 1.2, 1)).toBeCloseTo(0.1);
    expect(envelopeAt(v, 1.7, 1)).toBe(0);
  });

  it('hands the way a note dies away on to the channel, and leaves the older channels as they were', () => {
    const made = (id) => createInstrumentFromPreset(INSTRUMENT_CATEGORIES.MULTI_SAMPLER, presets.find((p) => p.id === id));
    for (const id of ['concert-grand-piano', 'rhodes-mk1', 'spanish-guitar', 'finger-bass', 'choir-oh']) expect(readPatch('sample', made(id)).releaseShape, id).toBe('natural');
    // A channel from before: its own release and no shape
    expect(readPatch('sample', { multiSamples: made('rhodes-mk1').multiSamples, envelopeEnabled: true, release: 300 })).toMatchObject({ release: 300, releaseShape: 'straight' });
  });

  it('draws a choir as voices, whatever it sings', () => {
    expect(['Choir Ah', 'Choir Oh', 'Choir', 'TR_OH_01'].map((name) => instrumentKind(name))).toEqual(['voice', 'voice', 'voice', 'open-hat']);
    expect(instrumentKind('Cello')).toBe('strings');
    expect(['Flute', 'Alto Flute', 'Silk Flute'].map((name) => instrumentKind(name))).toEqual(['flute', 'flute', 'flute']);
  });

  it('gives the drum hits readable names and the right drawing', () => {
    const kinds = { Live_Kick: 'kick', Live_Open_Hat: 'open-hat', Live_Cross_Stick: 'rim', Live_Ride_Bell: 'cymbal', Darbuka_Dum: 'drum', Bendir: 'drum', Zil: 'cymbal', Trap_808_C2: 'sub', Hand_Clap: 'clap', Claves: 'drum' };
    Object.entries(kinds).forEach(([file, kind]) => expect([file, instrumentKind(nameFromFile(`${file}.flac`))]).toEqual([file, kind]));
  });
});
