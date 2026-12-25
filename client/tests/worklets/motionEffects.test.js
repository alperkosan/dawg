import { beforeAll, expect, it } from 'vitest';

const tidal = 'tidal-filter', chorus = 'stardust-chorus', phaser = 'vortex-phaser';
const pan = 'orbit-panner', crusher = 'arcade-crusher';
const effects = [tidal, chorus, phaser, pan, crusher];
const rates = [44100, 48000, 96000];
const tau = 2 * Math.PI;
const processors = {};
const signal = (n, f) => Float32Array.from({ length: Math.ceil(n / 128) * 128 }, (_, i) => f(i));
const tone = (sr, hz, seconds = 1) => signal(seconds * sr, i => 10 ** (-12 / 20) * Math.sin(tau * hz * i / sr));

beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = {}; } };
  globalThis.registerProcessor = (name, cls) => { processors[name.replace('-processor', '')] = cls; };
  for (const name of effects) await import(`../../public/worklets/effects/${name}-processor.js`);
});

function run(name, settings, x, sr, change, sync) {
  globalThis.sampleRate = sr;
  const Effect = processors[name];
  const node = new Effect({ processorOptions: { settings, sync } });
  const params = Object.fromEntries(Effect.parameterDescriptors.map(d => [d.name, [Math.fround(settings[d.name] ?? d.defaultValue)]]));
  const left = new Float32Array(x.length), right = new Float32Array(x.length);
  const messages = [];
  node.port.postMessage = m => messages.push(m);
  for (let i = 0; i < x.length; i += 128) {
    globalThis.currentTime = i / sr;
    change?.(i, params, node);
    const block = x.subarray(i, i + 128);
    node.process([[block, block]], [[left.subarray(i, i + 128), right.subarray(i, i + 128)]], params);
  }
  return { left, right, messages };
}

it.each(rates)('tracks offset starts, seeks, loops and a tempo change at %i Hz', sr => {
  const x = tone(sr, 3000, 0.3);
  const sync = { beats: 3.5, time: 0.027 };
  for (const name of [tidal, pan]) {
    const settings = {
      bpm: 60, tempoSync: 1, noteDivision: 9, lfoEnabled: 1, lfoTempoSync: 1, lfoNoteDivision: 9, lfoDepth: 1
    };
    let beats = sync.beats - sync.time;
    const check = (i, p, node) => {
      if (i) expect(node.phase).toBeCloseTo(beats * 1.5 - Math.floor(beats * 1.5), 8);
      if (i === 1024 || i === 6144) {
        p.bpm[0] = 174;
        node.port.onmessage({ data: { type: 'sync', beats: 5.37, time: i / sr - 0.019 } });
        beats = 5.37 + 0.019 * 174 / 60;
      }
      if (i === 3072) p.bpm[0] = 87.5;
      beats += 128 * p.bpm[0] / (60 * sr);
    };
    run(name, settings, x, sr, check, sync);
    const free = run(name, {}, x, sr);
    expect(run(name, {}, x, sr, null, sync).left.every((v, i) => v === free.left[i])).toBe(true);
  }
});

it.each(effects)('%s treats nonfinite samples exactly like zero before any state update', name => {
  const clean = tone(48000, 350, 0.15);
  clean.fill(0, 521, 533);
  const bad = clean.slice();
  for (let i = 521; i < 533; i++) bad[i] = [NaN, Infinity, -Infinity][i % 3];
  const settings = { drive: 3, lowCut: 200, feedback: 0.8, wet: 0.6 };
  const a = run(name, settings, clean, 48000);
  const b = run(name, settings, bad, 48000);
  for (const side of ['left', 'right']) expect(b[side].every((v, i) => v === a[side][i])).toBe(true);
});

it('sweeps three octaves either way and retains the old Hz range', () => {
  for (const sweep of [0, 1]) {
    // Align both extrema with the 512-frame cutoff reports.
    const settings = { sweep, lfoEnabled: 1, lfoDepth: 1, lfoRate: 48000 / 32768 };
    const { messages } = run(tidal, settings, tone(48000, 200), 48000);
    const hz = messages.map(m => m.cutoff);
    expect(Math.min(...hz)).toBeCloseTo(sweep ? 125 : 500, 5);
    expect(Math.max(...hz)).toBeCloseTo(sweep ? 8000 : 1500, 5);
  }
});

it.each(rates)('uses the whole 8-bit code range and keeps the hold clock at %i Hz', sr => {
  const x = signal(sr, i => 0.999 * Math.sin(tau * 997.3 * i / sr));
  const { left } = run(crusher, { sampleRateReduction: 1 }, x, sr);
  expect(new Set(left).size).toBe(256);
  const ramp = signal(sr, i => (i % 1024) / 1024);
  for (const level of [0, 1]) {
    const y = run(crusher, { level, crush: 0, bitDepth: 16, sampleRateReduction: 3 }, ramp, sr).left;
    let changes = 0;
    for (let i = 1; i < y.length; i++) if (y[i] !== y[i - 1]) changes++;
    expect(Math.abs(changes * sr / y.length - (level ? 16000 : sr / 3))).toBeLessThan(2);
  }
  for (const bitDepth of [1, 2]) for (const crush of [0, 0.5, 1]) {
    const y = run(crusher, { bitDepth, crush }, tone(sr, 200, 0.1), sr).left;
    expect(y.some(v => v > 0) && y.some(v => v < 0)).toBe(true);
  }
});

