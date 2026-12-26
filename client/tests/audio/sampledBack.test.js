import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordingById } from '@/config/layers';
import { InstrumentFactory } from '@/lib/audio/instruments/InstrumentFactory';
import { backLead, backPatch, backStrength, usable } from '@/lib/audio/instruments/layer/back';
import { LayeredInstrument, withBack } from '@/lib/audio/instruments/layer/LayeredInstrument';
import { placeOf } from '@/lib/audio/instruments/layer/measure';
import { SampledBack, withinRange } from '@/lib/audio/instruments/layer/SampledBack';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { pickPatch, readPatch } from '@/lib/audio/synth/synthPatch';
import { fakeContext, madeOf } from './fakeAudio';

const back = { recording: 'choir-oh', at: 0.3, amount: 0.4, front: { envelopeEnabled: true, attack: 0, decay: 0, sustain: 100, release: 200 },
  fit: { home: 60, octave: 0, cut: 170, dark: -4, attack: 0.3, level: -8, gain: -0.5 } };
const multiSamples = [48, 60, 72].map((midiNote) => ({ url: `${midiNote}.wav`, midiNote }));
const sound = { id: 'k', name: 'Keys', type: 'sample', multiSamples, envelopeEnabled: true, attack: 0, decay: 700, sustain: 90, release: 200 };
const buffer = (url) => ({ url, duration: 5, length: 5 * 44100, sampleRate: 44100, numberOfChannels: 2 });

