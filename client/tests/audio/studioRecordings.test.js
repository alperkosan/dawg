import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MULTI_SAMPLER_PRESETS } from '../../src/config/instrumentCategories';
import { STUDIO_RECORDINGS } from '../../src/config/studioRecordings';
import { instrumentKind, nameFromFile } from '../../src/config/instrumentNames';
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

  it('gives the drum hits readable names and the right drawing', () => {
    const kinds = { Live_Kick: 'kick', Live_Open_Hat: 'open-hat', Live_Cross_Stick: 'rim', Live_Ride_Bell: 'cymbal', Darbuka_Dum: 'drum', Bendir: 'drum', Zil: 'cymbal', Trap_808_C2: 'sub', Hand_Clap: 'clap', Claves: 'drum' };
    Object.entries(kinds).forEach(([file, kind]) => expect([file, instrumentKind(nameFromFile(`${file}.flac`))]).toEqual([file, kind]));
  });
});
