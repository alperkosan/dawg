import { beforeAll, expect, it } from 'vitest';
import { limiterPresets } from '../../src/config/presets/limiterPresets';
import { maximizerPresets } from '../../src/config/presets/maximizerPresets';
import { routeLatency } from '../../src/lib/audio/mixerRoutes';
import { LatencyCompensator } from '../../src/lib/core/utils/LatencyCompensator';
import { TruePeak, PEAK_DELAY } from '../../public/worklets/true-peak.js';

const rates = [44100, 48000, 96000];
const devices = { limiter: limiterPresets, maximizer: maximizerPresets };
const processors = {};
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { processors[name] = cls; };
  for (const name of Object.keys(devices)) await import(`../../public/worklets/effects/${name}-processor.js`);
});

const db = x => 20 * Math.log10(x);
const lin = db => 10 ** (db / 20);
const signal = (n, f) => Float32Array.from({ length: n }, (_, i) => f(i));

// Independent direct 16x reconstruction, 128 taps per phase, including zero-padded ends.
const filters = Array.from({ length: 8 }, (_, p) => {
  const h = Float64Array.from({ length: 128 }, (_, i) => {
    const x = Math.PI * (i - 63 - (p + 1) / 16);
    return Math.sin(x) / x * (0.42 + 0.5 * Math.cos(x / 64) + 0.08 * Math.cos(x / 32));
  });
  const sum = h.reduce((a, b) => a + b);
  return h.map(v => v / sum);
});

function reference(input) {
  const x = new Float32Array(input.length + 256);
  x.set(input, 128);
  let peak = 0;
  let start = 128, end = x.length - 129;
  while (start <= end && x[start] === 0) start++;
  while (end >= start && x[end] === 0) end--;
  for (let i = start - 127; i <= end; i++) {
    peak = Math.max(peak, Math.abs(x[i + 63]));
    for (let p = 0; p < 8; p++) {
      const h = filters[p];
      let a = 0, b = 0;
      for (let j = 0; j < 128; j++) {
        a += h[j] * x[i + j];
        b += h[j] * x[i + 127 - j];
      }
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
    }
  }
  return peak;
}

function render(name, rate, settings, ...input) {
  globalThis.sampleRate = rate;
  const Processor = processors[name + '-processor'];
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map(d => [d.name, [settings[d.name] ?? d.defaultValue]]));
  const output = input.map(x => new Float32Array(x.length));
  for (let i = 0; i < input[0].length; i += 128) {
    const block = x => x.subarray(i, i + 128);
    node.process([input.map(block)], [output.map(block)], params);
  }
  return output;
}

function drums(rate, drive, n = 2048) {
  let seed = 73;
  return signal(n, i => {
    const t = (i % Math.round(rate / 4)) / rate;
    const noise = (seed = seed * 16807 % 2147483647) / 1073741824 - 1;
    const kick = Math.sin(2 * Math.PI * (53 * t + 1.7 * (1 - Math.exp(-85 * t)))) * Math.exp(-17 * t);
    const snare = Math.floor(4 * i / rate) % 2 ? 0.5 * Math.exp(-32 * t) : 0;
    return lin(drive) * (0.55 * kick + noise * (snare + 0.24 * Math.exp(-200 * (t % 0.125))));
  });
}

function signals(rate) {
  let seed = 9;
  const noise = () => (seed = seed * 16807 % 2147483647) / 1073741824 - 1;
  // Keep the attacks of both beats here. The level test plays the whole loop.
  const hits = drive => {
    const beat = rate / 4;
    const loop = drums(rate, drive, beat + 1024);
    const x = new Float32Array(3072);
    x.set(loop.subarray(0, 1536));
    x.set(loop.subarray(beat - 512), 1536);
    return x;
  };
  return [
    signal(2048, noise), signal(1536, i => lin(3.5) * noise() * Math.exp(-(i % 768) / 180)),
    signal(1024, i => lin(1.6) * Math.sign(Math.sin(2 * Math.PI * 997 * i / rate))),
    signal(1024, i => 1.4 * Math.sin(2 * Math.PI * 11025 * i / rate + Math.PI / 4)),
    hits(8), hits(14), signal(512, i => i === 127 ? 5 : 0)
  ];
}

it('tracks a full sinc bank, including peaks at block boundaries and near Nyquist', () => {
  const detector = new TruePeak();
  for (const x of [...signals(44100), ...[0.32, 0.4, 0.45].map(f => signal(2048, i => Math.sin(i * 2 * Math.PI * f)))]) {
    detector.reset();
    let peak = 0;
    for (let i = 0; i < x.length + 128; i++) peak = Math.max(peak, detector.push(x[i] ?? 0));
    expect(Math.abs(db(peak / reference(x)))).toBeLessThan(0.1);
  }
});

it('does not skip aligned FIR sidelobes even with small individual samples', () => {
  const x = Float32Array.from(filters[7], v => 0.4 * Math.sign(v));
  const detector = new TruePeak();
  let peak = 0;
  for (const sample of x) peak = detector.push(sample, 1);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeCloseTo(reference(x), 4);
});

