import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EQCalculations } from '../../src/lib/audio/EQCalculations';
import { response } from '../../src/components/plugins/effects/MultiBandEQUI_V2';
import { bandFreq, bandGains } from '../../src/features/mixer/stage/mixAnalysis';

vi.mock('@/lib/core/ShortcutManager', () => ({}));
vi.mock('../../src/components/plugins/kit', async () => import('../../src/components/plugins/kit/units'));

const rates = [44100, 48000, 96000];
const gainTypes = ['peaking', 'lowshelf', 'highshelf'];
const types = [...gainTypes, 'lowpass', 'highpass', 'notch'];
const probes = [1000, 4000, 8500, 11500, 14500, 17500, 20000];
// Parametric EQ 2 measurements at 44.1 kHz, in probe order.
const fl = [
  ['peaking', 1000, 12, 0.67, [12, 1.94, 0.45, 0.23, 0.14, 0.1, 0.08]],
  ['peaking', 4000, 12, 0.67, [1.98, 12, 5.26, 3.11, 1.99, 1.4, 1.16]],
  ['peaking', 8000, 12, 0.67, [0.56, 6, 11.89, 9, 6.3, 4.61, 3.87]],
  ['peaking', 12000, 12, 0.67, [0.26, 3.28, 9.39, 11.94, 10.85, 8.49, 7.14]],
  ['peaking', 16000, 12, 0.67, [0.16, 2.1, 6.5, 9.44, 11.65, 11.67, 10.33]],
  ['peaking', 8000, 6, 0.67, [0.23, 3, 5.95, 4.62, 3.17, 2.23, 1.83]],
  ['peaking', 8000, -12, 0.67, [-0.56, -6, -11.89, -9, -6.3, -4.61, -3.87]],
  ['peaking', 16000, -12, 0.67, [-0.16, -2.1, -6.5, -9.44, -11.65, -11.67, -10.33]],
  ['peaking', 1000, 12, 1.34, [12, 0.58, 0.11, 0.06, 0.03, 0.02, 0.02]],
  ['peaking', 8000, 12, 1.34, [0.15, 2.75, 11.57, 5.65, 2.95, 1.81, 1.4]],
  ['peaking', 14000, 12, 1.34, [0.05, 0.89, 4.4, 8.88, 11.83, 7.74, 5.38]],
  ['peaking', 1000, 12, 0.335, [12, 4.84, 1.55, 0.87, 0.54, 0.37, 0.31]],
  ['peaking', 8000, 12, 0.335, [1.86, 9.26, 11.97, 10.99, 9.49, 8.13, 7.4]],
  ['peaking', 14000, 12, 0.335, [0.71, 5.69, 10.33, 11.68, 11.99, 11.51, 10.91]],
  ['highshelf', 1000, 12, 0.71, [6, 11.94, 12, 12, 12, 12, 12]],
  ['highshelf', 6000, 12, 0.71, [0.01, 2.3, 9.33, 11.02, 11.61, 11.83, 11.9]],
  ['highshelf', 10000, 12, 0.71, [0, 0.38, 4.63, 7.82, 9.84, 10.89, 11.28]],
  ['highshelf', 14000, 12, 0.71, [0, 0.09, 2.24, 4.96, 7.41, 9.08, 9.82]],
  ['highshelf', 10000, -12, 0.71, [0, -0.39, -4.4, -7.58, -9.69, -10.83, -11.27]],
  ['highshelf', 1000, 12, 0.88, [6, 12.23, 12.06, 12.03, 12.02, 12.02, 12.02]],
  ['highshelf', 10000, 12, 0.88, [-0.04, -0.34, 4.03, 8.51, 11.01, 11.96, 12.22]],
  ['lowshelf', 1000, 12, 0.71, [6, 0.06, 0, 0, 0, 0, 0]],
  ['lowshelf', 10000, 12, 0.71, [12, 11.61, 7.6, 4.42, 2.31, 1.17, 0.73]],
  ['lowpass', 1000, 0, 0.48, [-6.4, -24.74, -37.6, -43.07, -47.42, -50.95, -53]],
  ['lowpass', 12000, 0, 0.48, [-0.07, -1.05, -3.82, -6.05, -8.46, -10.91, -12.56]],
  ['highpass', 1000, 0, 0.48, [-6.4, -0.6, -0.13, -0.07, -0.04, -0.03, -0.02]],
  ['highpass', 12000, 0, 0.48, [-43.25, -20.33, -10.05, -6.73, -4.59, -3.26, -2.67]],
  ['notch', 1000, 0, 0.44, [-51.6, -1.37, -0.31, -0.18, -0.12, -0.09, -0.08]],
  ['notch', 12000, 0, 0.44, [-0.16, -2.48, -11.02, -29.3, -16.96, -11.91, -10.37]],
];