function power(x, start, length) {
  let sum = 0;
  for (let i = start; i < start + length; i++) sum += x[i] ** 2;
  return sum / length;
}

it('keeps bass through the full modulation cycle', () => {
  const sr = 48000;
  const x = tone(sr, 60, 2.2);
  for (const name of [chorus, pan, phaser]) {
    const { left, right } = run(name, { wet: 0.8, depth: name === chorus ? 0.4 : 1, rate: 0.5 }, x, sr);
    for (let i = 4800; i + 4800 < x.length; i += 2400) {
      const gain = y => 10 * Math.log10(power(y, i, 4800) / power(x, i, 4800));
      expect(Math.min(gain(left), gain(right))).toBeGreaterThan(-4);
      if (name === pan) expect(Math.abs(gain(left) - gain(right))).toBeLessThan(3);
    }
  }
});

it('deepens the phaser notch through the last quarter of Mix', () => {
  const sr = 48000;
  const x = signal(4096, i => i === 0 ? 0.5 : 0);
  for (const feedback of [0, 0.3, 0.7]) {
    let previous = 1;
    for (const wet of [0.25, 0.5, 0.75, 1]) {
      const { left } = run(phaser, { feedback, wet, rate: 0.01 }, x, sr);
      let minimum = Infinity;
      for (let hz = 1200; hz < 2400; hz += 10) {
        let re = 0, im = 0;
        for (let i = 0; i < left.length; i++) {
          re += left[i] * Math.cos(tau * i * hz / sr);
          im += left[i] * Math.sin(tau * i * hz / sr);
        }
        minimum = Math.min(minimum, Math.hypot(re, im));
      }
      expect(minimum).toBeLessThan(previous);
      previous = minimum;
    }
    expect(previous).toBeLessThan(0.05);
  }
});

function highPeak(x, sr) {
  const pole = Math.exp(-tau * 3000 / sr);
  const state = new Float64Array(4);
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    let sample = x[i];
    for (let j = 0; j < state.length; j++) {
      state[j] += (sample - state[j]) * (1 - pole);
      sample -= state[j];
    }
    if (i > sr * 0.08) peak = Math.max(peak, Math.abs(sample));
  }
  return peak;
}

it.each(rates)('keeps 15 ms host ramps below -60 dBFS above 3 kHz at %i Hz', sr => {
  const x = tone(sr, 200, 0.4);
  for (const [name, key, a, b] of [
    [tidal, 'filterModel', 0, 3], [tidal, 'filterType', 0, 1], [tidal, 'resonance', 0, 1],
    [chorus, 'voices', 1, 5], [chorus, 'wet', 0, 1], [chorus, 'delayTime', 1, 20],
    [phaser, 'stages', 2, 12], [phaser, 'feedback', 0, 0.95], [pan, 'tempoSync', 0, 1],
    [crusher, 'lowCut', 20, 2000], [crusher, 'highCut', 1000, 20000], [crusher, 'crush', 0, 1]
  ]) {
    const settings = { bitDepth: 16, sampleRateReduction: 1, crush: 0 };
    const { left, right } = run(name, settings, x, sr, (i, p) => {
      const t = Math.min(i / sr - 0.1, 0.315 - i / sr);
      p[key][0] = Math.fround(a + (b - a) * Math.min(1, Math.max(0, t / 0.015)));
    });
    expect(Math.max(highPeak(left, sr), highPeak(right, sr)), key).toBeLessThan(0.001);
  }
});

it('ignores fractional modes and integers in transit', () => {
  const x = tone(48000, 200, 0.05);
  for (const [name, key, start] of [[tidal, 'filterModel', 0], [chorus, 'voices', 1], [phaser, 'stages', 2]]) {
    const original = run(name, { [key]: start }, x, 48000).left;
    const changed = run(name, {}, x, 48000, (i, params) => {
      params[key][0] = start + ([0, 0.5, 1, 1.5, 2, 2.5][i / 128] ?? 3);
    }).left;
    expect(changed.subarray(0, 7 * 128).every((v, i) => v === original[i])).toBe(true);
    expect(changed.some((v, i) => v !== original[i])).toBe(true);
  }
});

it('keeps the gritty filter resonance independent of project rate', () => {
  const gains = rates.map(sr => {
    const x = tone(sr, 1000, 0.25);
    const { left } = run(tidal, { filterModel: 2, cutoff: 1000, resonance: 0.7 }, x, sr);
    return 10 * Math.log10(power(left, sr / 10, sr / 10));
  });
  expect(Math.max(...gains) - Math.min(...gains)).toBeLessThan(0.3);
});

it.each(rates)('reads a fractional chorus delay with four Hermite taps at %i Hz', sr => {
  const x = signal(1024, i => i === 0 ? 1 : 0);
  const settings = { voices: 1, wet: 1, depth: 0, delayTime: 200.5 * 1000 / sr, stereoWidth: 0 };
  const { left } = run(chorus, settings, x, sr);
  // Halfway between samples, a one-sample impulse has two symmetric outer lobes.
  [-1, 9, 9, -1].forEach((n, i) => expect(left[198 + i]).toBeCloseTo(n / 16, 4));
});
