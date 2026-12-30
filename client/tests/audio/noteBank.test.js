import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstrumentFactory } from '@/lib/audio/instruments/InstrumentFactory';
import { backPatch } from '@/lib/audio/instruments/layer/back';
import { canRecord, openBank, recordedBytes, room, toneOf } from '@/lib/audio/instruments/layer/noteBank';
import { BackSynth, RecordedSynth } from '@/lib/audio/instruments/layer/RecordedSynth';
import { tempo } from '@/lib/audio/synth/LFO';
import { getZenithPreset } from '@/lib/audio/synth/zenithPresets';
import { fakeContext, madeOf } from './fakeAudio';

const RATE = 1000;
let renders; // every offline render, with a way to finish it
const flush = () => vi.advanceTimersByTimeAsync(1);
const finish = async () => { while (renders.some((r) => !r.over)) { renders.filter((r) => !r.over).forEach((r) => r.end()); await flush(); } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  renders = [];
  globalThis.OfflineAudioContext = class {
    constructor(channels, length, sampleRate) {
      Object.assign(this, fakeContext(0), { length, sampleRate, destination: {} });
      if (channels === 2) renders.push(this); // the other one asks how this browser plays a recording
    }
    startRendering() {
      if (!renders.includes(this)) return Promise.resolve({ getChannelData: () => new Float32Array(this.length).fill(1) });
      const buffer = this.createBuffer(2, this.length, this.sampleRate);
      for (let c = 0; c < 2; c++) buffer.getChannelData(c).forEach((_, i, x) => { x[i] = i; });
      return new Promise((done) => { this.end = () => { this.over = true; done(buffer); }; });
    }
  };
});
afterEach(async () => {
  await finish();
  await vi.advanceTimersByTimeAsync(60000); // everything unused is forgotten
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete globalThis.OfflineAudioContext;
});

const sound = (name, more) => ({ ...getZenithPreset(name, 1), ...more });
const back = (presetName) => ({ presetName, voicing: 1, at: 0.25, amount: 0.4, fit: { home: 60, octave: 0, cut: 170, dark: 0, attack: 0.25, level: -10, gain: 0 } });
const make = async (Synth, presetName, patch) => {
  const context = Object.assign(fakeContext(1), { sampleRate: RATE });
  const instrument = new Synth({ id: 'b', name: 'b', type: 'zenith', presetName, voicing: 1, ...patch }, context);
  await instrument.initialize();
  return { instrument, context };
};
const pad = (presetName = 'Juno Dream Pad') => make(RecordedSynth, presetName);
const behind = (presetName = 'Juno Dream Pad') => make(BackSynth, presetName, backPatch(back(presetName)));
/** A pad that has recorded what it is asked to play. */
const recorded = async (notes, presetName) => {
  const made = await pad(presetName);
  made.instrument.prepare(notes);
  await finish();
  return made;
};
const sources = (context) => madeOf(context, 'BufferSource');
const oscillators = (context) => madeOf(context, 'Oscillator').length;