let arrive; // lets everything that was asked for since the last time arrive
let asked;
let slow;
beforeEach(() => {
  vi.useFakeTimers();
  ['log', 'warn', 'error'].forEach((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  asked = [];
  slow = false;
  const waiting = [];
  arrive = async () => {
    waiting.splice(0).forEach((done) => done());
    await vi.advanceTimersByTimeAsync(1);
  };
  vi.spyOn(SampleLoader, 'preloadInstrument').mockImplementation(async (data) => {
    const urls = data.multiSamples.map(({ url }) => url);
    asked.push(urls);
    if (slow) await new Promise((done) => { waiting.push(done); });
    return new Map(urls.map((url) => [url, buffer(url)]));
  });
});
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const make = (data, options) => InstrumentFactory.createPlaybackInstrument({ ...sound, ...data }, fakeContext(1), options);
const playing = (instrument) => madeOf(instrument.audioContext, 'BufferSource').filter((source) => source.started !== null);

describe('a recording behind a recording', () => {
  it('is there before the instrument is, so that neither an export nor a first note goes without it', async () => {
    slow = true;
    let made = null;
    make({ back }).then((x) => { made = x; });
    await vi.advanceTimersByTimeAsync(50);
    expect(made).toBeNull();
    expect(asked).toHaveLength(2);
    await arrive();
    expect(made).toBeInstanceOf(LayeredInstrument);
    expect(made.back).toBeInstanceOf(SampledBack);
    expect(made.back.sampleBuffers.size).toBe(recordingById('choir-oh').multiSamples.length);
  });

  it('starts with the one in front, inside the part that is held, and comes in with its own envelope', async () => {
    const instrument = await make({ back });
    instrument.noteOn(60, 90, 2);
    const [front, behind] = playing(instrument);
    expect([front.started, behind.started]).toEqual([2, 2]);
    expect(backLead(back, 44100)).toBe(0);
    const { sustainLoop } = instrument.back.sampleMap.get(60);
    const mapping = instrument.back.sampleMap.get(60);
    expect(mapping.startAt).toBeGreaterThanOrEqual(sustainLoop.start);
    expect(mapping.startAt).toBeLessThan(sustainLoop.end);
    expect(behind.loop).toBe(true);
    expect(instrument.back.data).toMatchObject({ attack: 300, decay: 0, sustain: 100, releaseShape: 'natural' });
    instrument.noteOff(60, 3);
    expect(instrument.back.activeNotes.size).toBe(0);
  });

  it('answers the touch as a synth does there: louder, never another recording', async () => {
    const { back: choir } = await make({ back: { ...back, recording: 'flute' } });
    expect(choir.multiSamples.some((sample) => sample.velocityRange)).toBe(false);
    const level = (velocity) => { choir.strength = backStrength(velocity); return choir._getSampleMapping(80, 100).gain; };
    expect(level(127) / level(40)).toBeCloseTo(backStrength(127) / backStrength(40));
    expect(backPatch({ ...back, recording: 'flute' }).amplitudeEnvelope.velocitySensitivity).toBe(backPatch({ ...back, recording: undefined, presetName: 'Juno Dream Pad', voicing: 1 }).amplitudeEnvelope.velocitySensitivity);
  });

  it('makes room below and is darkened as a synth is', async () => {
    const instrument = await make({ back });
    const { low, high } = instrument.back;
    expect([low.gain.value, low.frequency.value, high.gain.value, high.frequency.value]).toEqual([-18, 170, -4, 2200]);
    withBack(instrument, { ...back, fit: { ...back.fit, dark: -9, attack: 0.5 } });
    expect(high.gain.value).toBe(-9);
    expect(instrument.back.data.attack).toBe(500);
  });

  it('stays in the range it was recorded in, an octave away if it must', async () => {
    expect([30, 41, 60, 85, 90].map((note) => withinRange(note, [45, 80]))).toEqual([42, 41, 60, 85, 78]);
    const { back: choir } = await make({ back });
    for (let note = 0; note < 128; note++) expect(Math.abs(choir.sampleMap.get(note).pitchShift)).toBeLessThanOrEqual(5.5);
  });

  it('is put where all that is played around it was recorded', () => {
    expect(placeOf({ recording: 'choir-oh' }, 75)).toMatchObject({ octave: -1, cut: 220 });
    expect(placeOf({ recording: 'choir-oh' }, 41)).toMatchObject({ octave: 0, cut: 0 });
    expect(placeOf({ recording: 'flute' }, 58).octave).toBe(1);
    expect(['choir-oh', 'studio-strings', 'cello'].map((recording) => placeOf({ recording }, 65).octave)).toEqual([0, 0, -1]); // a cello has its body below
  });

  it('is left out when nobody knows it, and the recording in front plays as ever', async () => {
    expect(usable({ ...back, recording: 'gone' })).toBeNull();
    const instrument = await make({ back: { ...back, recording: 'gone' } });
    expect(instrument.constructor).toBe(MultiSampleInstrument);
    expect(asked).toHaveLength(1);
  });

  it('only fetches what a few notes need, when no others will be played', async () => {
    const { back: choir } = await make({ back }, { notes: [60, 61, 72] });
    expect(choir.sampleBuffers.size).toBe(3); // B3, D4, C5
    choir.noteOn(61, 90, 2);
    expect(playing({ audioContext: choir.audioContext })).toHaveLength(1);
  });
});

describe('changing the sounds of a channel that is playing', () => {
  it('keeps the sound behind until the recordings of the next one have come', async () => {
    const instrument = await make({ back });
    const before = instrument.back;
    slow = true;
    withBack(instrument, { ...back, recording: 'studio-strings' });
    instrument.noteOn(60, 90, 1);
    expect(instrument.back).toBe(before);
    expect(before.activeNotes.size).toBe(1);
    await arrive();
    expect(instrument.back.recording).toBe('studio-strings');
    expect([...instrument.back.activeNotes.keys()]).toEqual([60]); // the key that is down goes on with it
    await vi.advanceTimersByTimeAsync(2000);
    expect(before.isInitialized).toBe(false);
  });

  it('lets go of what it no longer plays, without a complaint about the key that is down', async () => {
    const instrument = await make({ back });
    const before = instrument.back;
    instrument.noteOn(60, 90, 1);
    withBack(instrument, { ...back, recording: 'studio-strings' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(before.sampleBuffers.size).toBe(0);
    expect(before.sampleMap).toBeNull();
    expect([...instrument.activeNotes.keys()]).toEqual([60]);

    const { front, back: strings } = instrument;
    instrument.dispose();
    expect([front.sampleBuffers.size, strings.sampleBuffers.size]).toEqual([0, 0]);
    expect(console.error.mock.calls.filter(([text]) => /failed/.test(text))).toEqual([]);
  });

  it('does not come back to life when its recordings arrive too late', async () => {
    const instrument = await make({ back });
    slow = true;
    withBack(instrument, { ...back, recording: 'studio-strings' });
    const passedBy = instrument.next.back;
    withBack(instrument, back);
    await arrive();
    expect(passedBy.sampleBuffers.size).toBe(0);
    expect(instrument.back.recording).toBe('choir-oh');
  });

  const others = [50, 62].map((midiNote) => ({ url: `other${midiNote}.wav`, midiNote }));
  const patch = (settings) => ({ multiSamples: others, decay: 300, sustain: 70, back: settings });
  const change = (instrument, params) => { instrument.updateParameters(params); return withBack(instrument, params.back); };

  it.each([
    ['the same sound behind', { ...back, fit: { ...back.fit, level: -3 } }],
    ['another recording behind', { ...back, recording: 'studio-strings' }],
    ['a synth behind', { ...back, recording: undefined, presetName: 'Juno Dream Pad', voicing: 1 }],
  ])('puts another recording in front, its envelope and %s in place at one moment', async (_, settings) => {
    const instrument = await make({ back });
    const { front } = instrument;
    slow = true;
    expect(change(instrument, patch(settings))).toBe(instrument);
    await vi.advanceTimersByTimeAsync(200);
    expect(front.multiSamples).toBe(multiSamples);
    expect(front.data).toMatchObject({ decay: 700, sustain: 90 });
    expect(instrument.settings).toBe(back);
    expect(instrument.settling).toBe(true);
    await arrive();
    expect(front.multiSamples).toBe(others);
    expect(front.data).toMatchObject({ decay: 300, sustain: 70 });
    expect(front.sampleMap.get(60).url).toBe('other62.wav');
    expect(instrument.settings).toBe(settings);
    expect(instrument.settling).toBe(false);
    instrument.noteOn(60, 90, 2);
    expect(instrument.back.activeNotes.size).toBe(1);
  });

  it('forgets a recording that was only passed by', async () => {
    const instrument = await make({ back });
    slow = true;
    change(instrument, patch({ ...back, recording: 'studio-strings' }));
    change(instrument, { multiSamples: multiSamples.map((x) => ({ ...x })), decay: 650, sustain: 91, back });
    expect(instrument.front.data).toMatchObject({ decay: 650, sustain: 91 });
    await arrive();
    await arrive();
    expect(instrument.front.multiSamples).toBe(multiSamples);
    expect(instrument.settings).toBe(back);
    expect(instrument.back.recording).toBe('choir-oh');
  });

  it('works for a recording that stands alone, and gives it a back on the way', async () => {
    const plain = await make({});
    slow = true;
    const layered = change(plain, patch(back));
    expect(layered).toBeInstanceOf(LayeredInstrument);
    expect(plain.multiSamples).toBe(multiSamples);
    await arrive();
    expect(plain.multiSamples).toBe(others);
    expect(layered.back.recording).toBe('choir-oh');
    expect(change(layered, { multiSamples, decay: 0, sustain: 100, back: null })).toBe(plain);
    await arrive();
    expect(plain.multiSamples).toBe(multiSamples);
    expect(plain.data.sustain).toBe(100);
  });

  it('goes on with what it has when the others cannot be loaded', async () => {
    const plain = await make({});
    SampleLoader.preloadInstrument.mockResolvedValue(new Map());
    plain.updateParameters(patch(null));
    await vi.advanceTimersByTimeAsync(1);
    expect(plain.multiSamples).toBe(multiSamples);
    expect(plain.settling).toBe(false);
  });
});

describe('a sound that is kept without its recordings', () => {
  it('says which ones it was made with; a project carries them itself', () => {
    const { multiSamples: samples } = recordingById('wurlitzer');
    const patch = readPatch('sample', { multiSamples: samples, back });
    expect(patch.recording).toBe('wurlitzer');
    expect(readPatch('sample', patch)).toMatchObject({ recording: 'wurlitzer', back });
    expect('recording' in pickPatch('sample', { ...patch, multiSamples: samples })).toBe(false);
    expect('recording' in readPatch('sample', { multiSamples })).toBe(false);
  });
});
