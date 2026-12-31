import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYERED_PRESETS, layeredInstrument } from '@/config/layeredPresets';
import { InstrumentFactory } from '@/lib/audio/instruments/InstrumentFactory';
import { backLead, backPatch } from '@/lib/audio/instruments/layer/back';
import { LayeredInstrument, withBack } from '@/lib/audio/instruments/layer/LayeredInstrument';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { fakeContext, madeOf } from './fakeAudio';

const back = { presetName: 'Juno Dream Pad', voicing: 1, at: 0.25, amount: 0.4, front: { envelopeEnabled: true, attack: 0, decay: 0, sustain: 100, release: 200 },
  fit: { home: 60, octave: -1, cut: 170, dark: -4, attack: 0.3, level: -10, gain: -0.5 } };
const multiSamples = [48, 60, 72].map((midiNote) => ({ url: `${midiNote}.wav`, midiNote }));
const sound = { id: 'k', name: 'Keys', type: 'sample', multiSamples, envelopeEnabled: true, attack: 0, decay: 700, sustain: 90, release: 200 };
const buffers = () => new Map(multiSamples.map(({ url }) => [url, { duration: 4, length: 4 * 44100, sampleRate: 44100, numberOfChannels: 1 }]));
const make = (data, context = fakeContext(1)) => InstrumentFactory.createPlaybackInstrument({ ...sound, ...data }, context, { sampleBuffers: buffers() });
const lead = backLead(back, 44100) / 44100;
const ready = () => vi.advanceTimersByTimeAsync(100);
const starts = (context, kind) => madeOf(context, kind).map((node) => node.started).filter((t) => t !== null);
/** When the notes of the synth begin; the chorus runs from the moment the sound is there. */
const synthStarts = (context, before) => [...new Set(starts(context, 'Oscillator').slice(before))];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // no offline audio here: the synth stays live
});

afterEach(() => vi.advanceTimersByTimeAsync(1000)); // recordings that were still waiting

describe('the factory', () => {
  it('returns the plain sampler when nothing is behind the recording', async () => {
    for (const data of [{}, { back: null }, { back: undefined }, { back: { presetName: 'Juno Dream Pad' } }]) {
      const instrument = await make(data);
      expect(instrument.constructor).toBe(MultiSampleInstrument);
      expect(madeOf(instrument.audioContext, 'Convolver')).toHaveLength(0);
    }
  });

  it('puts one synth behind recordings that are played as a melody, and nothing behind drums', async () => {
    expect(await make({ back })).toBeInstanceOf(LayeredInstrument);
    expect((await make({ back, oneShot: true })).constructor).toBe(MultiSampleInstrument);
  });
});

describe('playing', () => {
  it('starts the recording on the beat, and the synth earlier by its own delay in its own octave', async () => {
    const instrument = await make({ back });
    const { audioContext: context } = instrument;
    const before = starts(context, 'Oscillator').length;
    const noteOn = vi.spyOn(instrument.back, 'noteOn');
    instrument.triggerNote('C4', 100, 2);
    expect(starts(context, 'BufferSource')).toContain(2);
    expect(synthStarts(context, before)[0]).toBeCloseTo(2 - lead, 9);
    expect(lead).toBe((264 + 128) / 44100); // its limiter and its drive
    expect(noteOn.mock.calls[0].slice(0, 2)).toEqual([48, 100]);
  });

  it('never holds the recording back when a key is pressed', async () => {
    const instrument = await make({ back });
    const before = starts(instrument.audioContext, 'Oscillator').length;
    instrument.noteOn(60, 100);
    expect(starts(instrument.audioContext, 'BufferSource')).toContain(1);
    expect(synthStarts(instrument.audioContext, before)).toEqual([1]);
  });

  it('lets both go, also when Pitch was turned while the key was down', async () => {
    const instrument = await make({ back });
    const off = vi.spyOn(instrument.back, 'noteOff');
    instrument.noteOn(60, 100, 2);
    instrument.updateParameters({ pitch: 5 });
    instrument.releaseNote('C4', 3, 40);
    expect(off).toHaveBeenCalledWith(48, 3 - lead, 40);
    instrument.noteOn(60, 100, 4);
    instrument.noteOff(60, 5);
    expect(off.mock.calls.at(-1)[0]).toBe(53);
    expect(instrument.activeNotes.size).toBe(0);
  });

  it('silences both on Stop, mute and removal', async () => {
    const instrument = await make({ back });
    const { front, back: synth, gate } = instrument;
    const stops = [vi.spyOn(front, 'stopAll'), vi.spyOn(synth, 'stopAll')];
    instrument.noteOn(60, 100, 1);
    expect(instrument.isPlaying).toBe(true);
    instrument.stopAll();
    stops.forEach((stop) => expect(stop).toHaveBeenCalled());
    expect(instrument.isPlaying).toBe(false);

    instrument.setMute(true);
    expect(front.masterGain.gain.value).toBe(0);
    expect(gate.gain.value).toBe(0);
    instrument.setMute(false);
    expect(gate.gain.value).toBeCloseTo(10 ** (-10 / 20));

    const gone = [vi.spyOn(front, 'dispose'), vi.spyOn(synth, 'dispose')];
    const stage = vi.spyOn(instrument.automation, 'dispose');
    instrument.dispose();
    [...gone, stage].forEach((dispose) => expect(dispose).toHaveBeenCalledTimes(1));
  });

  it('passes on what only one of the two understands', async () => {
    const instrument = await make({ back });
    const { back: synth } = instrument;
    const calls = Object.fromEntries(['setExpression', 'updateBPM', 'onLoopRestart', 'setLowLoadMode', 'disposeFinishedVoices'].map((name) => [name, vi.spyOn(synth, name).mockImplementation(() => {})]));
    instrument.setExpression({ modWheel: 3 });
    instrument.updateBPM(90);
    instrument.onLoopRestart(1, 0);
    instrument.setLowLoadMode(true);
    const recording = vi.spyOn(instrument.front, 'disposeFinishedVoices').mockImplementation(() => {});
    instrument.disposeFinishedVoices(2);
    expect(recording).toHaveBeenCalledWith(2);
    Object.values(calls).forEach((call) => expect(call).toHaveBeenCalledTimes(1));
    expect(instrument.effects).toBe(synth.effects); // Stop flushes the tails of the synth
    expect(instrument.sampleBuffers.size).toBe(3);
    instrument.automation.prepare({ pitch: true });
    expect(synth.automation.pitch).toBe(instrument.front.automation.pitch);
  });
});

