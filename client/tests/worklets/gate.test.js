import { expect, it } from 'vitest';
import { Gate, expanded } from '../../public/worklets/gate/gate.js';

const BASE = { expand: false, threshold: -30, hysteresis: 4, ratio: 2, range: 80, attack: 0.5, hold: 40, release: 100, lookahead: 0, low: 20, high: 20000, hear: false };
const db = (x) => 20 * Math.log10(x);
const tone = (rate, seconds, hz, level, from = 0, to = seconds) => Float32Array.from({ length: 128 * Math.floor((rate * seconds) / 128) }, (_, i) => (i / rate >= from && i / rate < to ? 10 ** (level / 20) * Math.sin((2 * Math.PI * hz * i) / rate) : 0));
const add = (...xs) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
function run(x, rate, settings, key = null) {
  const gate = new Gate(rate), out = new Float32Array(x.length), says = [];
  for (let i = 0; i < x.length; i += 128) {
    gate.process([x.subarray(i, i + 128)], key && key.map((k) => k.subarray(i, i + 128)), [out.subarray(i, i + 128)], { ...BASE, ...settings });
    says.push(gate.report());
  }
  return { out, says, gate };
}
const loudest = (x, rate, from, to) => { let top = 0; for (let i = Math.round(from * rate); i < to * rate; i++) top = Math.max(top, Math.abs(x[i])); return top; };

it.each([44100, 48000, 96000])('passes what is above the line sample for sample and keeps the rest out at %i Hz', (rate) => {
  const x = tone(rate, 1, 200, -12, 0, 0.5), quiet = tone(rate, 1, 900, -50), { out } = run(add(x, quiet), rate);
  const whole = add(x, quiet), a = Math.round(0.05 * rate), b = Math.round(0.45 * rate);
  expect(out.subarray(a, b)).toEqual(whole.subarray(a, b));
  expect(loudest(out, rate, 0.7, 0.99)).toBe(0); // the most range there is means silence
});

it('takes as much as Range says and no more', () => {
  const { out } = run(tone(48000, 1, 900, -50), 48000, { range: 20 });
  expect(db(loudest(out, 48000, 0.5, 0.9))).toBeCloseTo(-70, 1);
});

it.each([30, 41, 55, 110])('does not flutter on a bass of %i Hz that barely passes the line, with the shortest hold', (hz) => {
  const { says } = run(tone(48000, 1, hz, -29), 48000, { hold: 0, hysteresis: 0 });
  expect(says.slice(20).every((s) => s.open && s.taken === 0)).toBe(true);
});

it('closes once and not at every turn when a sound hovers around the line', () => {
  const rate = 48000, x = tone(rate, 2, 300, -30).map((v, i) => v * 10 ** ((2.5 * Math.sin((2 * Math.PI * 7 * i) / rate)) / 20));
  const turns = (settings) => run(x, rate, { hold: 0, ...settings }).says.filter((s, i, all) => i && s.open !== all[i - 1].open).length;
  expect(turns({ hysteresis: 0 })).toBeGreaterThan(10);
  expect(turns({ hysteresis: 6 })).toBeLessThanOrEqual(1);
});

it('holds and lets go as long as it says', () => {
  const rate = 48000, x = add(tone(rate, 1, 1000, -10, 0, 0.3), tone(rate, 1, 1000, -60, 0.3)), { out } = run(x, rate, { hold: 100, release: 200, range: 40 });
  const taken = (t) => db(loudest(x, rate, t, t + 0.002)) - db(loudest(out, rate, t, t + 0.002));
  expect(taken(0.395)).toBeCloseTo(0, 1);
  expect(taken(0.5)).toBeCloseTo(20, 0); // half of the release, half of the dB
  expect(taken(0.65)).toBeCloseTo(40, 1);
});

it('keeps the first instant of a hit when it may look ahead, and is late by just that', () => {
  const rate = 48000, x = tone(rate, 0.5, 2000, -6, 0.2), late = Math.round(0.002 * rate), at = Math.round(0.2 * rate);
  const cut = run(x, rate, { attack: 1, lookahead: 0 }).out, kept = run(x, rate, { attack: 1, lookahead: 2 }).out;
  const first = (out, from) => { let e = 0; for (let i = from; i < from + 24; i++) e += out[i] ** 2; return e; };
  expect(first(cut, at) / first(x, at)).toBeLessThan(0.25);
  expect(first(kept, at + late) / first(x, at)).toBeCloseTo(1, 5);
});

it('opens for another channel, stays shut while that one is silent and does not care for its own sound', () => {
  const rate = 48000, pad = tone(rate, 1, 220, -12), kick = tone(rate, 1, 60, -6, 0.4, 0.5), { out } = run(pad, rate, { release: 50 }, [kick]);
  expect(loudest(out, rate, 0, 0.39)).toBe(0);
  expect(db(loudest(out, rate, 0.42, 0.5))).toBeCloseTo(-12, 1);
  expect(loudest(out, rate, 0.7, 0.99)).toBe(0);
  expect(loudest(run(pad, rate, {}, []).out, rate, 0, 0.99)).toBe(0); // a key without a sound hands over no channels
});

it('can listen to the top only, so that a kick in the microphone of a hat does not open it', () => {
  const rate = 48000, kick = tone(rate, 1, 60, -6, 0.1, 0.3), hat = tone(rate, 1, 8000, -20, 0.6, 0.7), { out } = run(add(kick, hat), rate, { low: 2000, release: 30, hold: 5 });
  expect(loudest(out, rate, 0.1, 0.5)).toBe(0);
  expect(loudest(out, rate, 0.62, 0.69) / loudest(hat, rate, 0.62, 0.69)).toBeCloseTo(1, 3);
});

it('expands by its ratio below the line and leaves alone what is above', () => {
  const at = (level, settings = {}) => db(loudest(run(tone(48000, 1, 500, level), 48000, { expand: true, hold: 0, ...settings }).out, 48000, 0.6, 0.95)) - level;
  expect(at(-20)).toBeCloseTo(0, 2);
  expect(at(-40)).toBeCloseTo(-10, 1); // 10 under, 2:1
  expect(at(-40, { ratio: 3 })).toBeCloseTo(-20, 1);
  expect(at(-60, { range: 12 })).toBeCloseTo(-12, 1);
  expect(expanded(0, 2, 80)).toBeCloseTo(0.75, 5); // the knee
});

it('does not swell in at the start of a song and gets over a broken sample', () => {
  const x = tone(48000, 0.5, 300, -60); x[2000] = NaN;
  const { out } = run(x, 48000, { low: 100 });
  expect(out.every((v) => v === 0)).toBe(true);
});
