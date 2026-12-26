import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backPatch } from '@/lib/audio/instruments/layer/back';
import { canRecord, openBank, recordedBytes } from '@/lib/audio/instruments/layer/noteBank';
import { RecordedSynth } from '@/lib/audio/instruments/layer/RecordedSynth';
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
      renders.push(this);
    }
    startRendering() {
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
const synth = async (presetName = 'Juno Dream Pad') => {
  const context = Object.assign(fakeContext(1), { sampleRate: RATE });
  const instrument = new RecordedSynth({ id: 'b', name: 'b', type: 'zenith', presetName, voicing: 1, ...backPatch(back(presetName)) }, context);
  await instrument.initialize();
  return { instrument, context };
};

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

  it('closes its loop: every oscillator goes round a whole number of times, and the end slides into the beginning', async () => {
    const bank = openBank(sound('Juno Dream Pad'), RATE);
    bank.prepare([57]);
    await flush();
    const { buffer, loopStart, loopEnd } = await (async () => { await finish(); return bank.find(57); })();
    const cycles = loopEnd - loopStart;
    const oscillators = madeOf(renders[0], 'Oscillator').filter(({ detune }) => detune.events.length); // the rest are LFOs
    expect(oscillators.length).toBeGreaterThan(5);
    for (const { frequency, detune } of oscillators) {
      const heard = frequency.events.at(-1)[1] * 2 ** (detune.events[0][1] / 1200) * cycles;
      expect(heard).toBeCloseTo(Math.round(heard), 6);
      expect(frequency.events.at(-1)[2]).toBeLessThan(loopStart);
    }
    const x = buffer.getChannelData(0);
    expect(x[Math.round(loopEnd * RATE) - 1]).toBeCloseTo(loopStart * RATE - 1, 1);
    bank.release();
  });

  it('leaves mono sounds and sounds that answer to pressure live', () => {
    expect(['Juno Dream Pad', 'Spinz 808 Sub', 'Rising Choir'].map((name) => canRecord(sound(name)))).toEqual([true, false, false]);
  });

  it('has other recordings at another tempo, for a synced sound only', () => {
    const before = tempo.bpm;
    const [free, synced] = ['Glass Tide', 'Trance Gate Pad'].map((name) => openBank(sound(name), RATE));
    tempo.bpm = before + 20;
    const [freeNow, syncedNow] = ['Glass Tide', 'Trance Gate Pad'].map((name) => openBank(sound(name), RATE));
    tempo.bpm = before;
    expect(freeNow).toBe(free);
    expect(syncedNow).not.toBe(synced);
    [free, synced, freeNow, syncedNow].forEach((bank) => bank.release());
  });
});

describe('playing it', () => {
  it('plays live until the recording is there, then from it, with its own envelope, slide and place', async () => {
    const { instrument, context } = await synth();
    instrument.record(60);
    instrument.noteOn(60, 90, 2);
    expect(madeOf(context, 'BufferSource')).toHaveLength(0);
    expect(madeOf(context, 'Oscillator').length).toBeGreaterThan(5);
    instrument.noteOff(60, 3);
    await finish();

    const before = madeOf(context, 'Oscillator').length;
    instrument.noteOn(61, 127, 4, { pan: 0.5, slide: { cents: 200, after: 0.5, duration: 0.2 } });
    const [source] = madeOf(context, 'BufferSource');
    expect([source.started, source.loop, madeOf(context, 'Oscillator').length]).toEqual([4, true, before]);
    expect(1200 * Math.log2(source.playbackRate.events[0][1])).toBeGreaterThan(50);
    const [envelope] = [...source.outputs];
    expect(envelope.gain.events).toContainEqual(['line', 1, 4.25]);
    const glide = madeOf(context, 'ConstantSource').find((node) => node.outputs.has(source.detune));
    expect(glide.offset.events.at(-1)).toEqual(['line', 200, 4.7]);
    expect(instrument.voices.get(61).panner.pan.value).toBe(0.5);

    instrument.noteOff(61, 5);
    expect(source.stopped).toBeCloseTo(5 + instrument.preset.amplitudeEnvelope.release + 0.1);
    instrument.dispose();
  });

  it('is as loud live as from the recording, however hard the key was hit', async () => {
    const { instrument } = await synth();
    instrument.record(60);
    instrument.noteOn(60, 30, 2);
    const live = instrument.voices.get(60);
    expect(live.currentVelocity).toBe(90);
    const level = live.masterGain.gain.value * (1 - 0.35 + (0.35 * 90) / 127);
    expect(level).toBeCloseTo(live.masterVolume * (1 - 0.35 + (0.35 * 30) / 127));
    instrument.dispose();
  });

  it('is ready for an export before its first note', async () => {
    const { instrument } = await synth();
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
