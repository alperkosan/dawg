import { beforeAll, describe, expect, it } from 'vitest';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { olderSettings } from '@/lib/audio/effects/olderSettings';
import { levelsOf } from '../../public/worklets/transient/levels.js';
import { Shaper, latencyOf } from '../../public/worklets/transient/shaper.js';

let Processor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
  await import('../../public/worklets/effects/transient-designer-processor.js');
});

const lin = (db) => 10 ** (db / 20);
const signal = (rate, seconds, fn) => Float32Array.from({ length: 128 * Math.ceil(rate * seconds / 128) }, (_, i) => fn(i / rate, i));
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t);

function run(settings, x, rate = 44100, move) { return runBoth(settings, [x], rate, move)[0]; }
function runBoth(settings, x, rate = 44100, move) {
  globalThis.sampleRate = rate;
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const y = x.map((side) => new Float32Array(side.length)), block = (sides, i) => sides.map((side) => side.subarray(i, i + 128));
  for (let i = 0; i < x[0].length; i += 128) {
    move?.(i, params);
    node.process([block(x, i)], [block(y, i)], params);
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

describe('transient, the engine of new projects', () => {
  const late = (rate = 44100) => latencyOf(rate);
  /** What comes out, moved back to where it came in */
  const shaped = (settings, x, rate = 44100, move) => {
    const y = run({ engine: 1, ...settings }, Float32Array.from({ length: x.length + 1024 }, (_, i) => x[i] || 0), rate, move);
    return y.subarray(late(rate), late(rate) + x.length);
  };
  const drum = (rate, at = [0.1], level = 1, falls = 0.08) => signal(rate, 1, (t) => at.reduce((sum, from) => (t < from ? sum : sum + level * 0.4 * Math.exp((from - t) / falls) * (sine(180, t - from) + 0.5 * sine(2500, t - from) + 0.4 * sine(7000, t - from))), 0));
  /** Seconds after 0.1 until the sound has fallen by 30 dB for good */
  const lasts = (x, rate) => { let top = 0, end = 0; const w = Math.round(rate * 0.005); for (let i = Math.round(0.1 * rate); i + w < x.length; i += w) { const p = x.subarray(i, i + w).reduce((s, v) => s + v * v, 0); top = Math.max(top, p); if (p > top / 1000) end = (i + w) / rate - 0.1; } return end; };

  it('is what projects do not get that were saved without it, and is as late as the mixer thinks', () => {
    expect(olderSettings('TransientDesigner')).toEqual({ engine: 0 });
    for (const rate of [44100, 48000, 96000]) {
      expect(EffectFactory.getLatencySamples('TransientDesigner', { attack: 6 }, rate)).toBe(0);
      expect(EffectFactory.getLatencySamples('TransientDesigner', { attack: 6, engine: 1 }, rate)).toBe(latencyOf(rate));
      const x = drum(rate), y = shaped({}, x, rate);
      expect(x.every((v, i) => Math.abs(v - y[i]) < 1e-6)).toBe(true);
    }
  });

  it.each([44100, 48000, 96000])('makes hits as much harder as asked, from their first sample and at every level, at %i Hz', (rate) => {
    for (const level of [1, 0.1, 0.01]) {
      const x = drum(rate, [0.1], level);
      expect(gain(x, shaped({ attack: 6 }, x, rate), rate, 0.1, 0.103)).toBeCloseTo(6, 0);
      expect(gain(x, shaped({ attack: 6 }, x, rate), rate, 0.1, 0.101)).toBeGreaterThan(5.5);
      expect(gain(x, shaped({ attack: -6 }, x, rate), rate, 0.1, 0.103)).toBeLessThan(-4);
      expect(Math.abs(gain(x, shaped({ attack: 6 }, x, rate), rate, 0.18, 0.3))).toBeLessThan(0.1);
    }
  });

  it('hears fast and soft hits after loud ones', () => {
    const times = [0.1, 0.154, 0.208, 0.262, 0.316, 0.37], x = signal(44100, 0.5, (t) => times.reduce((sum, from, i) => (t < from ? sum : sum + [0.5, 0.05, 0.3, 0.04, 0.03, 0.2][i] * Math.exp((from - t) / 0.006) * sine(8000, t - from)), 0));
    const y = shaped({ attack: 6 }, x);
    for (const at of times) expect(gain(x, y, 44100, at, at + 0.005), `${at} s`).toBeGreaterThan(4.5);
  });

  it('takes nothing that stands for a hit, and does not lift the room', () => {
    let seed = 7;
    const noise = () => 2 * (seed = seed * 16807 % 2147483647) / 2147483647 - 1;
    for (const fn of [() => 0.3 * noise(), (t) => 0.5 * sine(40, t), (t) => 0.15 * (sine(220, t) + sine(277, t) + sine(330, t) + sine(440, t)), (t) => 0.4 * (2 * ((55 * t) % 1) - 1)]) {
      const x = signal(44100, 2, fn);
      expect(Math.abs(gain(x, shaped({ attack: 12 }, x), 44100, 1, 2))).toBeLessThan(0.1);
    }
    const x = drum(44100).map((v) => v + 0.001 * noise());
    expect(Math.abs(gain(x, shaped({ ring: 0.7 }, x), 44100, 0.85, 0.99))).toBeLessThan(0.5);
  });

  it('ends a tail sooner or later, and more so the further it is asked', () => {
    const x = drum(44100), own = lasts(x, 44100), shorter = [60, 120, 200].map((tail) => lasts(shaped({ tail }, x), 44100)), longer = [0.2, 0.4, 0.6].map((ring) => lasts(shaped({ ring }, x), 44100));
    const all = [...shorter, own, ...longer];
    expect(all).toEqual([...all].sort((a, b) => a - b));
    expect(new Set(all).size).toBe(all.length);
    expect(shorter[0]).toBeLessThan(0.06);
    expect(longer[2]).toBeGreaterThan(1.7 * own);
  });

  it('does not bring back a closed kick with a hi-hat', () => {
    const x = signal(44100, 0.6, (t) => (t < 0.1 ? 0 : 0.5 * Math.exp((0.1 - t) / 0.2) * sine(60, t - 0.1)) + (t < 0.3 ? 0 : 0.1 * Math.exp((0.3 - t) / 0.02) * sine(9000, t - 0.3)));
    const y = shaped({ tail: 80 }, x), low = (s) => { let a = 0, b = 0, sum = 0; for (let i = Math.round(0.31 * 44100); i < 0.36 * 44100; i++) { a += 0.02 * (s[i] - a); b += 0.02 * (a - b); sum += b * b; } return sum; };
    expect(10 * Math.log10(low(y) / low(x))).toBeLessThan(-25);
  });

  it('keeps both sides in place and pushed hits below the top', () => {
    const left = drum(44100), right = drum(44100).map((v) => 0.3 * v), pad = (x) => Float32Array.from({ length: x.length + 1024 }, (_, i) => x[i] || 0);
    const [a, b] = runBoth({ engine: 1, attack: 9, tail: 150 }, [pad(left), pad(right)]);
    for (let i = 4500; i < 20000; i += 7) expect(b[i]).toBeCloseTo(0.3 * a[i], 6);
    const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), own = peak(left), held = shaped({ attack: 9, top: 20 * Math.log10(own) }, left);
    expect(peak(shaped({ attack: 9 }, left))).toBeGreaterThan(2 * own);
    expect(peak(held)).toBeLessThan(1.05 * own);
    expect(gain(left, held, 44100, 0.1, 0.12)).toBeGreaterThan(1);
  });

  it('moves without a click and gets over a broken sample', () => {
    const x = signal(44100, 1, (t) => 0.4 * Math.min(1, t / 0.2) * sine(200, t)), steps = (y) => { let most = 0; for (let i = 22000; i < 43000; i++) most = Math.max(most, Math.abs(y[i + 1] - 2 * y[i] + y[i - 1])); return most; };
    for (const change of [{ attack: 12 }, { tail: 100 }, { ring: 0.8 }]) expect(steps(shaped({}, x, 44100, (i, params) => { if (i >= 22016) for (const [key, v] of Object.entries(change)) params[key][0] = v; }))).toBeLessThan(1.05 * steps(x));
    const broken = drum(44100);
    broken.set([NaN, Infinity], 5000);
    expect(shaped({ attack: 6, tail: 100, ring: 0.5 }, broken).every(Number.isFinite)).toBe(true);
  });
});

describe('transient, sounds that are set by themselves', () => {
  const rate = 44100, common = { attack: 0, tail: 0, ring: 0, mix: 1, output: 0, top: 24 }, late = latencyOf(rate), sampleAt = (t) => Math.round(t * rate);
  const recording = (hz, level, falls) => signal(rate, 0.8, (t) => level * Math.exp(-t / falls) * hz.reduce((sum, f) => sum + sine(f, t), 0));
  const KICK = recording([60, 1500], 0.4, 0.12), SNARE = recording([400, 2500, 8000], 0.2, 0.1), HAT = recording([7000, 9500], 0.1, 0.04), kit = [KICK, SNARE, HAT];
  /** hits: [[seconds, sound]]; own: settings per sound; told: whether the notes are */
  const play = (hits, own, { told = true, shift = 0, base = {} } = {}) => {
    const x = new Float32Array(rate + 1024);
    for (const [t, sound] of hits) kit[sound].forEach((v, i) => { if (sampleAt(t) + i < rate) x[sampleAt(t) + i] += v; });
    const shaper = new Shaper(rate), y = new Float32Array(x.length);
    shaper.know(kit.map((sound, id) => ({ id, ends: null, levels: levelsOf([sound], rate), attack: 0, tail: 0, ring: 0, ...own[id] })));
    for (let i = 0; i + 128 <= x.length; i += 128) {
      if (told) for (const [t, sound] of hits) { const at = sampleAt(t + shift); if (at >= i && at < i + 128) shaper.note(sound, 0, at - i); }
      shaper.process([x.subarray(i, i + 128)], [y.subarray(i, i + 128)], { ...common, ...base });
    }
    return [x.subarray(0, rate), y.subarray(late, late + rate)];
  };
  const change = ([x, y], t, from = 0, to = 0.01) => gain(x, y, rate, t + from, t + to);

  it('push only the sound that was asked for', () => {
    const own = { 1: { attack: 6, tail: 0.08 } }, all = play([[0.05, 0], [0.25, 2], [0.4, 1], [0.8, 0]], own);
    expect(change(all, 0.4)).toBeGreaterThan(5);
    expect(change(play([[0.4, 1]], own), 0.4, 0.1, 0.15)).toBeLessThan(-25);
    for (const t of [0.05, 0.25, 0.8]) for (const [from, to] of [[0, 0.01], [0.02, 0.1]]) expect(Math.abs(change(all, t, from, to)), `${t}`).toBeLessThan(0.3);
  });

  it('share a moment by what each of them is of it', () => {
    const together = play([[0.1, 0], [0.1, 2]], { 2: { attack: 9 } }), low = (s) => { let a = 0, b = 0, sum = 0; for (let i = 0; i < sampleAt(0.15); i++) { a += 0.02 * (s[i] - a); b += 0.02 * (a - b); sum += b * b; } return sum; };
    expect(Math.abs(10 * Math.log10(low(together[1]) / low(together[0])))).toBeLessThan(0.3); // nothing of a hi-hat is down there
    // A snare that is closed does not take the hi-hat with it
    const over = play([[0.1, 1], [0.25, 2]], { 1: { tail: 0.05 } });
    expect(change(over, 0.25, 0, 0.03)).toBeGreaterThan(-2);
  });

  it('fall back to the settings of the channel where no note is known, and stay quiet when it is told late', () => {
    expect(change(play([[0.3, 1]], { 1: { attack: 9 } }, { told: false }), 0.3)).toBeCloseTo(0, 1);
    expect(change(play([[0.3, 1]], { 1: { attack: 9 } }, { told: false, base: { attack: 6 } }), 0.3)).toBeGreaterThan(5);
    expect(change(play([[0.3, 1]], { 1: { attack: 6 } }, { shift: 0.003 }), 0.3)).toBeGreaterThan(2);
    const steps = ([, y]) => { let most = 0; for (let i = 1; i < y.length - 1; i++) most = Math.max(most, Math.abs(y[i + 1] - 2 * y[i] + y[i - 1])); return most; };
    for (const shift of [-0.02, 0.01, 0.05, 0.2]) expect(steps(play([[0.3, 1]], { 1: { attack: 6, tail: 0.1 } }, { shift }))).toBeLessThan(2.1 * steps(play([[0.3, 1]], {})));
  });

  it('go with the channel where they have no setting of their own, also while the song moves it', () => {
    const shaper = new Shaper(rate), x = new Float32Array(rate), y = new Float32Array(rate);
    for (const t of [0.1, 0.6]) kit[1].forEach((v, i) => { if (sampleAt(t) + i < rate) x[sampleAt(t) + i] += v; });
    shaper.know([{ id: 'a', ends: null, levels: levelsOf([kit[1]], rate), follows: true }], false);
    for (let i = 0; i + 128 <= rate; i += 128) {
      for (const t of [0.1, 0.6]) if (sampleAt(t) >= i && sampleAt(t) < i + 128) shaper.note(0, 0, sampleAt(t) - i);
      shaper.process([x.subarray(i, i + 128)], [y.subarray(i, i + 128)], { ...common, attack: i < rate * 0.4 ? 0 : 6 });
    }
    const heard = [x.subarray(0, rate - late), y.subarray(late)];
    expect(change(heard, 0.1)).toBeCloseTo(0, 1);
    expect(change(heard, 0.6)).toBeGreaterThan(5);
  });

  it('a long bass that begins softer does not hit a second time', () => {
    const x = signal(rate, 1, (t) => (t < 0.1 ? 0 : 0.5 * Math.exp((0.1 - t) / 1.5) * sine(55, t - 0.1))), padded = Float32Array.from({ length: x.length + 1024 }, (_, i) => x[i] || 0), y = run({ engine: 1, attack: -12 }, padded).subarray(late, late + x.length);
    expect(change([x, y], 0.1, 0, 0.02)).toBeLessThan(-7);
    expect(change([x, y], 0.1, 0.08, 0.1) - change([x, y], 0.1, 0.02, 0.04)).toBeLessThan(3);
  });
});

describe('Efektsiz, for listening only', () => {
  const rate = 44100, x = signal(rate, 1, (t) => (t % 0.25 < 0.1 ? 0.3 * sine(440, t) * Math.exp(-(t % 0.25) * 20) : 0)), late = latencyOf(rate);
  const listen = (settings, when) => { globalThis.sampleRate = rate; const node = new Processor(), params = Object.fromEntries(Processor.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]])), y = new Float32Array(x.length); for (let i = 0; i < x.length; i += 128) { when(i, node); node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], params); } return y; };
  const same = (a, b, wait, from, to) => { let most = 0; for (let i = from; i < to; i++) most = Math.max(most, Math.abs(a[i] - b[i - wait])); return most; };

  it.each([[1, late], [0, 0]])('gives the sound as it came in, as late as engine %i is, and goes back to it', (engine, wait) => {
    const settings = { engine, attack: 9 }, made = run(settings, x), second = rate, half = 128 * 172;
    const y = listen(settings, (i, node) => { if (i === 0) node.receive({ type: 'before', on: true, gain: 1 }); if (i === half) node.receive({ type: 'before', on: false }); });
    expect(same(y, x, wait, 2000, half)).toBeLessThan(1e-6);
    expect(same(y, made, 0, half + 1000, second)).toBeLessThan(1e-6);
    const loud = listen(settings, (i, node) => { if (i === 0) node.receive({ type: 'before', on: true, gain: 2 }); });
    expect(same(loud, x.map((v) => 2 * v), wait, 2000, second)).toBeLessThan(1e-6);
  });
  it('is nothing where nobody asked for it', () => {
    for (const engine of [0, 1]) expect(listen({ engine, attack: 6 }, () => {})).toEqual(run({ engine, attack: 6 }, x));
  });
});
