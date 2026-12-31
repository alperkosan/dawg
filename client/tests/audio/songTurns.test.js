import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { songOrder } from '@/lib/audio/ConsolidationService';
import RenderEngine from '@/lib/audio/RenderEngine';
import { LayeredInstrument } from '@/lib/audio/instruments/layer/LayeredInstrument';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { setRenderPosition } from '@/lib/audio/effects/songTempo';
import { SynthMasterFX } from '@/lib/audio/synth/SynthMasterFX';
import { fakeContext } from './fakeAudio';

const clip = (id, startTime, more = {}) => ({ id, type: 'pattern', trackId: 't', patternId: 'p', startTime, duration: 4, ...more });
const audio = (id, frozenSource, more = {}) => ({ id, type: 'audio', trackId: 'x', startTime: 0, duration: 4, frozenSource, ...more });
const ids = (list) => list.map(({ id }) => id);

describe('the clips that count in a song', () => {
  it('keeps the ones that became audio, where they were', () => {
    const all = [clip('a', 0), clip('b', 4, { muted: true }), clip('c', 8), clip('off', 0, { muted: true }), audio('sound', { counted: true, mutedClipIds: ['b'] })];
    expect(ids(songOrder(all.filter((c) => !c.muted), all))).toEqual(['a', 'b', 'c']);
  });
  it('follows audio that was turned into audio again, and what audio took the place of', () => {
    const all = [clip('a', 0, { muted: true }), audio('one', { counted: true, mutedClipIds: ['a'] }, { muted: true }), audio('two', { counted: true, mutedClipIds: ['one'] }),
      audio('there', { counted: true, originalClips: [clip('was', 8)] })];
    expect(ids(songOrder(all.filter((c) => !c.muted), all))).toEqual(['a', 'was']);
  });
  it('leaves songs with older sounds as they are', () => {
    const all = [clip('a', 0, { muted: true }), clip('b', 4), audio('old', { mutedClipIds: ['a'], originalClips: [clip('was', 8)] })];
    expect(ids(songOrder(all.filter((c) => !c.muted), all))).toEqual(['b']);
  });
});

describe('a part of a song that is rendered alone', () => {
  let heard, lengths, cut;
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    heard = [];
    lengths = [];
    globalThis.OfflineAudioContext = class {
      constructor(channels, length, sampleRate) {
        Object.assign(this, fakeContext(), { length, sampleRate });
        this.destination = this.createGain();
        this.suspend = () => ({ then: (work) => work() });
        this.resume = () => {};
        this.createBuffer = (numberOfChannels, size, rate) => ({ numberOfChannels, length: size, duration: size / rate, sampleRate: rate, getChannelData: () => new Float32Array(size) });
        lengths.push(length);
        this.startRendering = async () => ({ numberOfChannels: 2, length, duration: length / sampleRate, sampleRate, getChannelData: () => new Float32Array(length) });
      }
    };
  });
  afterEach(() => { delete globalThis.OfflineAudioContext; vi.restoreAllMocks(); });

  const render = async (clips, options) => {
    const engine = new RenderEngine();
    engine._loadEffectWorklets = async () => {};
    engine._createGhostInstrument = async (context) => ({
      output: context.createGain(),
      instrument: { noteOn: (note, velocity, time) => heard.push([note, time]), noteOff() {}, passNote: (note) => heard.push([note, 'passed']) }
    });
    const patterns = Object.fromEntries([['p', 36], ['q', 38], ['later', 40]].map(([id, pitch]) => [id, { id, length: 16, data: { kit: [{ id, startTime: 0, pitch, length: 1, velocity: 100 }] } }]));
    ({ audioBuffer: { length: cut } } = await engine.renderClipsToAudio(clips, { patterns, instruments: { kit: { id: 'kit', type: 'sample', mixerTrackId: 'm' } }, mixerTracks: { m: { id: 'm', output: 'master', insertEffects: [{ id: 'fx', type: 'Chorus', settings: {} }] } }, bpm: 134, sampleRate: 44100, tailMode: 'cut', ...options }));
    return heard;
  };

  it('counts what came before it without a sound, and not what comes after', async () => {
    const all = [clip('a', 0), clip('b', 4, { patternId: 'q' }), clip('c', 8, { patternId: 'later' })];
    expect((await render([all[1]], { counted: all })).map(([note, time]) => [note, typeof time === 'number' ? 'played' : time])).toEqual([[36, 'passed'], [38, 'played']]);
  });

  it('begins 20 seconds before it on a block of the song, so that all is where the song has it, and is cut out', async () => {
    const all = [clip('a', 0), clip('b', 80), clip('c', 8)], begin = (80 * 60 / 134) * 44100, from = Math.floor((begin - 20 * 44100) / 128) * 128, length = Math.round((4 * 60 / 134) * 44100);
    const time = (await render([all[1]], { counted: all })).find(([, at]) => typeof at === 'number')[1];
    expect(from).toBeGreaterThan(0);
    expect(time * 44100).toBeCloseTo(begin - from, 5);
    expect(lengths[0]).toBe(Math.round(begin) - from + length);
    expect(cut).toBe(length);
  });

  it('begins a second before it where there are no effects to wait for', async () => {
    const all = [clip('a', 0), clip('b', 80)], most = (4 * 60 / 134 + 1) * 44100 + 128;
    for (const more of [{ mixerTracks: {} }, { includeTrackEffects: false }, { brief: true }]) {
      lengths = [];
      await render([all[1]], { counted: all, ...more });
      expect(lengths[0]).toBeGreaterThan(cut + 44099);
      expect(lengths[0]).toBeLessThanOrEqual(Math.ceil(most));
      expect(cut).toBe(Math.round((4 * 60 / 134) * 44100));
    }
  });

  it('begins with the song where that moves the speed of a sweep', async () => {
    const all = [clip('a', 0), clip('b', 80)], target = { kind: 'effect', channelId: 'm', effectId: 'fx', key: 'lfoRate', min: 0, max: 1 };
    const lane = (startTime) => new Map([['x', { id: 'x', target, clips: [{ startTime, duration: 8, points: [{ time: 0, value: 0.5 }] }] }]]);
    await render([all[1]], { counted: all, automation: lane(4) });
    await render([all[1]], { counted: all, automation: lane(90) });
    expect(lengths[0]).toBeGreaterThan(80 * 60 / 134 * 44100);
    expect(lengths[1]).toBeLessThan(25 * 44100);
  });

  it('begins with the song where that is nearer', async () => {
    const all = [clip('a', 0), clip('b', 8)], begin = (8 * 60 / 134) * 44100;
    const [, [, time]] = await render([all[1]], { counted: all });
    expect(time * 44100).toBeCloseTo(begin, 6);
    expect(lengths[0]).toBe(Math.round(begin) + Math.round(begin / 2));
  });

  it('is as before without the song', async () => {
    expect(await render([clip('b', 8)], {})).toEqual([[36, 0]]);
  });
});

