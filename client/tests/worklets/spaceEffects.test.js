import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { delayPresets } from '@/config/presets/delayPresets';
import { imagerPresets } from '@/config/presets/imagerPresets';

const processors = {};
const rates = [44100, 48000, 96000];
const delay = 'modern-delay', reverb = 'modern-reverb', image = 'imager';
const tau = 2 * Math.PI;
const echo = { wet: 1, timeLeft: 0.25, timeRight: 0.25, feedbackLeft: 0.5, feedbackRight: 0.5, filterFreq: 20000 };
const signal = (frames, f) => Float32Array.from({ length: Math.ceil(frames / 128) * 128 }, (_, i) => f(i));
const db = x => 20 * Math.log10(x + 1e-15);
function power(x, start = 0, end = x.length) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += x[i] * x[i];
  return sum / (end - start);
}

beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { processors[name.replace('-processor', '')] = cls; };
  await import('../../public/worklets/effects/modern-delay-processor');
  await import('../../public/worklets/effects/modern-reverb-processor');
  await import('../../public/worklets/effects/imager-processor');
});

function run(name, settings, x, sr, right = x, change) {
  globalThis.sampleRate = sr;
  const Class = processors[name];
  const node = new Class();
  const p = Object.fromEntries(Class.parameterDescriptors.map(d => [d.name, [Math.fround(settings[d.name] ?? d.defaultValue)]]));
  const l = new Float32Array(x.length), r = new Float32Array(x.length);
  let corr;
  node.port.postMessage = m => { if (m.type === 'corr') corr = m.value; };
  for (let i = 0; i < x.length; i += 128) {
    change?.(p, i, node);
    const block = a => a.subarray(i, i + 128);
    node.process([[block(x), block(right)]], [[block(l), block(r)]], p);
  }
  return { l, r, corr };
}

it('keeps all factory settings in range and selects the new modes', () => {
  for (const [name, presets, key] of [[image, imagerPresets, 'split'], [delay, delayPresets, 'timing']]) {
    for (const { settings } of presets) {
      expect(settings[key]).toBe(1);
      for (const [key, value] of Object.entries(settings)) {
        const d = processors[name].parameterDescriptors.find(p => p.name === key);
        expect(value).toBeGreaterThanOrEqual(d.minValue);
        expect(value).toBeLessThanOrEqual(d.maxValue);
      }
    }
  }
});

it.each(rates)('centres the first four diffused repeats on the beat at %i Hz', sr => {
  const click = signal(sr * 1.125, i => i ? 0 : 0.25);
  for (const diffusion of [0, 0.15, 0.7, 1]) for (const pingPong of [0, 1]) {
    const { l, r } = run(delay, { ...echo, diffusion, pingPong }, click, sr);
    for (let n = 1; n <= 4; n++) {
      const x = pingPong && n % 2 === 0 ? r : l;
      let e = 0, moment = 0;
      const centre = n * sr / 4;
      for (let i = Math.floor(centre - sr / 8); i < centre + sr / 8; i++) {
        e += x[i] ** 2;
        moment += x[i] ** 2 * (i - centre);
      }
      expect(Math.abs(moment / e)).toBeLessThan(sr / 1000);
    }
  }
});

it('holds a whole bar at 40 BPM across silent blocks', () => {
  const sr = 44100;
  const x = signal(6.1 * sr, i => i ? 0 : 0.5);
  expect(run(delay, { ...echo, tempoSync: 1, noteDivision: 5, bpm: 40 }, x, sr).l[6 * sr]).toBeGreaterThan(0.4);
});

it('keeps diffusion lossless on a noise burst and decays in both timing modes', () => {
  const sr = 44100;
  let seed = 17;
  const x = signal(sr * 10, i => i < 3000 ? 0.08 * ((seed = seed * 16807 % 2147483647) / 1073741824 - 1) : 0);
  const first = y => power(y, 10000, 21000);
  const reference = first(run(delay, echo, x, sr).l);
  for (const timing of [0, 1]) for (const diffusion of [0.25, 0.7, 1]) {
    const y = run(delay, { ...echo, timing, diffusion }, x, sr).l;
    const g = 0.3 + 0.3 * diffusion;
    const expected = timing ? 1 : g * g + 1 / (1 - g * g);
    expect(Math.abs(db(Math.sqrt(first(y) / reference) / expected))).toBeLessThan(0.5);
    expect(power(y, 9 * sr)).toBeLessThan(1e-12);
  }
});

