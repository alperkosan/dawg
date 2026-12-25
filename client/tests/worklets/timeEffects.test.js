import { beforeAll, expect, it } from 'vitest';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { mixerTiming, renderOffsets } from '@/lib/audio/mixerRoutes';
import { followTransport, setLiveTiming, setRenderPosition, songTiming } from '@/lib/audio/effects/songTempo';

const pitch = 'pitch-shifter', half = 'halftime', rhythm = 'rhythm-fx';
const rates = [44100, 48000, 96000];
const processors = {};
const signal = (n, fn = () => 0) => Float32Array.from({ length: Math.ceil(n / 128) * 128 }, (_, i) => fn(i));
const peak = x => x.reduce((m, y) => Math.max(m, Math.abs(y)), 0);

beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { port = { postMessage() {} }; };
  globalThis.registerProcessor = (name, cls) => { processors[name.replace('-processor', '')] = cls; };
  for (const name of [pitch, half, rhythm]) await import(`../../public/worklets/effects/${name}-processor.js`);
});

function render(name, settings, x, sr = 48000, sync = { time: 0, beats: 0 }, automate) {
  globalThis.sampleRate = sr;
  const Effect = processors[name];
  const node = new Effect({ processorOptions: { settings, sync } });
  const values = { bpm: 120, tempoSync: 1, ...settings };
  const params = Object.fromEntries(Effect.parameterDescriptors.map(d => [d.name, [Math.fround(values[d.name] ?? d.defaultValue)]]));
  const result = new Float32Array(x.length);
  const right = new Float32Array(128);
  for (let i = 0; i < x.length; i += 128) {
    globalThis.currentTime = i / sr;
    automate?.(i, params, node);
    const block = x.subarray(i, i + 128);
    node.process([[block, block]], [[result.subarray(i, i + 128), right]], params);
  }
  return result;
}

it.each([...rates, 192000])('reports exactly the dry and unison delay at %i Hz', sr => {
  const x = signal(20000, i => Math.sin(i * 2.5));
  const scale = sr / 48000 >= 2 ? sr / 48000 : 1;
  for (const [pitchAlgorithm, frames] of [Math.round(0.021 * sr), 4096 * scale, 2048 * scale].entries()) {
    for (const timing of [0, 1]) {
      const settings = { pitchAlgorithm, timing };
      const lag = EffectFactory.getLatencySamples('PitchShifter', settings, sr);
      expect(lag).toBe(timing * frames);
      const y = render(pitch, settings, x, sr);
      expect(y.every((v, i) => v === (x[i - lag] ?? 0))).toBe(true);
      const dry = render(pitch, { ...settings, pitch: 5, wet: 0 }, x, sr);
      expect(dry.every((v, i) => v === y[i])).toBe(true);
    }
  }
});

it.each([1, 2])('retains the periodicity of a shifted 55 Hz saw in method %i', pitchAlgorithm => {
  const sr = 44100;
  const x = signal(sr, i => {
    let v = 0;
    for (let n = 1; n <= 18; n++) v += Math.sin(2 * Math.PI * 55 * n * i / sr + n * n) / n;
    return 0.1 * v;
  });
  const y = render(pitch, { pitchAlgorithm, pitch: 12 }, x, sr);
  // Eleven periods at 110 Hz occupy exactly 4410 samples.
  let error = 0, energy = 0;
  for (let i = 22050; i < y.length; i++) {
    error += (y[i] - y[i - 4410]) ** 2;
    energy += y[i] ** 2;
  }
  expect(energy).toBeGreaterThan(50);
  expect(10 * Math.log10(error / energy)).toBeLessThan(-45);
});

it('keeps isolated hits together across the mix and suppresses pre-echo', () => {
  const x = signal(24000, i => i >= 12000 && i < 12130 ? Math.sin(i * i) * 0.5 : 0);
  for (const pitchAlgorithm of [0, 1, 2]) {
    const settings = { pitchAlgorithm, pitch: 7, wet: 0.5 };
    const at = 12000 + EffectFactory.getLatencySamples(pitch, settings, 48000);
    const y = render(pitch, settings, x);
    expect(peak(y.subarray(0, at - 192))).toBeLessThan(0.002);
    expect(peak(y.subarray(at, at + 160))).toBeGreaterThan(0.12);
    expect(peak(y.subarray(at + 600))).toBeLessThan(0.05);
  }
});

