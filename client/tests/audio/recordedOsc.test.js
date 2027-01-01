import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument.js';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader.js';
import { canRecord } from '@/lib/audio/instruments/layer/noteBank.js';
import { PEAKS, RecordedOsc, isRecorded, loadForListening, loadRecordings, recordingNow, sampleFor, startOf } from '@/lib/audio/synth/recordedOsc.js';
import { RECORDED_PRESETS } from '@/lib/audio/synth/recordedPresets.js';
import { RECORDED_LEADS } from '@/lib/audio/synth/recordedLeads.js';
import { RECORDED_BASSES } from '@/lib/audio/synth/recordedBasses.js';
import { RECORDED_KALIMBAS } from '@/lib/audio/synth/recordedKalimbas.js';
import { patchToPreset, readPatch } from '@/lib/audio/synth/synthPatch.js';
import { chosenRecording, sourceOf, waveOptions } from '@/features/instrument_editor/panel/waves.js';

const RATE = 8000;
const bufferOf = (length, channels = 1, rate = RATE) => {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return { length, sampleRate: rate, duration: length / rate, numberOfChannels: channels, getChannelData: (c) => data[c] };
};
const param = (value) => ({ value, setValueAtTime(x) { this.value = x; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} });
const node = (more) => ({ connect: (to) => to, disconnect() {}, ...more });
const context = {
  currentTime: 0,
  createGain: () => node({ gain: param(1) }),
  createBufferSource: () => node({ playbackRate: param(1), detune: param(0), start: vi.fn(), stop: vi.fn() }),
  createBuffer: (channels, length, rate) => bufferOf(length, channels, rate),
};
const HARP = { enabled: true, waveform: 'recording', recording: 'harp', level: 0.5 };

/** A string: a sine at the pitch of its key that dies away. */
const strings = async ({ multiSamples }) => new Map(multiSamples.map(({ url, midiNote }) => {
  const buffer = bufferOf(RATE * 3);
  const data = buffer.getChannelData(0);
  const step = (2 * Math.PI * 440 * 2 ** ((midiNote - 69) / 12)) / RATE;
  for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * step) * Math.exp(-i / RATE);
  return [url, buffer];
}));

describe('a recording in a slot of Nova', () => {
  let harp;
  beforeAll(async () => {
    vi.spyOn(SampleLoader, 'preloadInstrument').mockImplementation(strings);
    [harp] = await loadRecordings([HARP], context);
  });
  afterEach(() => vi.restoreAllMocks());

  it('plays the nearest recorded key at the pitch of the note', () => {
    const { midiNote, put } = sampleFor(harp, 61, 100);
    const osc = new RecordedOsc(context, 440 * 2 ** ((61 - 69) / 12), { recording: harp });
    expect(12 * Math.log2(osc.source.playbackRate.value)).toBeCloseTo(61 - midiNote + put.pitch, 5);
  });

  it('begins where it is told to, and never at the very end', () => {
    const sample = sampleFor(harp, 60, 100);
    expect(startOf(sample, 0)).toBe(0);
    expect(startOf(sample, 1)).toBeLessThan(sample.buffer.duration);
  });

  it('holds a moment at one level although the string dies away', () => {
    const { source } = new RecordedOsc(context, 261.6, { recording: harp, start: 0.2, hold: true });
    const data = source.buffer.getChannelData(0);
    const loud = (from) => Math.sqrt(data.slice(from, from + 800).reduce((sum, x) => sum + x * x, 0) / 800);
    expect(source.loop).toBe(true);
    expect(Math.abs(20 * Math.log10(loud(100) / loud(data.length - 900)))).toBeLessThan(1);
    const step = Math.max(...data.slice(1).map((x, i) => Math.abs(x - data[i])));
    expect(Math.abs(data[0] - data[data.length - 1])).toBeLessThanOrEqual(step * 1.2); // no click where it repeats
  });

  it('leaves the other slots alone when it cannot be loaded', async () => {
    vi.spyOn(SampleLoader, 'preloadInstrument').mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(loadRecordings([{ ...HARP, recording: 'cello' }], context)).resolves.toEqual([null]);
    expect(recordingNow('cello')).toBeNull();
  });

  it('brings only the keys of a phrase for a listen, at the level of the whole recording, and leaves nothing behind', async () => {
    const load = vi.spyOn(SampleLoader, 'preloadInstrument').mockImplementation(strings);
    const recordings = await loadForListening([{ ...HARP, recording: 'marimba', octave: 1 }], context, [{ note: 60, vel: 100 }, { note: 67, vel: 90 }]);
    expect(load.mock.calls[0][0].multiSamples.length).toBeLessThanOrEqual(2);
    expect(recordings.get('marimba').gain).toBeCloseTo(0.8 / PEAKS.marimba);
    expect(recordingNow('marimba')).toBe(null);
  });

  it('is held by the instrument that plays it, and by nobody once it plays something else', async () => {
    const nova = Object.assign(Object.create(ZenithSynthInstrument.prototype), { audioContext: context, voices: new Map(), _offlineVoices: [], preset: { oscillators: [HARP] } });
    await nova._holdRecordings();
    expect(nova.recordings).toEqual([harp]);
    nova.updateParameters({ oscillatorSettings: [{ ...HARP, waveform: 'sine' }] });
    await vi.waitFor(() => expect(nova.recordings).toEqual([]));
  });

  it('keeps only what was chosen last when two choices overlap', async () => {
    let arrive;
    vi.spyOn(SampleLoader, 'preloadInstrument').mockImplementation(async (wanted) => {
      await new Promise((resolve) => { arrive = resolve; });
      return strings(wanted);
    });
    const nova = Object.assign(Object.create(ZenithSynthInstrument.prototype), { audioContext: context, preset: { oscillators: [{ ...HARP, recording: 'marimba' }] } });
    const slow = nova._holdRecordings();
    nova.preset.oscillators = [HARP];
    await nova._holdRecordings();
    arrive();
    await slow;
    expect(nova.recordings).toEqual([harp]);
  });

  it('is kept by a project, and says nothing in a sound without one', () => {
    const saved = readPatch('zenith', { presetName: 'Paper Harp', oscillators: [{ ...HARP, start: 0.3, hold: true }] });
    expect(patchToPreset('zenith', JSON.parse(JSON.stringify(saved))).oscillators[0]).toMatchObject({ recording: 'harp', start: 0.3, hold: true });
    expect(readPatch('zenith', { presetName: 'Paper Harp' }).oscillators.some((osc) => 'recording' in osc)).toBe(false);
  });

  it('is played live, never recorded once more', () => {
    const preset = patchToPreset('zenith', { presetName: 'Paper Harp', modSlots: [], oscillators: [HARP] });
    expect(canRecord(preset)).toBe(false);
    preset.oscillators[0].enabled = false;
    expect(canRecord(preset)).toBe(true);
  });

  it('can be chosen in Nova and not in Volt', () => {
    const values = (recordings) => waveOptions('sine', { own: '', recordings }).map(({ value }) => value);
    expect(values(true)).toContain(sourceOf(HARP));
    expect(values(false).some(chosenRecording)).toBe(false);
    expect(chosenRecording(sourceOf(HARP))).toBe('harp');
    expect(isRecorded({ waveform: 'recording', recording: 'gone' })).toBe(false);
  });

  it.each(Object.entries(RECORDED_PRESETS))('is there for every slot of %s, and only the strikes are heard at once', (name, { oscillators, modulation }) => {
    const slots = oscillators.filter((o) => o.enabled);
    expect(slots.every(isRecorded)).toBe(true); // a mistyped id would only be silent
    expect(slots.some((o) => !o.hold && o.start === 0)).toBe(true);
    for (const { destination } of modulation.filter((m) => m.source === 'env_1')) {
      expect(oscillators[Number(destination.split('.')[1]) - 1]).toMatchObject({ hold: true, level: 0.01 });
    }
  });
});