it.each(Object.keys(devices))('%s holds true peaks through every preset', name => {
  for (const rate of rates) {
    const cases = signals(rate);
    const extra = [0, 10].map(lookahead => ({ name: lookahead + ' ms', settings: { lookahead, transientPreserve: 1, stereoLink: 0 } }));
    for (const preset of [{ name: 'default' }, ...devices[name], ...extra]) {
      const settings = { ...preset.settings, truePeak: 1 };
      const ceiling = settings.ceiling ?? (name === 'limiter' ? -1 : -0.5);
      for (const [index, x] of cases.entries()) {
        const padded = new Float32Array(x.length + 1152);
        padded.set(x);
        const channels = [padded];
        if (settings.stereoLink === 0) {
          const right = new Float32Array(padded.length);
          right.set(x.slice().reverse(), 127);
          channels.push(right);
        }
        for (const y of render(name, rate, settings, ...channels)) {
          expect(db(reference(y)) - ceiling, `${preset.name} / ${rate} / ${index}`).toBeLessThanOrEqual(0.1);
        }
      }
    }
  }
});

it.each(Object.keys(devices))('%s rejects broken samples and ramps gain on a linked probe', name => {
  const x = signal(4096, i => i === 1023 ? 10 : 0.25);
  x.set([NaN, Infinity, -Infinity], 256);
  const probe = x.map(() => 0.125);
  const [left, right] = render(name, 44100, { inputGain: 0, saturation: 0, lookahead: 0 }, x, probe);
  expect(left.every(Number.isFinite)).toBe(true);
  expect(left[700]).toBe(0.25);
  const delay = PEAK_DELAY + 67 + (name === 'maximizer' ? 31 : 0);
  expect(right[1023 + delay]).toBeLessThan(0.012);
  let step = 0;
  for (let i = delay + 1; i < x.length; i++) step = Math.max(step, Math.abs(right[i] - right[i - 1]) / 0.125);
  expect(step).toBeLessThan(0.015);
});

it('uses the same delays in live inserts and offline routes, with master counted once', () => {
  for (const rate of rates) {
    const minimum = 64 + Math.ceil(rate * 0.0015);
    const a = { type: 'Limiter', settings: { lookahead: 0 } };
    const b = { type: 'Maximizer', settings: { lookahead: 1 } };
    const tracks = { drum: { output: 'bus' }, bus: { insertEffects: [a] }, master: { insertEffects: [b] } };
    const live = new Map([['drum', { routedBusId: 'bus' }], ['bus', { effects: new Map([['a', a]]) }],
      ['master', { effects: new Map([['b', b]]) }]]);
    const adc = new LatencyCompensator({ sampleRate: rate }, live);
    expect(routeLatency('drum', tracks, rate, false)).toBe(minimum);
    expect(routeLatency('drum', tracks, rate)).toBe(2 * minimum + 31);
    expect(adc.getMaxLatency()).toBe(2 * minimum + 31);
    a.settings.truePeak = 0;
    expect(adc.compensateTime(1, 'drum')).toBe(1 - (minimum + 31) / rate);
    b.bypass = true;
    expect(adc.getMaxLatency()).toBe(0);
  }
});

it.each(Object.keys(devices))('%s limits 50 Hz without extra harmonics', name => {
  const rate = 44100;
  const x = signal(45056, i => Math.sin(100 * Math.PI * i / rate));
  for (const depth of [3, 6]) {
    const [y] = render(name, rate, { inputGain: 0, saturation: 0, knee: 0, ceiling: -depth }, x);
    let power = 0, re = 0, im = 0;
    const n = rate / 2;
    for (let i = n; i < 2 * n; i++) {
      power += y[i] ** 2;
      re += y[i] * Math.cos(100 * Math.PI * i / rate);
      im += y[i] * x[i];
    }
    const thd = 100 * Math.sqrt(power * n / (2 * (re * re + im * im)) - 1);
    const before = name === 'limiter' ? [0.55, 1.22] : [0.19, 0.27];
    expect(thd).toBeLessThanOrEqual(before[depth / 3 - 1] + 0.1);
  }
});

// Presets retuned since then, with the values they were measured at
const then = { 'bass-limit': { ceiling: -1 }, 'crush-limit': { gain: 14, ceiling: -6 }, 'warm-glue': { saturation: 0.8 }, 'aggressive-loud': { saturation: 0.6 } };
// RMS in dBFS from once3 with TP enabled, default followed by factory presets.
const before = {
  limiter: [[-13.743, -11.633], [-14.341, -13.606], [-13.837, -13.166], [-8.778, -7.010], [-9.246, -7.286],
    [-12.267, -10.979], [-13.847, -12.898], [-11.148, -10.009], [-14.782, -13.611]],
  maximizer: [[-13.916, -11.774], [-13.975, -11.879], [-11.800, -9.211], [-14.979, -14.425], [-10.286, -7.854],
    [-10.290, -7.954], [-14.548, -12.492], [-7.856, -6.210], [-6.828, -5.418]]
};

it.each(Object.keys(devices))('%s keeps the drum loop within 0.7 dB at both drives', name => {
  for (const [j, drive] of [8, 14].entries()) {
    const x = new Float32Array(45184);
    x.set(drums(44100, drive, 44100));
    for (const [i, preset] of [{}, ...devices[name]].entries()) {
      const [y] = render(name, 44100, { ...preset.settings, ...then[preset.id], truePeak: 1 }, x);
      let sum = 0;
      for (let k = 0; k < y.length; k++) sum += y[k] * y[k];
      const rms = 10 * Math.log10(sum / y.length);
      expect(rms, preset.name).toBeGreaterThanOrEqual(before[name][i][j] - 0.7);
    }
  }
});