it('uses the real insert timestamp on both sides of a 93 ms route', () => {
  const sr = 44100;
  const delayed = { id: 'p', type: 'PitchShifter', settings: { pitch: 0 } };
  const node = {};
  const fx = { id: 'beat', type: 'HalfTime', node };
  for (const chain of [[fx], [fx, delayed], [delayed, fx]]) {
    const tracks = { long: { insertEffects: [delayed] }, drums: { insertEffects: chain } };
    const { routes, inserts } = mixerTiming(tracks, sr);
    const trim = routes.get('long');
    expect(trim).toBe(4096);
    const at = chain[1] === delayed ? 0 : trim;
    const context = {};
    setRenderPosition(context, 120, 0, renderOffsets(tracks, sr, trim));
    setLiveTiming(inserts);
    followTransport({ bpm: 120, isPlaying: true, ppq: 96, _playbackStartTime: trim / sr, _playbackStartTick: 0, on() {} });
    for (const { sync } of [songTiming(context, ['drums', 'beat']), songTiming({}, node)]) {
      const hit = at + sr / 2;
      const x = signal(hit + 2000, i => i === hit ? 1 : 0);
      const slow = render(half, { cycle: 1 }, x, sr, sync);
      expect(slow.findIndex(v => v > 0.01)).toBeGreaterThanOrEqual(hit);
      expect(slow.findIndex(v => v > 0.01) - hit).toBeLessThan(sr / 1000);
      const gate = render(rhythm, { pattern: [1, 0, 0, 0], fadeTime: 1 }, x.fill(1), sr, sync);
      expect(gate[hit]).toBe(1);
      expect(gate[hit - 46]).toBe(0);
    }
  }
});

it('starts from the locator and never fades in the unused beat', () => {
  const x = signal(32000, i => i === 12000 ? 1 : 0);
  for (const settings of [{}, { mode: 1 }, { pitchLock: 1, pitchShift: 0 }]) {
    const y = render(half, { ...settings, cycle: 1 }, x);
    expect(peak(y.subarray(23900))).toBe(0);
  }
  expect(peak(render(half, { cycle: 1, timing: 0 }, x).subarray(23900))).toBeGreaterThan(0.1);
  const mid = { beats: 2, time: 0 };
  expect(render(half, {}, x.fill(0.25), 48000, mid)[1200]).toBe(0.25);
  expect(render(half, { timing: 0 }, x, 48000, mid)[1200]).toBe(0);
});

it.each(rates)('repeats the step attack and ends the gate fade on swung triplets at %i Hz', sr => {
  for (const bpm of [60, 174]) {
    const step = sr * 60 / bpm / 3;
    const at = Math.round(step * 2 * 0.66);
    const settings = { bpm, pattern: [0, 1], swing: 66, noteDivision: 1 / 3, sliceBeats: 1 / 12 };
    const x = signal(2 * step, i => i === at ? 1 : 0);
    for (const mode of [1, 2]) {
      const y = render(rhythm, { ...settings, mode }, x, sr);
      expect(y[at]).toBeCloseTo(1, 3);
      expect(y[at + Math.round(step / 4)]).toBeCloseTo(1, 3);
    }
    expect(render(rhythm, settings, x, sr)[at]).toBeCloseTo(1, 3);
    expect(render(rhythm, { ...settings, timing: 0 }, x, sr)[at]).toBeLessThan(0.01);
  }
});

it('resolves a small tempo correction inside the old four millisecond tolerance', () => {
  const time = 16384 / 48000;
  const change = (i, p, node) => {
    if (i >= 16384) p.bpm[0] = 121;
    if (i === 16384 || i === 19200) node.port.onmessage({ data: { type: 'sync', time, beats: time * 2 + 0.004 } });
  };
  const at = Math.round(48000 * (time + (2 - time * 2 - 0.004) * 60 / 121));
  const x = signal(at + 500, i => i === at ? 1 : 0);
  const y = render(half, { cycle: 1 }, x, 48000, undefined, change);
  expect(peak(y.subarray(at, at + 48))).toBeGreaterThan(0.01);
  const gate = render(rhythm, { pattern: [1, 0], fadeTime: 1 }, x.fill(1), 48000, undefined, change);
  expect(gate[at]).toBeGreaterThan(0.98);
  expect(gate[at - 50]).toBe(0);
});

