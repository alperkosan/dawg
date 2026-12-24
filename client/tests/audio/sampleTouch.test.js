import { describe, expect, it } from 'vitest';
import { SampleVoice, touchBrightness } from '../../src/lib/audio/instruments/sample/SampleVoice';

const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
const node = (kind) => ({
  kind, out: new Set(), gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(),
  connect(to) { this.out.add(to); return to; }, disconnect() { this.out.clear(); }, start() {}, stop() {},
});
const context = { currentTime: 0, sampleRate: 48000, createGain: () => node('gain'), createBiquadFilter: () => node('filter'), createStereoPanner: () => node('pan'), createBufferSource: () => node('source') };
const buffer = { duration: 1, sampleRate: 48000, numberOfChannels: 1 };
const play = (voice, velocity, params = null, sample = {}) => { voice.trigger(60, velocity, 261.6, 0, { buffer, pitchShift: 0, ...sample }, {}, params); return voice; };
const fresh = () => { const voice = new SampleVoice(context); voice.initialize(); return voice; };

describe('the touch of a sampled instrument', () => {
  it('leaves drawn notes as recorded, darkens soft ones and brightens hard ones', () => {
    expect(touchBrightness(100)).toBe(0);
    expect(play(fresh(), 40).touchFilter.gain.value).toBeCloseTo(-12);
    expect(play(fresh(), 127).touchFilter.gain.value).toBeCloseTo(4.05);
  });

  it('keeps away from recordings made at several strengths', () => {
    const voice = play(fresh(), 40, null, { velocityRange: { min: 0, max: 59 } });
    expect([...voice.currentSource.out]).toEqual([voice.envelopeGain]);
  });

  it('gives a panned note one way out, also after a plain one', () => {
    const voice = play(fresh(), 100);
    play(voice, 100, { pan: -1 });
    expect([...voice.envelopeGain.out].map((n) => n.kind)).toEqual(['pan']);
    play(voice, 100);
    expect([...voice.envelopeGain.out]).toEqual([voice.gainNode]);
  });
});