describe('adding and taking away while the song plays', () => {
  it('keeps the place in the mixer and the keys that are down', async () => {
    const plain = await make({});
    const { output, automation } = plain;
    plain.noteOn(60, 90, 1);
    plain.updateParameters({ back });
    const layered = withBack(plain, back);
    expect(layered).toBeInstanceOf(LayeredInstrument);
    expect([layered.output, layered.automation, layered.front]).toEqual([output, automation, plain]);
    layered.noteOn(64, 90, 1); // while its notes are being recorded
    layered.noteOff(64, 2);
    expect(layered.back).toBeNull();
    await ready();
    expect([...layered.back.activeNotes.keys()]).toEqual([48]);
    expect(withBack(layered, { ...back, amount: 0.8 })).toBe(layered);

    const other = layered.back;
    withBack(layered, { ...back, presetName: 'Glass Tide' });
    withBack(layered, { ...back, presetName: 'Glass Tide', amount: 0.7 });
    expect(layered.back).toBe(other); // goes on until the new one is ready
    const dropped = layered.next.back;
    withBack(layered, { ...back, presetName: 'Airline Pad' });
    expect(dropped.isInitialized).toBe(false);
    await ready();
    expect([layered.back.presetName, layered.settings.presetName, layered.next]).toEqual(['Airline Pad', 'Airline Pad', null]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(other.isInitialized).toBe(false);

    withBack(layered, { ...back, presetName: 'Glass Tide' });
    withBack(layered, { ...back, presetName: 'Airline Pad', amount: 0.3 }); // and back again before it came
    await ready();
    expect([layered.back.presetName, layered.settings.amount]).toEqual(['Airline Pad', 0.3]);

    const synth = layered.back;
    expect(withBack(layered, null)).toBe(plain);
    vi.runAllTimers();
    expect(synth.isInitialized).toBe(false);
    expect([plain.output, plain.automation]).toEqual([output, automation]);
    expect(plain.toneFilter.outputs.size).toBe(1);
  });

  it('leaves the recording its way to the mixer, also when it was opened together with the synth', async () => {
    const layered = await make({ back });
    const { output, automation } = layered;
    const plain = withBack(layered, null);
    expect([plain.output, plain.automation]).toEqual([output, automation]);
  });

  it('starts a new sound with its tone controls in place, or the first note clicks', async () => {
    const { back: { effects } } = await make({ back });
    expect(effects.eq.low.gain.events.at(-1).slice(0, 2)).toEqual(['set', -18]);
    expect(effects.eq.low.frequency.events.at(-1).slice(0, 2)).toEqual(['set', 170]);
  });

  it('listens to the recording alone without touching the project', async () => {
    const instrument = await make({ back });
    instrument.listenToFront(true);
    expect(instrument.front.data).toMatchObject({ decay: 0, sustain: 100 });
    expect(instrument.data).toMatchObject({ decay: 700, sustain: 90 });
    expect([instrument.gate.gain.value, instrument.mix.gain.value]).toEqual([0, 1]);
    instrument.listenToFront(false);
    expect(instrument.front.data).toBe(instrument.data);
    expect(instrument.gate.gain.value).toBeGreaterThan(0);
  });
});

describe.each(LAYERED_PRESETS)('$name', (preset) => {
  it('is a complete instrument with its fit already found', async () => {
    const data = layeredInstrument(preset);
    const { fit } = data.back;
    expect(Object.values(fit).every(Number.isFinite)).toBe(true);
    expect(backPatch(data.back).amplitudeEnvelope.attack).toBe(fit.attack);
    expect(data).toMatchObject({ type: 'sample', envelopeEnabled: true, cutItself: false });
    expect(data.back.front.sustain).toBe(100);
    data.back.amount = 0; // a copy: the list stays as it is
    expect(preset.patch.back.amount).toBeGreaterThan(0);
  });
});