it.each(rates)('removes side bass with LR4, leaves the mid level intact and meters unilateral input at %i', sr => {
  for (const [hz, limit] of [[60, -30], [100, -15], [1000, 0.1]]) {
    const x = signal(sr, i => 0.1 * Math.sin(tau * hz * i / sr));
    const { l } = run(image, { lowMono: 1 }, x, sr, x.map(v => -v));
    const gain = db(Math.sqrt(power(l, sr / 2) / power(x, sr / 2)));
    expect(gain).toBeLessThan(limit);
    if (hz === 1000) expect(gain).toBeGreaterThan(-0.1);
  }
  const chord = signal(sr, i => [131, 165, 196].reduce((sum, hz) => sum + 0.1 * Math.sin(tau * hz * i / sr), 0));
  const silent = new Float32Array(chord.length);
  const neutral = run(image, {}, chord, sr, silent);
  expect(neutral.l.every((v, i) => v === chord[i])).toBe(true);
  expect(neutral.corr).toBe(0);
  for (const split of [0, 1]) {
    const { l, r } = run(image, { split, globalWidth: 2 }, chord, sr, silent);
    expect(l.every((v, i) => Math.abs(v + r[i] - (split ? 1 : 0.7) * chord[i]) < 1e-6)).toBe(true);
  }
});

it('stereoizes a chord without changing its mono sum or cutting deep notches', () => {
  const sr = 48000;
  const x = signal(sr, i => [440, 659, 880].reduce((sum, hz) => sum + 0.1 * Math.sin(tau * hz * i / sr), 0));
  const { l, r } = run(image, { stereoize: 100 }, x, sr);
  expect(l.every((v, i) => Math.abs((v + r[i]) / 2 - x[i]) < 1e-7)).toBe(true);
  expect(power(l.map((v, i) => v - r[i]))).toBeGreaterThan(0.001);
  const impulse = signal(4096, i => i === 0 ? 1 : 0);
  const y = run(image, { stereoize: 100 }, impulse, sr);
  for (let hz = 60; hz <= 9000; hz *= 1.07) for (const channel of [y.l, y.r]) {
    let real = 0, imag = 0;
    for (let i = 0; i < channel.length; i++) {
      real += channel[i] * Math.cos(tau * hz * i / sr);
      imag += channel[i] * Math.sin(tau * hz * i / sr);
    }
    const level = db(Math.hypot(real, imag));
    expect(level).toBeGreaterThan(-8);
    expect(level).toBeLessThan(4);
    if (hz < 100) expect(Math.abs(level)).toBeLessThan(0.3);
  }
});

// Local stereo PCM fixtures, resampled to the test clock.
function drum(name) {
  const file = readFileSync('public/audio/samples/drums/' + name + '.wav');
  const fmt = file.indexOf('fmt '), start = file.indexOf('data') + 8;
  const rate = file.readUInt32LE(fmt + 12), stride = file.readUInt16LE(fmt + 20);
  const bytes = stride / file.readUInt16LE(fmt + 10);
  return signal(48000, i => {
    const pos = start + Math.floor(i * rate / 48000) * stride;
    return pos + bytes <= file.length ? file.readIntLE(pos, bytes) / 2 ** (8 * bytes - 1) : 0;
  });
}

it('preserves the dry snare and renders a modulated 808 loop identically twice', () => {
  const bass = drum('808'), snare = drum('snare');
  const loop = signal(96000, i => 0.5 * bass[i % 48000] + 0.4 * (snare[i % 48000 - 24000] || 0));
  for (const timing of [0, 1]) {
    const y = run(delay, { ...echo, wet: 0.5, timing }, snare, 48000).l;
    expect(power(y, 0, 11000) / power(snare, 0, 11000)).toBeCloseTo(timing ? 1 : 0.5, 5);
    const play = () => run(delay, { ...echo, timing, delayModel: 3, flutter: 0.3 }, loop, 48000).l;
    const a = play(), b = play();
    expect(a.every((v, i) => v === b[i])).toBe(true);
  }
});

