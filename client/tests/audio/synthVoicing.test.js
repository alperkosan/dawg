import { beforeEach, describe, expect, it } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { importPack, listPresets, presetPatch, savePreset } from '@/services/instrumentPresets';
import { patchToEngine, readPatch, savedPatch } from '@/lib/audio/synth/synthPatch';
import { NOVA_TRIMS, VOLT_DRIVE_GAIN_DB, VOLT_TRIMS } from '@/lib/audio/synth/presetTrims';
import { SYNTH_PRESETS, getPreset, getPresetNames } from '@/lib/audio/synth/presets';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { VASynthInstrument } from '@/lib/audio/instruments/synth/VASynthInstrument';
import { ZENITH_PRESETS, getZenithPreset, getZenithPresetNames } from '@/lib/audio/synth/zenithPresets';
import { DRIVE_ROOM, driveCurve } from '@/lib/audio/synth/novaDrive';
import { VOICING } from '@/lib/audio/synth/voicing';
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
    expect(readPatch('zenith', stored()).voicing).toBe(VOICING);
    expect(open(save()).voicing).toBe(VOICING);
  });

  it('a project made between two changes keeps the one it was made with', () => {
    expect(open({ type: 'zenith', presetName: KEYS, voicing: 1 }).voicing).toBe(1);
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
    expect(user.map((preset) => presetPatch('zenith', preset).voicing)).toEqual([0, VOICING]);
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

describe('the drive in front of the filter', () => {
  // Loudness of a sawtooth after the drive, in dB
  const level = async (drive, voicing) => {
    const preset = getZenithPreset(KEYS, voicing);
    preset.filter = { ...preset.filter, drive };
    const instrument = new ZenithSynthInstrument({ id: 'x', name: 'x', type: 'zenith', preset }, fakeContext());
    await instrument.initialize();
    instrument.noteOn(48, 100, 0.1);
    const shaper = instrument.voices.values().next().value.filterDrive;
    const through = (x) => (shaper ? shaper.curve[Math.round((x + 1) * 512)] : x);
    const sum = Array.from({ length: 201 }, (_, i) => through((i - 100) / 200) ** 2).reduce((a, b) => a + b);
    return 10 * Math.log10(sum / 201);
  };

  it('does not make the sound quieter when it is turned up', async () => {
    const levels = await Promise.all([0, 0.01, 0.1, 0.35, 1].map((drive) => level(drive, 1)));
    for (const [i, now] of levels.slice(1).entries()) expect(now).toBeGreaterThanOrEqual(levels[i] - 0.2);
    expect(levels.at(-1) - levels[0]).toBeLessThan(3);
  });

  it('is what it was in old projects', async () => {
    expect(await level(0.01, 0) - await level(0, 0)).toBeCloseTo(-7.9, 0);
  });

  it('goes on bending above full scale, where it used to be cut off flat', () => {
    for (const drive of [0.02, 0.3, 1]) {
      const [before, now] = [driveCurve(drive, 1), driveCurve(drive, 2)];
      const middle = (now.length - 1) / 2;
      expect(Array.from(now.slice(middle - 512, middle + 513))).toEqual(Array.from(before)); // up to 1 the same sound
      for (let i = middle + 1; i < now.length; i++) expect(now[i]).toBeGreaterThan(now[i - 1]);
      expect(now[middle + 512 * 2]).toBeGreaterThan(before.at(-1));
    }
  });

  it.each([['zenith', ZenithSynthInstrument, KEYS], ['vasynth', VASynthInstrument, '808 Bass']])('a running %s keeps its input and its curve together', async (type, Instrument, presetName) => {
    const instrument = new Instrument({ id: 'x', name: 'x', type, presetName, voicing: 1 }, fakeContext());
    await instrument.initialize();
    instrument.updateParameters({ filterSettings: { drive: 0.2 } });
    instrument.noteOn(48, 100, 0.1);
    const voice = instrument.voices.values().next().value;
    const { length } = voice.filterDrive.curve;
    voice.setVoicing(2);
    voice.setFilter({ drive: 0.5 });
    expect(voice.driveInput).toBeNull();
    expect(voice.filterDrive.curve).toHaveLength(length);
    instrument.noteOff(48, 0.2);
    const fresh = new Instrument({ id: 'y', name: 'y', type, presetName }, fakeContext());
    await fresh.initialize();
    fresh.updateParameters({ filterSettings: { drive: 0.2 } });
    fresh.noteOn(48, 100, 0.1);
    const next = fresh.voices.values().next().value;
    expect(next.driveInput.gain.value).toBe(1 / DRIVE_ROOM);
    expect(next.filterDrive.curve).toHaveLength((length - 1) * DRIVE_ROOM + 1);
  });

  it('leaves the factory sounds as loud as they were', () => {
    for (const name of getZenithPresetNames()) {
      const [now, before] = [getZenithPreset(name, 2), getZenithPreset(name, 0)];
      const { drive } = now.filter;
      const out = (preset, voicing) => preset.masterVolume * (drive > 0.001 ? driveCurve(drive, voicing)[700] : 1);
      expect(out(now, 1) / out(before, 0), name).toBeCloseTo(1, 5);
      expect((now.masterVolume * now.transient.level) / (before.masterVolume * before.transient.level || 1), name).toBeCloseTo(before.transient.level ? 1 : 0, 5);
    }
  });
});

describe('the waves of the saws and pulses', () => {
  const played = async (Instrument, type, voicing, osc) => {
    const context = fakeContext();
    const preset = { voicing, modulation: [], fm: { enabled: false }, oscillators: [{ enabled: true, level: 0.5, unisonVoices: 1, ...osc }, { enabled: false }, { enabled: false }, { enabled: false }] };
    const instrument = new Instrument({ id: 'x', name: 'x', type, preset }, context);
    await instrument.initialize();
    instrument.noteOn(24, 100, 0.1);
    const [{ real, imag }] = context.waves;
    return Array.from(real, (x, k) => Math.hypot(x, imag[k]));
  };
  const heard = (wave) => wave.findLastIndex((size) => size > wave[1] / 1000) * 32.7; // Hz on a low C, down to -60 dB

  it.each([
    ['Nova', ZenithSynthInstrument, 'zenith', { waveform: 'reese_grit' }],
    ['Nova unison', ZenithSynthInstrument, 'zenith', { waveform: 'supersaw', unisonVoices: 5 }],
    ['Nova morph', ZenithSynthInstrument, 'zenith', { waveform: 'warm_saw', waveformB: 'acid_303', morph: 0.5 }],
    ['Nova pulse', ZenithSynthInstrument, 'zenith', { waveform: 'square', pulseWidth: 0.3 }],
    ['Volt', VASynthInstrument, 'vasynth', { waveform: 'acid_303' }],
  ])('%s has overtones for the filter to open on a low note', async (_, Instrument, type, osc) => {
    const [now, before] = [await played(Instrument, type, 1, osc), await played(Instrument, type, 0, osc)];
    expect(heard(before)).toBeLessThan(2100);
    expect(heard(now)).toBeGreaterThan(5000);
    // The colour of the lower harmonics is the recipe itself
    for (let k = 1; k <= 32; k++) expect(now[k]).toBeCloseTo(before[k], 6);
  });
});

describe('the loudness of factory sounds', () => {
  const made = async (Instrument, instrument) => {
    const synth = new Instrument(instrument, fakeContext());
    await synth.initialize();
    return synth;
  };
  const out = (synth) => synth.effects.output.gain.now;

  it('is evened out for every sound of both synths', () => {
    expect(Object.keys(NOVA_TRIMS).sort()).toEqual(getZenithPresetNames().sort());
    expect(Object.keys(VOLT_TRIMS).sort()).toEqual(getPresetNames().sort());
    for (const trim of [...Object.values(NOVA_TRIMS), ...Object.values(VOLT_TRIMS)]) expect(Math.abs(trim)).toBeLessThan(20);
  });

  it.each([
    ['zenith', ZenithSynthInstrument, 'Drill Glide Bass', ZENITH_PRESETS, NOVA_TRIMS],
    ['vasynth', VASynthInstrument, '808 Bass', SYNTH_PRESETS, { '808 Bass': VOLT_TRIMS['808 Bass'] - VOLT_DRIVE_GAIN_DB['808 Bass'] }],
  ])('an old %s, stored by the name of its sound, keeps volume, drive and strike', async (type, Instrument, presetName, factory, trims) => {
    const old = await made(Instrument, open({ type, presetName }));
    expect(old.preset).toMatchObject({ voicing: 0, masterVolume: factory[presetName].masterVolume, filter: factory[presetName].filter });
    if (type === 'zenith') expect(old.preset.transient.level).toBe(factory[presetName].transient.level);
    expect(out(old)).toBe(1);
    const now = await made(Instrument, { id: 'y', name: 'y', type, presetName });
    expect(20 * Math.log10(out(now))).toBeCloseTo(trims[presetName], 5);
  });

  it('goes with the sound: one the user saved before is not trimmed like the one it replaces', async () => {
    const synth = await made(ZenithSynthInstrument, { id: 'x', name: 'x', type: 'zenith', presetName: 'Drill Glide Bass' });
    const { voicing: _, ...before } = readPatch('zenith', { presetName: KEYS, voicing: 0 });
    delete before.effects.trim;
    synth.updateParameters(patchToEngine('zenith', savedPatch('zenith', before)));
    expect(out(synth)).toBe(1);
    expect(synth.preset.voicing).toBe(0);
  });
});

describe('Volt factory headroom before the rack', () => {
  it.each([
    ['E. Piano', 3.5, -4.87],
    ['Organ', 4.5, -3.99],
    ['Warm Pad', 3.5, -4.71],
  ])('%s leaves room for chords without changing saved levels', (presetName, reduction, trim) => {
    const legacy = readPatch('vasynth', { presetName, voicing: 0 });
    const current = readPatch('vasynth', { presetName, voicing: 1 });
    expect(legacy.masterVolume).toBe(SYNTH_PRESETS[presetName].masterVolume);
    expect(legacy.effects.trim).toBe(0);
    expect(20 * Math.log10(legacy.masterVolume / current.masterVolume)).toBeCloseTo(reduction, 6);
    expect(current.effects.trim).toBe(trim);
    const own = { presetName, voicing: 1, masterVolume: 0.63, effects: { trim: -2 } };
    expect(readPatch('vasynth', own)).toMatchObject({ masterVolume: 0.63, effects: { trim: -2 } });
    expect(readPatch('vasynth', { presetName, ...current })).toEqual(current);
  });

  it('leaves other factory inputs untouched', () => {
    for (const presetName of getPresetNames().filter(n => !['E. Piano', 'Organ', 'Warm Pad'].includes(n))) {
      expect(readPatch('vasynth', { presetName }).masterVolume).toBe(SYNTH_PRESETS[presetName].masterVolume);
    }
  });
});

describe('the organs', () => {
  const ORGANS = [['Nova', getZenithPreset, 'Gospel B3 Organ', ZENITH_PRESETS], ['Volt', getPreset, 'Organ', SYNTH_PRESETS]];
  const cents = ({ rate, depth }) => 1200 * Math.log2(1 + 2 * Math.PI * rate * depth); // how far a moving delay bends the pitch

  it.each(ORGANS)('%s stays in tune under its turning speaker, with the 16\' pipe an octave below the key', (_, preset, name) => {
    const { effects, oscillators } = preset(name);
    expect(effects.chorus.mix).toBeGreaterThan(0);
    expect(cents(effects.chorus)).toBeLessThan(20);
    const loudest = oscillators.filter((o) => o.enabled).reduce((a, o) => (o.level > a.level ? o : a));
    expect(loudest).toMatchObject({ waveform: 'organ_drawbar', octave: -1 });
  });

  it.each(ORGANS)('%s of a saved project sounds as it did', (_, preset, name, factory) => {
    for (const voicing of [0, 1, 2]) {
      const { oscillators, filter, effects } = preset(name, voicing);
      const { trim: _trim, ...fx } = effects;
      expect({ oscillators, filter, effects: fx }, voicing).toEqual(JSON.parse(JSON.stringify({ oscillators: factory[name].oscillators, filter: factory[name].filter, effects: factory[name].effects })));
    }
  });

  it('no factory sound bends its pitch by more than a third of a semitone', () => {
    const all = [...getZenithPresetNames().map((name) => [name, getZenithPreset(name)]), ...getPresetNames().map((name) => [name, getPreset(name)])];
    for (const [name, { effects: { chorus } }] of all) if (chorus?.mix > 0 && chorus.depth) expect(cents(chorus), name).toBeLessThan(33);
  });
});
