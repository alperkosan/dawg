import { beforeEach, describe, expect, it } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { importPack, listPresets, presetPatch, savePreset } from '@/services/instrumentPresets';
import { readPatch } from '@/lib/audio/synth/synthPatch';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { VASynthInstrument } from '@/lib/audio/instruments/synth/VASynthInstrument';
import { fakeContext } from './fakeAudio';

const KEYS = 'Crystal FM Keys';
const stored = () => useInstrumentsStore.getState().instruments.find((x) => x.id === 'x');
const open = (instrument) => {
  useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
  ProjectSerializer.deserializeInstruments([{ id: 'x', name: 'X', mixerTrackId: 'track-1', ...instrument }]);
  return stored();
};
const save = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeInstruments(useInstrumentsStore.getState(), { samples: [] })))[0];

describe('which voicing a synth sound has', () => {
  beforeEach(() => localStorage.clear());

  it.each(['zenith', 'vasynth'])('a %s in a project from before keeps the old one, also after saving and opening again', (type) => {
    expect(open({ type, presetName: type === 'zenith' ? KEYS : 'E. Piano' }).voicing).toBe(0);
    expect(save().voicing).toBe(0);
    expect(open(save()).voicing).toBe(0);
  });

  it('a new instrument has the current one, also after saving', () => {
    useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
    useInstrumentsStore.getState().handleAddNewInstrument({ id: 'x', name: 'X', type: 'zenith', presetName: KEYS, mixerTrackId: 'track-1' });
    expect(readPatch('zenith', stored()).voicing).toBe(1);
    expect(open(save()).voicing).toBe(1);
  });

  it('samples have none', () => {
    expect(open({ type: 'sample', url: '/a.wav' })).not.toHaveProperty('voicing');
    expect(save()).not.toHaveProperty('voicing');
  });

  it('a sound the user saved before keeps the old one, a sound saved now the current one', () => {
    const { voicing: _, ...before } = readPatch('zenith', { presetName: KEYS });
    savePreset('zenith', 'Before', before);
    savePreset('zenith', 'Now', readPatch('zenith', { presetName: KEYS }));
    const { user } = listPresets('zenith');
    expect(user.map((preset) => presetPatch('zenith', preset).voicing)).toEqual([0, 1]);
    localStorage.clear();
    importPack(JSON.stringify({ format: 'dawg-preset-pack', presets: [{ name: 'A', engine: 'zenith', patch: before }] }));
    expect(listPresets('zenith').user[0].patch.voicing).toBe(0);
  });
});

describe('the filter envelope of a soft note', () => {
  const env = { attack: 0.1, decay: 0.1, sustain: 1, release: 0.2, velocitySensitivity: 0.7 };
  const sweep = async (Instrument, type, voicing, envelopeAmount, velocity) => {
    const filter = { type: 'lowpass', cutoff: 2000, resonance: 1, envelopeAmount, keyTracking: 0, drive: 0 };
    const preset = { voicing, filter, filterEnvelope: env, modulation: [], oscillators: [{ enabled: true, waveform: 'sine', level: 0.5, unisonVoices: 1 }] };
    const instrument = new Instrument({ id: 'x', name: 'x', type, preset }, fakeContext());
    await instrument.initialize();
    instrument.noteOn(48, velocity, 0.1);
    return instrument.voices.values().next().value.filter.frequency.events.filter(([kind]) => kind === 'curve').map(([, hz]) => Math.round(hz));
  };

  describe.each([['Nova', ZenithSynthInstrument, 'zenith'], ['Volt', VASynthInstrument, 'vasynth']])('%s', (_, Instrument, type) => {
    it('moves less far, and never the other way', async () => {
      expect(await sweep(Instrument, type, 1, 1000, 127)).toEqual([3000, 3000]);
      expect(await sweep(Instrument, type, 1, 1000, 0)).toEqual([2300, 2300]);
      expect(await sweep(Instrument, type, 1, 0, 40)).toEqual([2000, 2000]);
    });

    it('holds below the dial when the amount is negative', async () => {
      expect(await sweep(Instrument, type, 1, -1500, 127)).toEqual([500, 500]);
    });

    it('stays as it was in old projects', async () => {
      expect(await sweep(Instrument, type, 0, 1000, 0)).toEqual([900, 2000]);
      expect(await sweep(Instrument, type, 0, -1500, 127)).toEqual([500, 2000]);
    });
  });
});