it('treats nonfinite input as zero and clears the entire tail on reset and flush', () => {
  const x = signal(96000, i => i < 24000 ? 0.2 * Math.sin(i * 0.06) : 0);
  const bad = x.slice();
  bad.set([Infinity, NaN, -Infinity], 1700);
  x.fill(0, 1700, 1703);
  for (const [name, settings] of [[delay, { ...echo, diffusion: 0.7, saturation: 0.4 }], [image, { stereoize: 80, lowMono: 1 }], [reverb, { wet: 1 }]]) {
    const reference = run(name, settings, x, 48000).l;
    for (const type of ['reset', 'flush']) {
      const y = run(name, settings, bad, 48000, bad, (_, at, node) => {
        if (at === 49152) node.port.onmessage({ data: { type } });
      }).l;
      expect(y.subarray(0, 49152).every((v, i) => v === reference[i])).toBe(true);
      expect(power(y, 50500)).toBe(0);
    }
  }
});

// Four high-pass sections reject the 200 Hz carrier during a control ramp.
function transient(x, sr, start) {
  const pole = Math.exp(-tau * 3000 / sr);
  const state = [0, 0, 0, 0];
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    let v = x[i];
    for (let j = 0; j < state.length; j++) {
      state[j] += (v - state[j]) * (1 - pole);
      v -= state[j];
    }
    if (i > start) peak = Math.max(peak, Math.abs(v));
  }
  return db(peak);
}

it('keeps 15 ms ramps and Stop quiet and retains the room across type changes', () => {
  const sr = 44100;
  const x = signal(sr * 1.5, i => Math.min(1, i / (0.02 * sr)) * 10 ** (-12 / 20) * Math.sin(tau * 200 * i / sr));
  const half = x.map(v => v * 0.5);
  for (const [name, settings, key, a, b, limit = -75] of [
    [delay, echo, 'timeLeft', 0.25, 0.43],
    [delay, { ...echo, delayModel: 1 }, 'timeLeft', 0.25, 0.43],
    [delay, { ...echo, tempoSync: 1 }, 'bpm', 120, 121],
    [delay, { ...echo, tempoSync: 1 }, 'noteDivision', 3, 6],
    [delay, echo, 'delayModel', 0, 2, -55],
    [delay, echo, 'saturation', 0, 0.25],
    [delay, echo, 'diffusion', 0, 1],
    [image, {}, 'lowMono', 0, 1],
    [image, { split: 0 }, 'lowMono', 0, 1],
    [image, {}, 'stereoize', 0, 100],
    [image, {}, 'band1Width', 0, -100],
    [image, {}, 'globalWidth', 1, 2],
    [reverb, { wet: 1 }, 'size', 0.3, 0.9],
    [reverb, { wet: 1 }, 'preDelay', 0.01, 0.1],
    [reverb, { wet: 1 }, 'reverbAlgorithm', 1, 2, -55],
    [delay, echo, 'flush'], [reverb, { wet: 1 }, 'flush']
  ]) {
    const { l } = run(name, settings, x, sr, name === image ? half : x, (p, at, node) => {
      if (key === 'flush') {
        if (at === 44160) node.port.onmessage({ data: { type: key } });
      } else {
        p[key][0] = a + (b - a) * Math.max(0, Math.min(1, (at / sr - 1) / 0.015));
      }
    });
    expect(transient(l, sr, 0.98 * sr), name + ' ' + key).toBeLessThan(limit);
    if (key === 'reverbAlgorithm') expect(power(l, 46000, 47000)).toBeGreaterThan(0.06 * power(l, 39000, 44000));
  }
});

it('ignores fractional switch values until the final selection', () => {
  const x = signal(48000, i => 0.2 * Math.sin(i * 0.012));
  for (const [name, settings, key] of [
    [delay, { ...echo, tempoSync: 1 }, 'noteDivision'], [delay, echo, 'delayModel'],
    [image, {}, 'lowMono'], [reverb, { wet: 1 }, 'reverbAlgorithm']
  ]) {
    const base = { ...settings, [key]: 0 };
    const play = value => run(name, base, x, 48000, x.map(v => -v), (p, i) => {
      if (i > 6000) p[key][0] = value;
    }).l;
    const a = play(0), b = play(name === image ? 0.8 : 1.7);
    expect(a.every((v, i) => v === b[i])).toBe(true);
  }
});

it('keeps Tape and Analog near unity while preserving the old makeup', () => {
  const x = signal(48000, i => 0.125 * Math.sin(i * tau * 500 / 48000));
  for (const [delayModel, gain] of [[1, 4.3], [2, 3.1]]) {
    for (const timing of [0, 1]) {
      const y = run(delay, { ...echo, timing, delayModel, feedbackLeft: 0 }, x, 48000).l;
      const level = db(Math.sqrt(power(y, 24000) / power(x, 24000)));
      expect(Math.abs(level - (timing ? 0 : gain))).toBeLessThan(0.5);
    }
  }
});