it('reproduces random decisions after an arbitrary start once the audio history is available', () => {
  const x = signal(96000, i => 0.2 * Math.sin(i * i));
  const skip = 14848;
  for (const [name, settings] of [[half, { mode: 2, cycle: 1 }], [half, { mode: 5, cycle: 1 }],
    [rhythm, { mode: 4, bufferSize: 100 }], [rhythm, { chance: 50 }]]) {
    const whole = render(name, settings, x);
    const part = render(name, settings, x.subarray(skip), 48000, { time: 0, beats: skip / 24000 });
    expect(peak(part.subarray(32000))).toBeGreaterThan(0.05);
    expect(part.every((v, i) => i < 32000 || Math.abs(v - whole[skip + i]) < 1e-6)).toBe(true);
  }
});

it('replaces nonfinite inputs before recording either generation of effects', () => {
  const x = signal(16000, i => Math.sin(i) * 0.1);
  x.fill(0, 330, 333);
  const bad = x.slice();
  bad.set([Infinity, NaN, -Infinity], 330);
  for (const name of [pitch, half, rhythm]) for (const timing of [0, 1]) {
    const settings = { timing, pitch: 4, mode: name === half ? 4 : 2, bufferSize: 50 };
    const clean = render(name, settings, x);
    expect(render(name, settings, bad).every((v, i) => v === clean[i])).toBe(true);
  }
});

it('ends a brake across a run and keeps a stopped head silent', () => {
  const x = signal(24576, i => 0.25 * Math.cos(i * 0.1));
  for (const timing of [0, 1]) {
    const y = render(rhythm, { timing, mode: 5, pattern: [1, 1, 1, 1, 0], tapeSpeed: 0, gateLength: 75 }, x);
    expect(peak(y.subarray(19000, 23000))).toBe(0);
    expect(peak(y.subarray(10800, 11500))).toBeGreaterThan(0.2);
  }
});

it('keeps the old pre-step slice on saved inserts', () => {
  const x = signal(12000, i => i === 4800 ? 1 : 0);
  const settings = { pattern: [0, 1], mode: 1, bufferSize: 50 };
  expect(render(rhythm, { ...settings, timing: 0 }, x)[7199]).toBe(1);
  expect(render(rhythm, settings, x)[7199]).toBe(0);
});

it.each(rates)('keeps moves below -55 dBFS above 3 kHz at %i Hz', sr => {
  const x = signal(0.45 * sr, i => 10 ** (-12 / 20) * Math.sin(2 * Math.PI * 200 * i / sr));
  for (const [name, settings, param, value] of [
    [pitch, { pitch: 0 }, 'pitch', 3], [pitch, { pitch: 5, pitchAlgorithm: 2 }, 'pitchAlgorithm', 0],
    [half, { mode: 4 }, 'mode', 0], [half, { mix: 100 }, 'mix', 0],
    [rhythm, { mode: 2, bufferSize: 137 }, 'mode', 0], [rhythm, { mode: 0 }, 'mode', 5],
    [rhythm, { mode: 5, pattern: [1, 1, 1, 1], tapeSpeed: 0, gateLength: 30 }, 'tapeSpeed', 100],
    [rhythm, { mode: 5, pattern: [1, 1, 1, 1], tapeSpeed: 0, gateLength: 30 }, 'gateLength', 100]
  ]) {
    const y = render(name, settings, x, sr, undefined, (i, params) => {
      const t = Math.min(1, Math.max(0, (i / sr - 0.23) / 0.015));
      params[param][0] = Math.fround(settings[param] * (1 - t) + value * t);
    });
    const pole = 1 - Math.exp(-2 * Math.PI * 3000 / sr);
    const state = new Float64Array(4);
    let max = 0;
    for (let i = 0; i < y.length; i++) {
      let v = y[i];
      for (let j = 0; j < state.length; j++) {
        state[j] += pole * (v - state[j]);
        v -= state[j];
      }
      if (i > sr * 0.21) max = Math.max(max, Math.abs(v));
    }
    expect(20 * Math.log10(max), name + ' ' + param).toBeLessThan(-55);
  }
});
