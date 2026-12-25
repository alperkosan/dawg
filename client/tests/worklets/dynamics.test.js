import { beforeAll, expect, it } from 'vitest';
import { ottPresets } from '../../src/config/presets/ottPresets';

const rates = [44100, 48000, 96000];
const ott = 'multiband-compressor';
const delayed = ['compressor', 'limiter', 'maximizer'];
const processors = {};
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { processors[name] = cls; };
  for (const name of [ott, ...delayed]) await import(`../../public/worklets/effects/${name}-processor.js`);
});

const block = n => 128 * Math.ceil(n / 128);
const signal = (n, fn) => Float32Array.from({ length: block(n) }, (_, i) => fn(i));
const tone = (rate, hz, level) => signal(rate * 0.32, i => level * Math.sin(2 * Math.PI * hz * i / rate));
const db = x => 20 * Math.log10(x);
const lin = d => 10 ** (d / 20);

function run(name, rate, settings, x, move) {
  globalThis.sampleRate = rate;
  const Processor = processors[`${name}-processor`];
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map(p => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    move?.(i, params);
    node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], params);
  }
  return y;
}

function gain(x, y, from = 0, end = x.length) {
  let a = 0, b = 0;
  for (let i = from; i < end; i++) { a += x[i] ** 2; b += y[i] ** 2; }
  return 10 * Math.log10(b / a);
}

// Goertzel on the impulse response, including the exact crossover frequencies.
function response(y, rate, hz) {
  const c = 2 * Math.cos(2 * Math.PI * hz / rate);
  let a = 0, b = 0;
  for (let i = 0; i < y.length; i++) {
    const next = y[i] + c * a - b;
    b = a;
    a = next;
  }
  return 10 * Math.log10(a * a + b * b - c * a * b);
}

it.each(rates)('OTT sums flat from 20 Hz to 20 kHz at %i Hz', rate => {
  const x = signal(8192, i => i === 0 ? 1 : 0);
  const grid = Array.from({ length: 101 }, (_, i) => 20 * 1000 ** (i / 100));
  for (const [lowCrossover, highCrossover] of [[250, 2500], [800, 1000], [800, 2400], [80, 8000]]) {
    for (const wet of [0, 0.25, 0.5, 1]) {
      const y = run(ott, rate, { depth: 0, wet, lowCrossover, highCrossover }, x);
      const errors = [...grid, lowCrossover, highCrossover].map(hz => Math.abs(response(y, rate, hz)));
      expect(Math.max(...errors), `${lowCrossover}/${highCrossover} wet ${wet}`).toBeLessThan(0.05);
    }
  }
});

it('OTT starts at the requested blend and keeps invalid samples out of the detector', () => {
  const x = tone(48000, 1000, 0.5);
  x[0] = 1;
  const dry = run(ott, 48000, { depth: 0 }, x);
  expect(run(ott, 48000, { wet: 0, lowGain: 12, highGain: 12 }, x)).toEqual(dry);
  x.set([NaN, Infinity, -Infinity], 256);
  const y = run(ott, 48000, {}, x);
  expect(y.every(Number.isFinite)).toBe(true);
  expect(gain(x, y, 1000)).toBeGreaterThan(-24);
});

it('keeps the fully wet OTT preset levels on noise and a hit after a pause', () => {
  let seed = 7;
  const noise = signal(48000, () => 2 * (seed = seed * 16807 % 2147483647) / 2147483647 - 1);
  const hit = noise.map(v => v * 0.002);
  hit.set(tone(48000, 120, 0.5).subarray(0, 9600), 24000);
  // Presets retuned since then, with the values they were measured at
  const then = { 'ott-bass': { depth: 0.6, time: 0.5, lowGain: 4, midGain: -2 }, 'ott-vocal': { lowGain: -3, midGain: 3, highGain: 2 } };
  // Measured RMS gain in dB before the crossover change.
  const before = { drums: [-0.13, -2.42], aggressive: [-0.33, -2.29], bass: [3.29, -6.13], vocal: [-2.73, 0.14],
    master: [0.87, -0.74], synth: [-2.32, 0.95], pad: [2.07, -2.98], subtle: [0.02, -0.92] };
  for (const [i, x] of [hit, noise.map(v => v * 0.3)].entries()) {
    for (const { id, settings } of ottPresets) {
      const change = gain(x, run(ott, 48000, { ...settings, ...then[id], wet: 1 }, x));
      expect(Math.abs(change - before[id.slice(4)][i]), id).toBeLessThan(0.5);
    }
  }
});