it('fills a plate in 20 ms and avoids a correlated repeat in the late field', () => {
  const sr = 44100;
  const x = signal(sr, i => i === 0 ? 0.5 : 0);
  const room = { wet: 1, lowCut: 20, highCut: 20000, preDelay: 0, reverbAlgorithm: 2 };
  const dense = run(reverb, { ...room, size: 0.65, diffusion: 0.95, decay: 1.7, modDepth: 0 }, x, sr).l;
  const window = dense.slice(441, 1323);
  const rms = Math.sqrt(power(window));
  expect(window.filter(v => Math.abs(v) > rms).length / window.length).toBeGreaterThan(0.27);

  const { r } = run(reverb, { ...room, size: 0.5, decay: 2.5, damping: 0.2 }, x, sr);
  const tail = r.slice(6615, 24255);
  const energy = tail.length * power(tail);
  let peak = 0;
  for (let lag = 44; lag < 5292; lag++) {
    let sum = 0;
    for (let i = lag; i < tail.length; i++) sum += tail[i] * tail[i - lag];
    peak = Math.max(peak, Math.abs(sum / energy));
  }
  expect(peak).toBeLessThanOrEqual(0.12);
});

it.each(rates)('keeps flutter depth independent of the sample clock at %i Hz', sr => {
  const x = signal(sr * 4, i => 0.1 * Math.sin(tau * 1000 * i / sr));
  for (const [wobble, flutter, cents] of [[0.2, 0.2, 15], [0.4, 0.5, 25]]) {
    const y = run(delay, { ...echo, feedbackLeft: 0, wobble, flutter }, x, sr).l;
    // Interpolate successive rising zeroes to measure local pitch.
    let last = 0, sum = 0, count = 0;
    for (let i = sr; i < y.length; i++) {
      if (y[i - 1] >= 0 || y[i] < 0) continue;
      const at = i - y[i] / (y[i] - y[i - 1]);
      if (last) {
        sum += (1200 * Math.log2(sr / (1000 * (at - last)))) ** 2;
        count++;
      }
      last = at;
    }
    expect(Math.abs(Math.sqrt(sum / count) - cents)).toBeLessThan(2);
  }
});

it('retains the later first echo and the steeper saturation for saved delays', () => {
  const sr = 48000;
  const click = signal(sr, i => i === 0 ? 0.1 : 0);
  const { l, r } = run(delay, { ...echo, timing: 0, diffusion: 0.15 }, click, sr);
  const peak = x => x.reduce((best, v, i) => Math.abs(v) > Math.abs(x[best]) ? i : best, 0);
  expect(peak(l)).toBe(12000 + Math.floor(0.0073 * sr) + Math.floor(0.0113 * sr));
  expect(peak(r)).toBe(12000 + Math.floor(0.0079 * sr) + Math.floor(0.0119 * sr));

  const tone = signal(sr, i => 0.25 * Math.sin(tau * 500 * i / sr));
  const harmonic = (timing, saturation) => {
    const y = run(delay, { ...echo, timing, saturation, feedbackLeft: 0 }, tone, sr).l;
    const amplitude = hz => {
      let a = 0, b = 0;
      for (let i = sr / 2; i < sr; i++) {
        a += y[i] * Math.sin(tau * hz * i / sr);
        b += y[i] * Math.cos(tau * hz * i / sr);
      }
      return Math.hypot(a, b);
    };
    return amplitude(1500) / amplitude(500);
  };
  expect(harmonic(1, 0.25)).toBeLessThan(0.06);
  expect(harmonic(0, 0.25)).toBeGreaterThan(0.15);
  expect(harmonic(1, 1)).toBeGreaterThan(0.25);
});

it('recovers from corrupt recursive state without waiting for Stop', () => {
  const x = signal(48000, i => 0.1 * Math.sin(i * 0.1));
  for (const name of [delay, image]) {
    const { l } = run(name, name === delay ? echo : { lowMono: 1 }, x, 48000, x.map(v => -v), (_, at, node) => {
      if (at !== 16000) return;
      if (name === delay) node.left.buffer[at - 12000] = Infinity;
      else node.bass.first.z1 = NaN;
    });
    expect(l.every(Number.isFinite)).toBe(true);
    expect(power(l, 36000)).toBeGreaterThan(0.0001);
  }
});
