import { describe, expect, it } from 'vitest';
import { MULTI_SAMPLER_PRESETS } from '@/config/instrumentCategories';
import { recordingCorrection } from '@/config/recordingCorrections';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { SampleVoice } from '@/lib/audio/instruments/sample/SampleVoice';

const PIANO = '/audio/samples/instruments/salamander-piano';
const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
const node = () => ({ gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(), connect: (to) => to, disconnect() {}, start(...args) { this.started = args; }, stop() {} });
const context = { currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node, createBufferSource: node };
const buffer = { duration: 4, sampleRate: 48000, numberOfChannels: 2 };

/** What the sampler makes of a key: which recording, how far shifted, how loud, from where. */
function mapped(multiSamples, note) {
  const buffers = new Map(multiSamples.map((s) => [s.url, buffer]));
  const instrument = new MultiSampleInstrument({ id: 'i', name: 'i', type: 'sample', multiSamples }, context, buffers);
  instrument.sampleMap = instrument._buildSampleMap();
  return instrument._getSampleMapping(note, 100);
}
const play = (sample, data = {}) => {
  const voice = new SampleVoice(context);
  voice.initialize();
  voice.trigger(60, 127, 261.6, 0, { buffer, pitchShift: 0, ...sample }, data);
  return voice;
};

describe('the grand piano', () => {
  const { multiSamples } = MULTI_SAMPLER_PRESETS.acoustic.presets.find((p) => p.id === 'concert-grand-piano');

  it('has every recording measured', () => {
    for (const { url } of multiSamples) expect(recordingCorrection(url), url).toBeTruthy();
  });

  it('is brought back to pitch: the C1 recording is 25 cents flat, C7 is 24 sharp', () => {
    expect(mapped(multiSamples, 24).pitchShift).toBeCloseTo(0.25);
    expect(mapped(multiSamples, 25).pitchShift).toBeCloseTo(1.25);
    expect(mapped(multiSamples, 96).pitchShift).toBeCloseTo(-0.24);
  });

  it('is corrected in old projects too, which carry their own list of recordings', () => {
    expect(mapped([{ url: `${PIANO}/C1.mp3`, note: 'C1', midiNote: 24 }], 24).pitchShift).toBeCloseTo(0.25);
  });

  it('closes the step in loudness between A3 and C4', () => {
    expect(mapped(multiSamples, 58).gain).toBeGreaterThan(1.3);
    expect(mapped(multiSamples, 59).gain).toBeLessThan(0.8);
  });

  it('leaves other recordings as they are', () => {
    const other = mapped([{ url: '/mine.wav', note: 'C4', midiNote: 60 }], 62);
    expect([other.pitchShift, other.gain, other.startAt]).toEqual([2, 1, 0]);
  });
});

describe('a voice with a corrected recording', () => {
  it('plays it at its own level, past the silence before the hammer', () => {
    const [plain, corrected] = [play({}), play({ gain: 0.5, startAt: 0.02 })];
    expect(corrected.gainNode.gain.value).toBeCloseTo(plain.gainNode.gain.value / 2);
    expect(corrected.currentSource.started[1]).toBeCloseTo(0.02);
  });

  it('starts where the user set it when that is later', () => {
    expect(play({ startAt: 0.02 }, { sampleStart: 0.5 }).currentSource.started[1]).toBeCloseTo(2);
  });
});

describe('the plucked recordings', () => {
  const taken = (id, note, velocity) => {
    const { multiSamples } = MULTI_SAMPLER_PRESETS.acoustic.presets.find((p) => p.id === id);
    return recordingCorrection(multiSamples.find((s) => s.note === note && velocity >= s.velocityRange.min && velocity <= s.velocityRange.max).url);
  };

  it('start with the string, not with the finger on it', () => {
    expect(taken('spanish-guitar', 'G2', 100).startAt).toBeCloseTo(0.038);
    expect(taken('spanish-guitar', 'G2', 100)).toMatchObject({ pitch: 0, gain: 1 });
    expect(taken('spanish-guitar', 'E3', 100)).toBeUndefined();
  });

  it('are corrected under the addresses that exist', () => {
    const listed = new Set(['spanish-guitar', 'electric-guitar'].flatMap((id) => MULTI_SAMPLER_PRESETS.acoustic.presets.find((p) => p.id === id).multiSamples.map((s) => s.url)));
    expect([...listed].filter((url) => recordingCorrection(url))).toHaveLength(30);
  });
});