describe('passing a note', () => {
  it('takes its turn between the takes of a drum, at its own strength', () => {
    const samples = [1, 2, 3].map((n) => ({ url: `${n}.wav`, note: 'C2', midiNote: 36, roundRobinIndex: n }));
    const kit = () => { const one = Object.assign(Object.create(MultiSampleInstrument.prototype), { data: {}, roundRobinCounters: new Map(), multiSamples: samples, sampleBuffers: new Map(samples.map(({ url }) => [url, {}])) }); one.sampleMap = one._buildSampleMap(); return one; };
    const one = kit();
    one.passNote(36, 100);
    expect(one._getSampleMapping(36, 100).url).toBe('2.wav');
    const pads = Object.assign(kit(), { data: { pads: [{ note: 36, muted: true }] } });
    pads.passNote(36, 100);
    expect(pads.roundRobinCounters.size).toBe(0); // a muted pad does not play either
  });
  it('gives the next note of a synth its number, also behind a recording', () => {
    const synth = Object.assign(Object.create(ZenithSynthInstrument.prototype), { noteCount: 0 });
    synth.passNote(60, 100);
    expect(synth.noteCount).toBe(1);
    const front = { passNote: vi.fn() }, layered = Object.assign(Object.create(LayeredInstrument.prototype), { front, back: synth, data: {}, settings: { amount: 0.5, fit: { octave: 0 } } });
    layered.passNote(60, 90);
    expect([front.passNote.mock.calls, synth.noteCount]).toEqual([[[60, 90]], 2]);
    layered.settings.amount = 0;
    layered.passNote(60, 90);
    expect(synth.noteCount).toBe(2);
  });
});

it('turns the chorus of a synth on from where the song has it', () => {
  const waves = [];
  const make = (before) => {
    const context = fakeContext(), createOscillator = context.createOscillator;
    context.createPeriodicWave = (real, imag) => ({ real, imag });
    context.createOscillator = (...args) => Object.assign(createOscillator(...args), { setPeriodicWave: (wave) => waves.push(wave) });
    setRenderPosition(context, 120, 8, null, { before });
    new SynthMasterFX(context).update({ chorus: { mix: 0.4, rate: 0.5, depth: 0.002 } });
  };
  make(0);
  expect(waves).toEqual([]);
  make(0.5); // a quarter of a turn
  expect(waves[0].real[1]).toBeCloseTo(1, 6);
  expect(waves[0].imag[1]).toBeCloseTo(0, 6);
});