describe('the recorded leads of Nova', () => {
  it.each(Object.entries(RECORDED_LEADS))('%s begins with a recording that is there, and no wave stands on a struck one', (name, { oscillators, modulation }) => {
    const slots = oscillators.filter((o) => o.enabled);
    const [recorded, waves] = [slots.filter((o) => o.waveform === 'recording'), slots.filter((o) => o.waveform !== 'recording')];
    expect(recorded.every(isRecorded)).toBe(true); // a mistyped id would only be silent
    expect(recorded.some((o) => !o.hold)).toBe(true);
    for (const wave of waves.filter((o) => o.waveform === 'sine')) expect(recorded.some((o) => o.octave === wave.octave)).toBe(false);
    for (const { destination } of modulation.filter((m) => m.source === 'env_1')) expect(oscillators[Number(destination.split('.')[1]) - 1].hold).toBe(true);
  });
});

describe('the recorded basses of Nova', () => {
  it.each(Object.entries(RECORDED_BASSES))('%s has a plain wave for its body, and every recording an octave above it', (name, { oscillators }) => {
    const slots = oscillators.filter((o) => o.enabled);
    const recorded = slots.filter((o) => o.waveform === 'recording');
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.every(isRecorded)).toBe(true);
    expect(recorded.every((o) => o.octave === 1)).toBe(true);
    expect(slots.filter((o) => o.waveform !== 'recording').every((o) => o.octave === 0)).toBe(true);
  });
});

describe('the kalimbas of Nova', () => {
  it.each(Object.entries(RECORDED_KALIMBAS))('%s is one recording and a tine that rings for a moment', (name, { oscillators, filterEnvelope, modulation }) => {
    const [body, tine, ...rest] = oscillators.filter((o) => o.enabled);
    expect(rest).toEqual([]); // a second body at this pitch would take notes away
    expect(isRecorded(body)).toBe(true);
    expect(2 ** (tine.octave + tine.semitone / 12)).toBeCloseTo(5.66, 1);
    expect(filterEnvelope).toMatchObject({ sustain: 0 });
    expect(filterEnvelope.decay).toBeLessThan(0.2);
    expect(modulation.some((m) => m.source === 'env_1' && m.destination === 'osc.2.level')).toBe(true);
  });
});
