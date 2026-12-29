import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ScratcherEffect } from '@/lib/audio/effects/scratcher/ScratcherEffect';

const rate = 16000;
let Deck;
beforeAll(async () => {
  vi.stubGlobal('sampleRate', rate);
  vi.stubGlobal('currentTime', 0);
  vi.stubGlobal('currentFrame', 0);
  vi.stubGlobal('AudioWorkletProcessor', class { port = { postMessage() {} }; });
  vi.stubGlobal('registerProcessor', (_, cls) => { Deck = cls; });
  await import('../../public/worklets/effects/scratcher-processor.js');
});
afterAll(() => vi.unstubAllGlobals());

const send = (deck, type, msg) => deck.port.onmessage({ data: { type, ...msg } });
const gesture = { pitch: 62, source: 'fresh', startMs: 100, speed: [[0, 0, 1], [0.5, 0, -1]], fader: [[0, 0, 1], [0.5, 0, 1]] };
const clock = { beats: 0, time: 0, bpm: 120, start: 0, end: null };
const notes = [{ beat: 0, index: 0, level: 0.5 }];
function create(list = [gesture], pcm = new Float32Array(rate).fill(1)) {
  globalThis.currentFrame = 0;
  const node = new Deck({ processorOptions: { settings: { gestures: list }, platters: { 1: pcm } } });
  send(node, 'clock', { clock });
  send(node, 'notes', { turns: notes });
  return node;
}
function play(node, frames, input = null, options = {}) {
  const params = Object.fromEntries(Deck.parameterDescriptors.map(p => [p.name, [options[p.name] ?? p.defaultValue]]));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    node.process([input ? [input.subarray(i, i + 128)] : []], [[out.subarray(i, i + 128)]], params);
    globalThis.currentFrame += Math.min(128, frames - i);
  }
  return out;
}

it('keeps the original manual and six routine PCM fingerprints', () => {
  // Original processor, 16 kHz, two cycles on the same fixture.
  const pcm = Float32Array.from({ length: rate }, (_, i) => ((i * 17 % 101) - 50) / 100);
  const sums = [0, 1, 2, 3, 4, 5, 6].map(mode => {
    const y = play(create([], pcm), 10240, null, { mode, position: 0.1, cycle: 0.5 });
    return new Uint32Array(y.buffer).reduce((sum, u) => Math.imul(sum ^ u, 16777619) >>> 0, 0);
  });
  expect(sums).toEqual([502783624, 1032268707, 272985331, 4034001881, 3509865426, 727472206, 1823806506]);
});

it('keeps Grain and Voice independent when loading recorded gestures', () => {
  const node = create([{ ...gesture, source: 'voice' }]);
  send(node, 'platters', { platters: { 4: new Float32Array(rate).fill(-1), 5: new Float32Array(rate).fill(0.75) } });
  expect(play(node, 1024)[900]).toBeCloseTo(0.375);
  send(node, 'gestures', { gestures: [{ ...gesture, source: 'grain' }] });
  expect(play(node, 256)[100]).toBeCloseTo(-0.5);
});

it('reads the requested instrument through a group and uses pitch and velocity, without audio', () => {
  const song = {
    tracks: [{ id: 'a', output: 'bus' }, { id: 'bus', type: 'bus' }],
    instruments: [{ id: 'dj', mixerTrackId: 'a' }, { id: 'other', mixerTrackId: 'a' }],
    clips: [{ patternId: 'p', duration: 8 }], patterns: { p: { length: 16, data: {
      dj: [{ time: 1, pitch: 62, velocity: 64 }, { time: 2, pitch: 60 }, { time: 3, pitch: 62, isMuted: true }],
      other: [{ time: 1, pitch: 62 }],
    } } },
  };
  const turns = ScratcherEffect.prototype.scoreFor.call({ at: ['bus'], choice: [{ ...gesture, instrumentId: 'dj' }] }, song);
  expect(turns).toEqual([0.25, 4.25].map(beat => ({ beat, level: 64 / 127, index: 0 })));
  const y = play(create(), 4200);
  expect([y[1000], y[2000], y[3000], y[4100]]).toEqual([0.5, 0, 0.5, 0]);
});

it('places ms after mapped beats, repeats on loop and seeks to the same groove', () => {
  const pcm = Float32Array.from({ length: rate }, (_, i) => i / rate);
  const make = (beats, end) => {
    const node = create([{ ...gesture, speed: [[0, 0, 1], [0.5, 10, 1]] }], pcm);
    send(node, 'clock', { clock: { ...clock, beats, end }, tempo: { base: 120, beats: [0.25], seconds: [0.125], tempos: [60] } });
    return node;
  };
  const full = play(make(0, null), 8000);
  expect(full[6100]).toBeGreaterThan(0);
  expect(full[6170]).toBe(0);
  expect(play(make(0.25, null), 4000)).toEqual(full.slice(2000, 6000));
  const loop = play(make(0, 0.625), 16000);
  expect(loop.slice(8000)).toEqual(full);
});

it('gates live input on the note, resumes dry, stops and flushes the ring', () => {
  const node = create([{ ...gesture, source: 'live', startMs: 0, speed: [[0, 0, 1]], fader: [[0, 0, 0], [0.5, 0, 0]] }]);
  const input = new Float32Array(4500).fill(0.25);
  const y = play(node, input.length, input);
  expect([y[0], y[200], y[4000], y[4050]]).toEqual([0.25, 0, 0.25, 0.25]);
  const record = create();
  play(record, 600);
  send(record, 'clock', { clock: null });
  const stopped = play(record, 256);
  expect(stopped[0]).toBeCloseTo(0.5);
  expect(stopped.slice(128).every(v => v === 0)).toBe(true);
  send(node, 'flush');
  expect(node.liveL.every(v => v === 0)).toBe(true);
});

it('renders the same motion from the live and offline message order, even with no input', () => {
  const pcm = Float32Array.from({ length: rate }, (_, i) => Math.sin(i / 15));
  const offline = create([gesture], pcm);
  const expected = play(offline, 5000);
  const live = create([], pcm);
  send(live, 'clock', { clock: null });
  send(live, 'gestures', { gestures: [gesture] });
  send(live, 'notes', { turns: notes });
  send(live, 'clock', { clock });
  expect(play(live, 5000)).toEqual(expected);
});

it('slows the channel itself then rejoins its dry timeline without swapping sides', () => {
  const live = create([{ ...gesture, source: 'live', startMs: 0, speed: [[0, 0, 0.5]] }]);
  send(live, 'notes', { turns: [{ ...notes[0], level: 1 }] });
  const left = Float32Array.from({ length: 4500 }, (_, i) => i / 5000);
  const right = left.map(x => -x);
  const out = [new Float32Array(4500), new Float32Array(4500)];
  const params = Object.fromEntries(Deck.parameterDescriptors.map(p => [p.name, [p.defaultValue]]));
  live.process([[left, right]], [out], params);
  expect(out[0][2000]).toBe(left[1000]);
  expect(out[1][2000]).toBe(right[1000]);
  expect(out[0][4200]).toBe(left[4200]);
});
