import { beforeAll, expect, it } from 'vitest';
import { limiterPresets } from '../../src/config/presets/limiterPresets';
import { pluginRegistry } from '../../src/config/pluginConfig';

let Limiter;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Limiter = cls; };
  await import('../../public/worklets/effects/limiter-processor.js');
});

const RATE = 44100;
function render(settings, channels, rate = RATE) {
  globalThis.sampleRate = rate;
  const node = new Limiter();
  const params = Object.fromEntries(Limiter.parameterDescriptors.map((d) => [d.name, [settings[d.name] ?? d.defaultValue]]));
  const out = channels.map((x) => new Float32Array(x.length));
  const block = (at) => (x) => x.subarray(at, at + 128);
  for (let at = 0; at < channels[0].length; at += 128) node.process([channels.map(block(at))], [out.map(block(at))], params);
  return out;
}

/** Kick, snare and a bass, the right side a little different. */
function beat(rate) {
  let seed = 41;
  const [left, right] = [new Float32Array(128 * 172), new Float32Array(128 * 172)];
  for (let i = 0; i < left.length; i++) {
    const t = i / rate, hit = t % 0.25, noise = (seed = seed * 16807 % 2147483647) / 1073741824 - 1;
    const kick = Math.sin(2 * Math.PI * (52 * hit + 1.7 * (1 - Math.exp(-85 * hit)))) * Math.exp(-15 * hit), snare = Math.floor(4 * t) % 2 ? noise * Math.exp(-30 * hit) : 0;
    left[i] = 1.3 * kick + 0.7 * snare + 0.4 * Math.sin(2 * Math.PI * 43 * t);
    right[i] = 1.2 * kick + 0.9 * snare + 0.4 * Math.sin(2 * Math.PI * 43 * t);
  }
  return [left, right];
}
function print(channels) {
  let hash = 0x811c9dc5;
  for (const x of channels) for (const bits of new Uint32Array(x.buffer)) hash = Math.imul(hash ^ bits, 0x01000193) >>> 0;
  return hash.toString(16);
}

// Prints of the limiter as it was before it could hold (cc69935b): settings of saved projects and every factory preset
const BEFORE = {
  'bare': ['cf218bd7', 'abf10f23'],
  'bass-limit': ['2b37b121', 'bc486075'],
  'crush-limit': ['3056a8fa', '88fa7ac1'],
  'lifted': ['f4b3f6f8', '139ae670'],
  'loud-master': ['8113b4a7', '15f22d6b'],
  'project': ['93bfe7e0', '8ed58706'],
  'punchy-drums': ['420e88af', '3105783c'],
  'samples only': ['f15cdf1a', '3cd681c'],
  'slow': ['460a6e3', '98ffa034'],
  'stream-safe': ['6cf6b421', 'd9843a78'],
  'transparent-master': ['2572d76a', 'e808cb8e'],
  'unlinked': ['bc625764', '6b43f2f4'],
  'vintage': ['171fd98', '53d55db3'],
  'vocal-safe': ['1e74569c', '29563300'],
  'warm-master': ['88c4be4', '7e80c59a'],
};

it('sounds to the bit as before in a project that does not name a hold', () => {
  const old = { gain: 5, ceiling: -1, release: 120, attack: 0.1, lookahead: 5, knee: 0.2, stereoLink: 100, autoGain: 0, mode: 0, truePeak: 1, oversample: 4 };
  const cases = [['bare', {}], ['project', old], ['samples only', { ...old, truePeak: 0 }], ['unlinked', { ...old, stereoLink: 30, mode: 1 }],
    ['lifted', { ...old, autoGain: 1, mode: 2 }], ['slow', { ...old, mode: 3 }], ['vintage', { ...old, mode: 4, knee: 1 }], ...limiterPresets.map((p) => [p.id, p.settings])];
  const now = {};
  for (const [name, settings] of cases) now[name] = [44100, 48000].map((rate) => print(render(settings, beat(rate), rate)));
  expect(now).toEqual(BEFORE);
});

const tone = (hz, seconds = 2) => Float32Array.from({ length: Math.ceil(seconds * RATE / 128) * 128 }, (_, i) => 0.89 * Math.sin(2 * Math.PI * hz * i / RATE) * Math.min(1, i / 4000));
/** Everything in the last second that is not the tone itself, in dB under it. */
function dirt(y, hz) {
  const from = y.length - RATE;
  let c = 0, s = 0, all = 0;
  for (let i = from; i < y.length; i++) { const a = 2 * Math.PI * hz * i / RATE; c += y[i] * Math.cos(a); s += y[i] * Math.sin(a); all += y[i] ** 2; }
  const own = 2 * (c * c + s * s) / RATE;
  return 10 * Math.log10(Math.max(all - own, 1e-12) / own);
}

it.each([40, 50, 60])('a new limiter keeps a bass of %i Hz clean', (hz) => {
  const fresh = { ...pluginRegistry.Limiter.defaultSettings, gain: 6 };
  expect(dirt(render({ ...fresh, hold: 0 }, [tone(hz)])[0], hz)).toBeGreaterThan(-40);
  expect(dirt(render(fresh, [tone(hz)])[0], hz)).toBeLessThan(-60);
});

it('holds under the ceiling, and lets go afterwards', () => {
  const fresh = pluginRegistry.Limiter.defaultSettings, ceiling = 10 ** (fresh.ceiling / 20);
  for (const truePeak of [0, 1]) for (const x of render({ ...fresh, gain: 9, stereoLink: 0, truePeak }, beat(RATE))) expect(x.reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThanOrEqual(ceiling + 1e-6);
  const click = new Float32Array(128 * 344).fill(0.1);
  click.fill(3, 2000, 2100);
  const [y] = render(fresh, [click]), [before] = render({ ...fresh, hold: 0 }, [click]), at = 2100 + 131 + Math.round(0.010 * RATE);
  expect(y[at]).toBeLessThan(0.8 * before[at]); // still down, while the old way has begun to rise
  expect(y.at(-1)).toBeCloseTo(0.1, 3);
});

it('turns a song down as far as 12 dB', () => {
  const quiet = tone(220).map((v) => v * 0.2);
  const [y] = render({ gain: -12 }, [quiet]);
  expect(y[40000] / quiet[40000 - 220]).toBeCloseTo(10 ** (-12 / 20), 4);
});