describe('recording a sound', () => {
  it('records each region once for everyone, and forgets it when nobody plays it any more', async () => {
    const [a, b] = [openBank(sound('Juno Dream Pad'), RATE), openBank(sound('Juno Dream Pad'), RATE)];
    expect(b).toBe(a);
    const ready = a.prepare([59, 60, 61, 64]);
    await flush();
    expect(renders).toHaveLength(2); // 60 for the first three, 63 for the last
    await finish();
    await ready;
    expect(a.find(61)).toBe(a.find(59));
    expect(Math.abs(a.find(64).note - 63)).toBeLessThan(0.6);
    expect(recordedBytes()).toBeGreaterThan(0);

    a.release();
    await vi.advanceTimersByTimeAsync(60000);
    expect(openBank(sound('Juno Dream Pad'), RATE)).toBe(a);
    a.release();
    b.release();
    await vi.advanceTimersByTimeAsync(60000);
    expect(recordedBytes()).toBe(0);
  });

  it('starts with the notes that are needed, a few at a time, and drops what is no longer wanted', async () => {
    const bank = openBank(sound('Glass Tide'), RATE);
    bank.prepareAround(60);
    const ready = bank.prepare([90]);
    await flush();
    expect(renders.length).toBeLessThanOrEqual(4);
    const first = renders.length;
    renders[0].end();
    await flush();
    const pitch = madeOf(renders[first], 'Oscillator').map((osc) => osc.frequency.events[0][1]);
    expect(Math.max(...pitch)).toBeGreaterThan(1400); // key 90 went past the others
    bank.release();
    await finish();
    await ready;
    expect(renders.length).toBeLessThan(10);
  });

  it('closes its loop: every oscillator goes round a whole number of times, hardly out of tune', async () => {
    const bank = openBank(sound('Juno Dream Pad'), RATE);
    bank.prepare([57, 36]);
    await finish();
    for (const [i, note] of [36, 57].entries()) { // the last one asked for goes first
      const { loopStart, loopEnd } = bank.find(note);
      const tones = madeOf(renders[i], 'Oscillator').filter(({ detune }) => detune.events.length); // the rest are LFOs
      expect(tones.length).toBeGreaterThan(5);
      for (const { frequency, detune } of tones) {
        const heard = frequency.events.at(-1)[1] * 2 ** (detune.events[0][1] / 1200);
        expect(heard * (loopEnd - loopStart)).toBeCloseTo(Math.round(heard * (loopEnd - loopStart)), 6);
        expect(Math.abs(1200 * Math.log2(frequency.events.at(-1)[1] / frequency.events[0][1]))).toBeLessThan(1.8);
        expect(frequency.events.at(-1)[2]).toBe(0); // from the first sample on
      }
    }
    bank.release();
  });

  it('slides the end into the beginning, and takes longer where something moves slowly', async () => {
    const [still, moving] = ['Juno Dream Pad', 'Glass Tide'].map((name) => openBank(sound(name), RATE));
    still.prepare([72]);
    moving.prepare([72]);
    await finish();
    const [a, b] = [still.find(72), moving.find(72)];
    expect(a.buffer.getChannelData(0)[Math.round(a.loopEnd * RATE) - 1]).toBeCloseTo(a.loopStart * RATE - 1, 1);
    expect(a.loopEnd - a.loopStart).toBe(4);
    expect(b.loopEnd - b.loopStart).toBeGreaterThan(5);
    expect(b.loopEnd - b.loopStart).toBeLessThanOrEqual(10);
    [still, moving].forEach((bank) => bank.release());
  });

  it('records how hard a key is hit only where that is in the tone', async () => {
    const [plain, touched] = ['Juno Dream Pad', 'Solar Drift Pad'].map((name) => openBank(sound(name), RATE));
    const notes = [[60, 40], [60, 90], [60, 92], [60, 120]];
    plain.prepare(notes);
    await finish();
    expect(renders).toHaveLength(1);
    touched.prepare(notes);
    await finish();
    expect(renders).toHaveLength(4);
    expect(touched.find(60, 92)).toBe(touched.find(60, 90));
    [plain, touched].forEach((bank) => bank.release());
  });

  it('leaves alone what a recording cannot hold', () => {
    const able = (name, more) => canRecord(sound(name, more));
    expect(['Juno Dream Pad', 'Rising Choir', 'Solar Drift Pad'].map((name) => able(name))).toEqual([true, true, true]);
    expect(able('Spinz 808 Sub')).toBe(false); // mono
    expect(able('Reverse Swell')).toBe(false); // an envelope in the tone
    const route = (source, destination, amount) => [{ enabled: true, source, destination, amount }];
    expect(able('Glass Tide', { modulation: route('lfo_1', 'osc.1.detune', 0.1) })).toBe(false); // the pitch would jump
    expect(able('Glass Tide', { modulation: route('lfo_1', 'osc.1.detune', 0) })).toBe(true);
    expect(able('Glass Tide', { modulation: route('env_1', 'filter.cutoff', 1) })).toBe(true); // the filter is live
  });

  it('depends on the tone alone: other dials keep the recordings', () => {
    const tone = (more) => toneOf(sound('Juno Dream Pad', more));
    const { filter, oscillators: four } = sound('Juno Dream Pad');
    expect(tone({ filter: { ...filter, cutoff: 5000, resonance: 7 }, amplitudeEnvelope: {}, filterEnvelope: {}, effects: {}, masterVolume: 0.1 })).toBe(tone());
    expect(tone({ filter: { ...filter, drive: 0.9 } })).not.toBe(tone());
    expect(tone({ oscillators: four.map((osc) => ({ ...osc, detune: 3 })) })).not.toBe(tone());
  });

  it('has other recordings at another tempo, for a tone that is moved in time only', () => {
    const before = tempo.bpm;
    const [free, synced] = ['Glass Tide', 'Trance Gate Pad'].map((name) => openBank(sound(name), RATE));
    tempo.bpm = before + 20;
    const [freeNow, syncedNow] = ['Glass Tide', 'Trance Gate Pad'].map((name) => openBank(sound(name), RATE));
    tempo.bpm = before;
    expect(freeNow).toBe(free);
    expect(syncedNow).not.toBe(synced);
    [free, synced, freeNow, syncedNow].forEach((bank) => bank.release());
  });

  it('keeps to its room: what has not been played for a while goes, what is in use stays and the rest is played live', async () => {
    const before = room.bytes;
    const bank = openBank(sound('Juno Dream Pad'), RATE);
    room.bytes = 2 * 4.5 * RATE * 8;
    bank.prepare([60, 72]);
    await finish();
    const ready = bank.prepare([84]);
    await finish();
    expect(await ready).toEqual([null]);
    await vi.advanceTimersByTimeAsync(50000);
    expect(bank.find(72)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(20000);
    bank.prepare([84]);
    await finish();
    expect([72, 84].map((note) => Boolean(bank.find(note)))).toEqual([true, true]);
    expect(recordedBytes()).toBeLessThanOrEqual(room.bytes);
    expect(bank.find(60)).toBeNull();
    await finish();
    room.bytes = before;
    bank.release();
  });
});

describe('Nova song playback', () => {
  it('keeps the original unison, tuning and velocity of a prepared chord', async () => {
    const chord = [[60, 90], [64, 80], [67, 84]];
    const { instrument } = await recorded(chord, 'Neon Poly Keys');
    expect(renders).toHaveLength(0);
    for (const [key, velocity] of chord) instrument.noteOn(key, velocity, 2);
    const voices = [...instrument.voices.values()];
    expect(voices.map(v => v.number)).toEqual([0, 1, 2]);
    expect(voices.map(v => v.currentVelocity)).toEqual([90, 80, 84]);
    for (const voice of voices) {
      expect(voice.recording).toBeUndefined();
      expect(voice.oscillators[0].voices).toBe(3);
    }
    instrument.dispose();
  });

  it('retains the cheaper recording in low-load mode and drops it on return to full quality', async () => {
    const { instrument } = await pad('Neon Poly Keys');
    instrument.setLowLoadMode(true);
    instrument.prepare([[60, 90], [64, 80]]);
    await finish();
    instrument.noteOn(60, 90, 2);
    expect(instrument.voices.get(60).recording).toBeTruthy();
    instrument.setLowLoadMode(false);
    instrument.noteOn(64, 80, 2);
    expect(instrument.voices.get(64).recording).toBeUndefined();
    instrument.dispose();
  });

  it('lets a released key ring into a new chord and cleans up only the old voice', async () => {
    const { instrument } = await pad('Velvet Reed Keys');
    instrument.noteOn(64, 80, 1);
    const old = instrument.voices.get(64);
    const cut = vi.spyOn(old, 'fastStop');
    instrument.noteOff(64, 1.25);
    expect(old.stopsAt).toBeGreaterThan(1.5);
    instrument.noteOn(64, 80, 1.5);
    const next = instrument.voices.get(64);
    expect(cut).not.toHaveBeenCalled();
    expect(instrument._releasingVoices.has(old)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(instrument._releasingVoices.has(old)).toBe(false);
    expect(instrument.voices.get(64)).toBe(next);
    instrument.dispose();
  });

  it('starts the chorus and note sequence afresh without leaving the old LFO connected', async () => {
    const { instrument } = await pad('Velvet Reed Keys');
    instrument.noteOn(60, 90, 1);
    const fx = instrument.effects;
    const old = fx.chorusLfo;
    instrument.startSongAt(3);
    expect(old.stopped).toBeDefined();
    expect(old.outputs.size).toBe(0);
    expect(fx.chorusLfo.started).toBe(3);
    expect(fx.chorusLfo.frequency.events.at(-1)).toEqual(['target', instrument.preset.effects.chorus.rate, 3]);
    expect(fx.chorusLfo.outputs).toEqual(new Set([fx.chorusDepthL, fx.chorusDepthR]));
    instrument.noteOn(67, 90, 3.25);
    expect(instrument.voices.get(67).number).toBe(0);
    fx.update({ chorus: { mix: 0 } });
    const disconnected = fx.chorusLfo;
    instrument.startSongAt(4);
    expect(fx.chorusLfo).toBe(disconnected);
    instrument.dispose();
  });
});

describe('a pad', () => {
  it('plays live until the recording is there, then from it, through its own filter, envelope, slide and place', async () => {
    const { instrument, context } = await pad();
    instrument.prepare([[60, 90]]);
    instrument.noteOn(60, 90, 2);
    expect(sources(context)).toHaveLength(0);
    expect(oscillators(context)).toBeGreaterThan(5);
    instrument.noteOff(60, 3);
    await finish();

    const before = oscillators(context);
    instrument.noteOn(61, 127, 4, { pan: 0.5, slide: { cents: 200, after: 0.5, duration: 0.2 } });
    const [source] = sources(context);
    expect([source.started, source.loop, oscillators(context)]).toEqual([4, true, before]);
    expect(1200 * Math.log2(source.playbackRate.events[0][1])).toBeGreaterThan(50);
    const voice = instrument.voices.get(61);
    expect([...[...source.outputs][0].outputs]).toEqual([voice.filter]);
    expect(voice.filter.frequency.events.some(([kind]) => kind === 'curve')).toBe(true);
    expect(voice.amplitudeGain.gain.events).toContainEqual(['line', 1, 4 + instrument.preset.amplitudeEnvelope.attack]);
    const glide = madeOf(context, 'ConstantSource').find((node) => node.outputs.has(source.detune));
    expect(glide.offset.events.at(-1)).toEqual(['line', 200, 4.7]);
    expect(voice.panner.pan.value).toBe(0.5);

    instrument.noteOff(61, 5);
    expect(source.stopped).toBeCloseTo(5 + instrument.preset.amplitudeEnvelope.release + 0.1);
    instrument.dispose();
  });

  it('gives a held note its oscillators when one of their dials turns, and records again once it rests', async () => {
    const { instrument, context } = await recorded([[60, 90]]);
    instrument.noteOn(60, 90, 1);
    const [source] = sources(context);
    const before = oscillators(context);
    context.currentTime = 2;
    const turn = (level) => instrument.updateParameters({ oscillatorSettings: instrument.preset.oscillators.map((osc) => ({ ...osc, level })) });
    turn(0.3);
    expect(oscillators(context)).toBeGreaterThan(before + 5);
    expect(source.stopped).toBeCloseTo(2.06);
    const now = oscillators(context);
    turn(0.31);
    expect(oscillators(context)).toBe(now); // it stays with them
    instrument.noteOn(64, 90, 2);
    expect(instrument.voices.get(64).recording).toBeUndefined();

    await vi.advanceTimersByTimeAsync(500);
    turn(0.32);
    await vi.advanceTimersByTimeAsync(500);
    expect(renders).toHaveLength(1); // the hand is still on it
    await vi.advanceTimersByTimeAsync(300);
    expect(renders).toHaveLength(2);
    await finish();
    instrument.noteOn(60, 90, 3);
    expect(instrument.voices.get(60).recording).toBeTruthy();
    instrument.dispose();
  });

  it('turns every other dial on the recording itself', async () => {
    const { instrument, context } = await recorded([[60, 90]]);
    instrument.noteOn(60, 90, 1);
    const before = oscillators(context);
    const { filter, amplitudeEnvelope, oscillators: four } = instrument.preset;
    instrument.updateParameters({ oscillatorSettings: structuredClone(four), filterSettings: { ...filter, cutoff: 3000 }, amplitudeEnvelope: { ...amplitudeEnvelope, release: 0.2 }, effects: { drive: 0.4 } });
    const voice = instrument.voices.get(60);
    expect(voice.recording).toBeTruthy();
    expect(voice.filter.detune.events.at(-1)[1]).toBeGreaterThan(1000);
    expect([voice.amplitudeEnvelope.releaseTime, oscillators(context), instrument.bank !== null]).toEqual([0.2, before, true]);
    instrument.dispose();
  });

  it('follows the wheel: the filter on the recording, a tone it moves with oscillators', async () => {
    const wheel = (destination) => [{ enabled: true, source: 'mod_wheel', destination, amount: 0.5 }];
    for (const [destination, stays] of [['filter.cutoff', true], ['osc.1.morph', false]]) {
      const { instrument, context } = await pad();
      instrument.preset.modulation = wheel(destination);
      instrument.prepare([[60, 90]]);
      await finish();
      instrument.noteOn(60, 90, 1);
      const voice = instrument.voices.get(60);
      const routes = madeOf(context, 'ConstantSource').length; // at rest a route costs nothing
      instrument.setExpression({ modWheel: 100 });
      expect(Boolean(voice.recording)).toBe(stays);
      const moved = madeOf(context, 'ConstantSource').slice(routes).map((node) => node.offset.value);
      expect(moved).toContain(100 / 127);
      instrument.noteOn(64, 90, 2, { modWheel: 100 });
      expect(Boolean(instrument.voices.get(64).recording)).toBe(false); // nothing recorded for this key yet
      instrument.dispose();
    }
  });

  it('plays a note live that begins with the wheel turned, where the wheel is in the tone', async () => {
    const { instrument } = await recorded([[60, 90]]); // its wheel moves osc 1
    instrument.noteOn(60, 90, 1, { modWheel: 100 });
    expect(instrument.voices.get(60).recording).toBeUndefined();
    instrument.dispose();
  });

  it('records nothing for a sound that is only tried out, nor for one that costs little', async () => {
    const { instrument } = await pad();
    instrument.noteOn(60, 90, 1);
    instrument.updateParameters({ filterSettings: { ...instrument.preset.filter, drive: 0.5 } });
    await vi.advanceTimersByTimeAsync(2000);
    const small = await pad('Midnight Rhodes');
    small.instrument.prepare([[60, 90]]);
    await flush();
    expect(renders).toHaveLength(0);
    [instrument, small.instrument].forEach((x) => x.dispose());
  });

  it('is what the studio plays, and never what an export plays', async () => {
    const data = { id: 'p', name: 'p', type: 'zenith', presetName: 'Juno Dream Pad', voicing: 1 };
    const instrument = await InstrumentFactory.createPlaybackInstrument(data, Object.assign(fakeContext(1), { sampleRate: RATE }));
    expect(instrument).toBeInstanceOf(RecordedSynth);
    vi.spyOn(instrument, '_isOfflineContext').mockReturnValue(true);
    expect(instrument.prepare([[60, 90]])).toBeUndefined();
    instrument.dispose();
  });
});

describe('the sound behind a recording', () => {
  it('is as loud live as from the recording, however hard the key was hit', async () => {
    const { instrument } = await behind();
    instrument.record(60);
    instrument.noteOn(60, 30, 2);
    const live = instrument.voices.get(60);
    await finish();
    instrument.noteOn(64, 30, 2);
    const played = instrument.voices.get(64);
    expect([live.recording, Boolean(played.recording)]).toEqual([undefined, true]);
    for (const voice of [live, played]) {
      expect(voice.currentVelocity).toBe(90);
      const level = voice.masterGain.gain.value * (1 - 0.35 + (0.35 * 90) / 127);
      expect(level).toBeCloseTo(voice.masterVolume * (1 - 0.35 + (0.35 * 30) / 127));
    }
    instrument.dispose();
  });

  it('is ready for an export before its first note', async () => {
    const { instrument } = await behind();
    vi.spyOn(instrument, '_isOfflineContext').mockReturnValue(true);
    instrument.record(60);
    await flush();
    expect(renders).toHaveLength(0); // only what the export plays
    let ready = false;
    instrument.prepare([72, 73]).then(() => { ready = true; });
    await flush();
    expect(ready).toBe(false);
    await finish();
    expect(ready).toBe(true);
    expect(renders).toHaveLength(1);
    instrument.dispose();
  });
});