let Processor;
beforeAll(async () => {
  vi.stubGlobal('AudioWorkletProcessor', class { port = { postMessage() {} }; });
  vi.stubGlobal('registerProcessor', (_, cls) => { Processor = cls; });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('../../public/worklets/effects/multiband-eq-processor-v2.js');
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function create(rate, bands) {
  vi.stubGlobal('sampleRate', rate);
  return new Processor({ processorOptions: { settings: { bands } } });
}

function render(node, input, wet = 1) {
  const out = new Float32Array(input.length);
  const params = { wet: [wet], output: [1] };
  for (let i = 0; i < input.length; i += 128) {
    node.process([[input.subarray(i, i + 128)]], [[out.subarray(i, i + 128)]], params);
  }
  return out;
}

function measure(rate, bands, wet) {
  const impulse = new Float32Array(4096);
  impulse[0] = 1;
  const y = render(create(rate, bands), impulse, wet);
  return (hz) => {
    const w = 2 * Math.PI * hz / rate;
    let re = 0, im = 0;
    for (let i = 0; i < y.length; i++) {
      re += y[i] * Math.cos(w * i);
      im -= y[i] * Math.sin(w * i);
    }
    return 20 * Math.log10(Math.hypot(re, im));
  };
}

function points(rate) {
  return probes.map((hz) => {
    const w = 2 * Math.PI * hz / rate;
    return { c1: Math.cos(w), s1: Math.sin(w), c2: Math.cos(2 * w), s2: Math.sin(2 * w) };
  });
}

it.each(fl)('FL %s %i Hz %i dB Q %s', (type, frequency, gain, q, expected) => {
  const bands = [{ type, frequency, gain, q, active: true }];
  const db = measure(44100, bands);
  const drawn = response(bands, points(44100), 44100, 1);
  const limit = frequency <= 8000 ? 0.35 : frequency <= 12000 ? 0.8 : 1.5;
  probes.forEach((hz, i) => {
    if (expected[i] < -30) return;
    const actual = db(hz);
    expect(Math.abs(actual - expected[i]), hz + ' Hz').toBeLessThan(limit);
    expect(Math.abs(actual - drawn[i])).toBeLessThan(0.05);
  });
});

// Original normalized Audio EQ Cookbook filters, with opposite cosine signs for the two shelves.
function cookbook(type, gain, q, rate) {
  const w = 2 * Math.PI * 1000 / rate;
  const c = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (gain / 40);
  if (type === 'peaking') {
    const a0 = 1 + alpha / A;
    return { b0: (1 + alpha * A) / a0, b1: -2 * c / a0, b2: (1 - alpha * A) / a0,
      a1: -2 * c / a0, a2: (1 - alpha / A) / a0 };
  }
  const sign = type === 'lowshelf' ? 1 : -1;
  const x = A + 1, y = sign * (A - 1), z = 2 * Math.sqrt(A) * alpha;
  const a0 = x + y * c + z;
  return { b0: A * (x - y * c + z) / a0, b1: 2 * A * (y - x * c) / a0, b2: A * (x - y * c - z) / a0,
    a1: -2 * (y + x * c) / a0, a2: (x + y * c - z) / a0 };
}

describe.each(rates)('%i Hz', (rate) => {
  it.each(gainTypes)('%s preserves 1 kHz bands and mirrors cuts', (type) => {
    const q = type === 'peaking' ? 0.67 : 0.71;
    const old = cookbook(type, 12, q, rate);
    const band = { type, frequency: 1000, gain: 12, q, active: true };
    const db = measure(rate, [band]);
    for (let i = 0; i <= 80; i++) {
      const hz = 20 * 250 ** (i / 80);
      expect(Math.abs(db(hz) - EQCalculations.getFrequencyResponse(old, hz, rate).magnitudeDB)).toBeLessThan(0.1);
    }
    for (const frequency of [1000, 8000, 16000, 20000]) {
      const boost = measure(rate, [{ ...band, frequency }]);
      const cut = measure(rate, [{ ...band, frequency, gain: -12 }]);
      for (const hz of probes) expect(Math.abs(boost(hz) + cut(hz))).toBeLessThan(0.001);
    }
  });

  it.each(types)('%s has finite coefficients and poles strictly inside the unit circle', (type) => {
    const node = create(rate, []);
    for (const frequency of [20, 1000, 12000, 20000]) {
      for (const gain of [-24, 0, 24]) {
        for (const q of [0.1, 0.5, 0.71, 18]) {
          for (const reduction of [0, 24]) {
            const c = node.calculateCoefficients({ type, frequency, gain, q }, reduction);
            expect(Object.values(c).every(Number.isFinite)).toBe(true);
            // Second-order Jury stability conditions.
            expect(Math.abs(c.a2)).toBeLessThan(1);
            expect(Math.abs(c.a1)).toBeLessThan(1 + c.a2);
          }
        }
      }
    }
  });

  it('clamps controls before applying dynamic reduction in both paths', () => {
    const band = { id: 'a', type: 'peaking', frequency: 21000, gain: -30, q: 20, active: true, dynamicEnabled: true };
    const node = create(rate, [band]);
    const c = node.calculateCoefficients(band, 12);
    expect(c).toEqual(node.calculateCoefficients({ ...band, frequency: 20000, gain: -24, q: 18 }, 12));
    expect(EQCalculations.getFrequencyResponse(c, 20000, rate).magnitudeDB).toBeCloseTo(-36, 5);
    expect(response([band], points(rate), rate, 1, { a: 12 }).at(-1)).toBeCloseTo(-36, 5);
    expect(node.calculateCoefficients({ ...band, frequency: 0, gain: 30, q: 0 }))
      .toEqual(node.calculateCoefficients({ ...band, frequency: 20, gain: 24, q: 0.1 }));
  });

  it('leaves zero gain and unknown bands untouched', () => {
    const input = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.7));
    const bands = [...gainTypes, 'unknown'].map((type) => ({ type, frequency: 8000, gain: 0, q: 1, active: true }));
    expect(render(create(rate, bands), input)).toEqual(input);
  });

  it('draws the measured cascade in the mixer and at partial wet mix in the plugin', () => {
    const bands = types.map((type, i) => ({ type, frequency: 6000 + i * 1100, gain: 6, q: 1, active: true }));
    const db = measure(rate, bands);
    bandGains(bands, undefined, rate).forEach((gain, i) => {
      expect(Math.abs(gain - db(bandFreq(i)))).toBeLessThan(0.05);
    });
    const mixed = measure(rate, bands, 0.6);
    response(bands, points(rate), rate, 0.6).forEach((gain, i) => {
      expect(Math.abs(gain - mixed(probes[i]))).toBeLessThan(0.05);
    });
  });

  it.each(gainTypes)('%s crosses unity smoothly on a sustained tone', (type) => {
    const band = { type, gain: 3, q: 0.71, frequency: 1000, active: true,
      dynamicEnabled: true, threshold: -24, ratio: 3, attack: 30, release: 150 };
    const node = create(rate, [band]);
    const input = Float32Array.from({ length: 16384 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 1000 * i / rate));
    const out = new Float32Array(input.length);
    let crossing = -1;
    for (let i = 0; i < input.length; i += 16) {
      out.set(render(node, input.subarray(i, i + 16)), i);
      if (crossing < 0 && node.detectors[0].applied > band.gain) crossing = i;
    }
    expect(crossing).toBeGreaterThan(64);
    // Bound the discontinuity of the wet-minus-dry signal around the update.
    for (let i = crossing - 32; i < crossing + 64; i++) {
      const step = out[i] - out[i - 1] - (input[i] - input[i - 1]);
      expect(Math.abs(step)).toBeLessThan(0.01);
    }
  });
});
