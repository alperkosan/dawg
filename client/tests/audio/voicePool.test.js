import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoicePool } from '@/lib/audio/instruments/base/VoicePool';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';

let timers;
const context = () => ({ currentTime: 0, createConstantSource: () => { const t = { start() {}, stop() {} }; timers.push(t); return t; } });
class Voice {
  initialize() { this.output = { connect() {} }; }
  reset() { this.note = null; }
  release() { return 0.5; }
  getAmplitude() { return this.level ?? 0; }
  updatePriority() { return this.level ?? 0; }
  dispose() { this.gone = true; }
}
const play = (pool, note) => { const voice = pool.allocate(note); voice.note = note; return voice; };

beforeEach(() => { timers = []; vi.useFakeTimers(); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); });

describe('the voices of an instrument', () => {
  it('does not hand out a stolen voice again when its old release ends', () => {
    const pool = new VoicePool(context(), Voice, 2);
    play(pool, 60); play(pool, 62);
    pool.release(60, 0); // fading out, so it is the one to take
    const third = play(pool, 64);
    expect(third.note).toBe(64);
    timers[0].onended();
    vi.runAllTimers();
    expect(pool.freeVoices).toHaveLength(0);
    play(pool, 65);
    expect([...pool.activeVoices.values()].reduce((n, set) => n + set.size, 0)).toBe(2);
  });

  it('takes a released voice back once, and all of them after a stop', () => {
    const pool = new VoicePool(context(), Voice, 2);
    play(pool, 60); play(pool, 62);
    pool.release(60, 0);
    timers[0].onended();
    vi.runAllTimers();
    expect(pool.freeVoices).toHaveLength(1);
    pool.release(62, 0);
    pool.stopAll();
    timers[1].onended();
    vi.runAllTimers();
    expect(new Set(pool.freeVoices).size).toBe(2);
    expect(pool.freeVoices).toHaveLength(2);
  });

  it('grows up to the limit before it takes a sounding one, and gives spare ones back', () => {
    const pool = new VoicePool(context(), Voice, 2);
    const made = [];
    pool.onVoiceCreated = (voice) => made.push(voice);
    pool.setMaxVoices(4);
    const voices = [60, 61, 62, 63].map((note) => play(pool, note));
    expect(new Set(voices).size).toBe(4);
    expect(made).toHaveLength(2); // each is connected by the instrument
    voices.forEach((voice, i) => { voice.level = i; });
    expect(play(pool, 64)).toBe(voices[0]);
    pool.stopAll();
    pool.setMaxVoices(2);
    expect(pool.voices).toHaveLength(2);
    expect(voices.filter((voice) => voice.gone)).toHaveLength(2);
  });
});

it('gives a sampled instrument as many voices as the studio allows, never fewer than its own', async () => {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(), connect() {}, disconnect() {}, start() {}, stop() {} });
  const audio = { currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node, createConstantSource: node, createBufferSource: node };
  const piano = new MultiSampleInstrument({ name: 'Piano', multiSamples: [{ url: 'c', midiNote: 60 }] }, audio, new Map([['c', { duration: 2, sampleRate: 48000, numberOfChannels: 1 }]]));
  await piano.initialize();
  piano.setMaxPolyphony(24);
  for (let note = 40; note < 64; note++) piano.noteOn(note, 100, 0);
  expect(piano.voicePool.activeVoices.size).toBe(24);
  piano.setMaxPolyphony(8);
  expect(piano.maxPolyphony).toBe(16);
});

describe('a render lets go of what has faded out', () => {
  afterEach(() => vi.unstubAllGlobals());
  const offline = () => {
    class Offline { currentTime = 0; }
    vi.stubGlobal('OfflineAudioContext', Offline);
    return new VoicePool(new Offline(), Voice, 1);
  };

  it('takes out finished voices only, and hands each back once', () => {
    const pool = offline(), gone = [];
    const first = play(pool, 60), held = play(pool, 62), rings = play(pool, 64);
    rings.dynamicFilterNode = {}; // it rings on behind the envelope
    pool.release(60, 1); // silent at 1.5
    pool.release(64, 1);
    pool.disposeFinished(1.5, (voice) => gone.push(voice));
    expect(gone).toEqual([]);
    pool.disposeFinished(2, (voice) => gone.push(voice));
    expect(gone).toEqual([first]);
    expect(first.gone).toBe(true);
    pool.disposeFinished(100, (voice) => gone.push(voice));
    expect(gone).toEqual([first, rings]);
    expect(pool.voices).toEqual([held]);
    expect(pool.releaseQueue).toEqual([]);
  });

  it('holds as many voices for a long song as for a short one', () => {
    const pool = offline();
    let most = 0;
    for (let bar = 0; bar < 200; bar++) {
      for (let i = 0; i < 4; i++) { play(pool, 60); pool.release(60, bar + i / 4); }
      most = Math.max(most, pool.voices.length);
      pool.disposeFinished(bar + 1);
    }
    expect(most).toBeLessThan(10);
  });

  it('leaves the voices of live playback in the pool', () => {
    const pool = new VoicePool(context(), Voice, 1);
    play(pool, 60);
    pool.release(60, 0);
    pool.disposeFinished(100);
    expect(pool.voices).toHaveLength(1);
  });
});