it.each(delayed)('%s delays by the reported number of samples at a fixed setting', name => {
  for (const rate of rates) for (const lookahead of [0, 1, 3, 5, 10]) {
    const x = signal(4096, i => 0.01 * Math.cos(i * 0.31));
    const n = rate * lookahead / 1000;
    for (const truePeak of name === 'compressor' ? [0] : [0, 1]) {
      const y = run(name, rate, { lookahead, truePeak, inputGain: 0, saturation: 0, ratio: 1 }, x);
      const minimum = truePeak ? 64 + Math.ceil(rate * 0.0015) : 0;
      const delay = name === 'limiter' ? Math.max(minimum, Math.floor(n))
        : name === 'maximizer' ? 31 + Math.max(1, minimum, Math.round(n)) : Math.round(n);
      expect(y.every((v, i) => v === (x[i - delay] ?? 0)), `${rate} Hz, ${lookahead} ms, TP ${truePeak}`).toBe(true);
    }
  }
});

it.each(delayed)('%s finishes one linear fade before taking the latest delay', name => {
  const start = 1024;
  const x = signal(4096, i => 0.02 * Math.sin(i * 0.031));
  const render = (lookahead, move) => run(name, 48000, { lookahead, ratio: 1, wet: 0.5 }, x, move);
  const a = render(0), b = render(10), c = render(3);
  const y = render(0, (i, p) => {
    if (i >= start) p.lookahead[0] = i === start ? 10 : 3;
  });
  for (const offset of [0, 120, 240, 360, 480]) {
    const i = start + offset;
    expect(y[i]).toBeCloseTo(a[i] + (b[i] - a[i]) * offset / 480, 6);
  }
  expect(y.subarray(start + 1024)).toEqual(c.subarray(start + 1024));
});

it.each(delayed)('%s moves lookahead both ways without gaps or clicks', name => {
  for (const rate of rates) {
    const start = block(rate * 0.34);
    const back = start + block(rate * 0.24);
    const x = signal(back + rate * 0.24, i => 0.45 * Math.cos(200 * Math.PI * (i - start) / rate));
    const render = (lookahead, move) => run(name, rate, { lookahead, threshold: -20, gain: 6, inputGain: 6 }, x, move);
    const step = y => {
      let jump = 0;
      for (let i = start; i < y.length; i++) jump = Math.max(jump, Math.abs(y[i] - y[i - 1]));
      return jump;
    };
    const limit = 1.5 * Math.max(step(render(0)), step(render(10)));
    for (const tau of [0, 0.02]) {
      const y = render(0, (i, p) => {
        if (i < start) return;
        const up = i < back;
        const rest = tau ? Math.exp(-(i - (up ? start : back)) / (tau * rate)) : 0;
        p.lookahead[0] = 10 * (up ? 1 - rest : rest);
      });
      expect(step(y), `${rate} Hz, tau ${tau}`).toBeLessThan(limit);
      expect(y.some((v, i) => i >= start && v === 0 && y[i - 1] === 0)).toBe(false);
    }
  }
});

it.each(rates)('RMS edits use the last window of the running signal at %i Hz', rate => {
  const x = tone(rate, 1000, 0.5);
  const start = block(rate * 0.1);
  const render = (rmsWindow, move) => run('compressor', rate, {
    detectionMode: 1, rmsWindow, threshold: -20, ratio: 4, knee: 0, scFilterType: 0, lookahead: 0, attack: 0.0001, release: 0.01
  }, x, move);
  for (const [from, to] of [[20, 10], [10, 20], [1, 50], [50, 1], [7, 23], [49, 3]]) {
    const y = render(from, (i, p) => { if (i === start) p.rmsWindow[0] = to; });
    const ref = render(to);
    const at = start + Math.ceil(to * rate / 1000);
    expect(Math.abs(gain(ref, y, at, at + Math.round(rate / 1000))), `${from} to ${to}`).toBeLessThan(0.05);
    expect(Math.abs(gain(ref, y, at))).toBeLessThan(0.05);
  }
});
