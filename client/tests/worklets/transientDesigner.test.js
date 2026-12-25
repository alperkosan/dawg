import { beforeAll, describe, expect, it } from 'vitest';

let Processor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
  await import('../../public/worklets/effects/transient-designer-processor.js');
});

const lin = (db) => 10 ** (db / 20);
const signal = (rate, seconds, fn) => Float32Array.from({ length: 128 * Math.ceil(rate * seconds / 128) }, (_, i) => fn(i / rate, i));
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t);

function run(settings, x, rate = 44100, move) {
  globalThis.sampleRate = rate;
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    move?.(i, params);
    node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], params);
  }
  return y;
}
/** dB the effect adds between two moments */
function gain(x, y, rate, from, to) {
  let a = 0;
  let b = 0;
  for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) { a += x[i] ** 2; b += y[i] ** 2; }
  return 10 * Math.log10(b / a);
}
const shape = { attack: 9, sustain: -6 };
const hit = (rate, db) => signal(rate, 0.5, (t) => (t < 0.1 ? 0 : lin(db) * sine(1000, t - 0.1)));

describe('transient designer', () => {
  it.each([44100, 48000, 96000])('gives a hit the same gain at every level, at %i Hz', (rate) => {
    for (const db of [-60, -36, -12, -3, 0]) {
      const x = hit(rate, db);
      const y = run(shape, x, rate);
      expect(gain(x, y, rate, 0.101, 0.105), `${db} dBFS`).toBeGreaterThan(8.5);
      expect(gain(x, y, rate, 0.15, 0.2)).toBeCloseTo(-6, 1);
    }
  });

  it('takes nothing that stands for a hit', () => {
    let seed = 7;
    const noise = () => 2 * (seed = seed * 16807 % 2147483647) / 2147483647 - 1;
    const standing = {
      noise: () => 0.3 * noise(),
      bass: (t) => 0.5 * sine(40, t),
      'bass with overtones': (t) => 0.3 * sine(40, t) + 0.2 * sine(80, t) + 0.1 * sine(120, t),
      chord: (t) => 0.15 * (sine(220, t) + sine(277, t) + sine(330, t) + sine(440, t)),
      sawtooth: (t) => 0.4 * (2 * ((55 * t) % 1) - 1),
    };
    for (const [name, fn] of Object.entries(standing)) {
      const x = signal(44100, 2, fn);
      expect(Math.abs(gain(x, run({ attack: 12 }, x), 44100, 1, 2)), name).toBeLessThan(0.1);
    }
  });

  it('hears the next hit over what still rings', () => {
    const x = signal(44100, 0.4, (t) => (t < 0.05 ? 0 : t < 0.17 ? 0.2 : 0.4) * sine(1000, t));
    const y = run(shape, x);
    expect(gain(x, y, 44100, 0.14, 0.168)).toBeLessThan(-5.5);
    expect(gain(x, y, 44100, 0.171, 0.176)).toBeGreaterThan(8);
  });

  it('leaves the sound alone at zero, and what is almost silence', () => {
    const x = hit(44100, -3);
    expect(run({}, x)).toEqual(x);
    const floor = hit(44100, -91);
    expect(run({ attack: 12, sustain: 12 }, floor)).toEqual(floor);
  });

  it('moves with its knob without a click and gets over a broken sample', () => {
    const x = signal(44100, 1, (t) => 0.4 * sine(100, t));
    const y = run({}, x, 44100, (i, params) => { if (i >= 22016) params.sustain[0] = 12; });
    let step = 0;
    let steady = 0;
    for (let i = 21000; i < y.length; i++) (i < 40000 ? (step = Math.max(step, Math.abs(y[i] - y[i - 1]))) : (steady = Math.max(steady, Math.abs(y[i] - y[i - 1]))));
    expect(step).toBeLessThan(1.05 * steady);
    x.set([NaN, Infinity], 5000);
    expect(run(shape, x).every(Number.isFinite)).toBe(true);
  });
});
