import { expect, it } from 'vitest';
import { Multiband, pressed } from '../../public/worklets/multiband/bands.js';

const RATE = 48000;
const band = (settings) => ({ on: true, threshold: -24, ratio: 1, attack: 10, release: 100, gain: 0, ...settings });
const BASE = { count: 4, cuts: [150, 1000, 6000], knee: 0, wet: 1, output: 0, hear: -1 };
const db = (x) => 20 * Math.log10(x);
const tone = (rate, seconds, hz, level, from = 0, to = seconds) => Float32Array.from({ length: 128 * Math.floor((rate * seconds) / 128) }, (_, i) => (i / rate >= from && i / rate < to ? 10 ** (level / 20) * Math.sin((2 * Math.PI * hz * i) / rate) : 0));
const add = (...xs) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
function run(channels, settings = {}, bands = [{}, {}, {}, {}], rate = RATE, each) {
  const press = new Multiband(rate), out = channels.map((x) => new Float32Array(x.length)), s = { ...BASE, ...settings, bands: bands.map(band) };
  for (let i = 0; i < channels[0].length; i += 128) { each?.(i, s); press.process(channels.map((x) => x.subarray(i, i + 128)), out.map((x) => x.subarray(i, i + 128)), s); }
  return { out, press };
}
/** Level of one frequency over the last half second, in dB */
function level(x, hz, rate = RATE, from = Math.round(x.length - rate / 2), length = Math.round(rate / 2)) {
  let re = 0, im = 0, sum = 0;
  for (let i = 0; i < length; i++) { const w = 1 - Math.cos((2 * Math.PI * i) / length), a = (2 * Math.PI * hz * i) / rate; re += w * x[from + i] * Math.cos(a); im += w * x[from + i] * Math.sin(a); sum += w; }
  return db((2 * Math.hypot(re, im)) / sum);
}

it.each([[2, 44100], [3, 48000], [4, 44100], [4, 96000]])('adds up to the sound that came in, %i parts at %i Hz', (count, rate) => {
  const hz = [31, 80, 150, 151, 400, 1000, 2500, 6000, 12000, 18000], x = add(...hz.map((f) => tone(rate, 1.5, f, -30)));
  for (const wet of [1, 0.5, 0]) {
    const { out } = run([x], { count, wet }, undefined, rate);
    for (const f of [31, 80, 400, 1000, 2500, 6000, 12000, 18000]) expect(Math.abs(level(out[0], f, rate) - level(x, f, rate)), `${f} Hz, mix ${wet}`).toBeLessThan(0.02);
  }
});

it('presses by ratio what is above the line, and nothing below', () => {
  const at = (hz, loud, settings, part) => { const x = tone(RATE, 1.5, hz, loud), { out, press } = run([x], {}, Array(4).fill(settings)); return part === undefined ? level(out[0], hz) - level(x, hz) : press.bands[part].taken; };
  for (const [part, hz] of [50, 400, 2400, 13000].entries()) {
    expect(Math.abs(at(hz, -14, { ratio: 4 }, part) - 7.5), `${hz} Hz`).toBeLessThan(0.4); // 10 over, 4:1; a tone in the middle of a narrow part loses a little to both slopes
    expect(at(hz, -14, { ratio: 4 })).toBeLessThan(-6.5); // a little comes through the slope of the parts beside it
    expect(Math.abs(at(hz, -30, { ratio: 4 }))).toBeLessThan(0.02);
  }
  expect(pressed(0, 2, 8)).toBeCloseTo(0.5, 5);
  expect(pressed(-4, 2, 8)).toBe(0);
});

it('leaves the other parts alone when one is pressed: the kick does not pull the voice down', () => {
  const kick = tone(RATE, 1.5, 55, -6), voice = tone(RATE, 1.5, 2000, -30), { out } = run([add(kick, voice)], {}, [{ ratio: 6 }, {}, { ratio: 6 }, {}]);
  expect(level(out[0], 55) - level(kick, 55)).toBeLessThan(-13);
  expect(Math.abs(level(out[0], 2000) - level(voice, 2000))).toBeLessThan(0.05);
});

it('grips and lets go in the time it says: nine tenths of the way', () => {
  const x = add(tone(RATE, 2, 3000, -30), tone(RATE, 2, 3000, -4, 0.5, 1)), said = [];
  const press = new Multiband(RATE), s = { ...BASE, bands: [{}, {}, { ratio: 20, attack: 50, release: 200 }, {}].map(band) };
  for (let i = 0; i < x.length; i += 128) { press.process([x.subarray(i, i + 128)], [new Float32Array(128)], s); said.push(press.bands[2].taken); }
  const taken = (t) => said[Math.round((t * RATE) / 128)], most = taken(0.95);
  expect(most).toBeGreaterThan(18);
  expect(taken(0.55) / most).toBeCloseTo(0.9, 1);
  expect(taken(1.2) / most).toBeCloseTo(0.1, 1);
});

it('does not roughen a bass', () => {
  for (const hz of [40, 55, 90]) {
    const { out } = run([tone(RATE, 2, hz, -10)], {}, [{ ratio: 3, attack: 10, release: 100 }, {}, {}, {}]), first = level(out[0], hz);
    const rest = [2, 3, 4, 5].reduce((s, k) => s + 10 ** (level(out[0], hz * k) / 10), 0);
    expect(10 * Math.log10(rest) - first, `${hz} Hz`).toBeLessThan(-46); // 0.5 %
  }
});

it('keeps the picture between the speakers', () => {
  const left = tone(RATE, 1.5, 400, -8), { out } = run([left, left.map((v) => v * 0.25)], {}, Array(4).fill({ ratio: 5 }));
  expect(level(out[0], 400) - level(out[1], 400)).toBeCloseTo(db(4), 3);
});

it('moves a cut, a gain and the number of parts without a click', () => {
  const x = tone(RATE, 1.5, 300, -12), step = (y, from, to) => { let most = 0; for (let i = from + 2; i < to; i++) most = Math.max(most, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2])); return most; };
  const calm = step(run([x]).out[0], 30000, 60000);
  const moved = (change) => step(run([x], {}, undefined, RATE, (i, s) => { if (i === 128 * 300) change(s); }).out[0], 30000, 60000);
  expect(moved((s) => { s.cuts = [450, 1000, 6000]; })).toBeLessThan(calm * 2);
  expect(moved((s) => { s.bands[1].gain = 12; })).toBeLessThan(calm * 4.5); // four times as loud
  expect(moved((s) => { s.count = 2; })).toBeLessThan(calm * 3);
});

it('lets one part be heard, leaves a part that is off alone, and gets over a broken sample', () => {
  const x = add(tone(RATE, 1.5, 60, -12), tone(RATE, 1.5, 3000, -12)), { out } = run([x], { hear: 0 });
  expect(level(out[0], 3000)).toBeLessThan(-70);
  expect(level(out[0], 60)).toBeCloseTo(-12, 0);
  const off = run([x], {}, [{ on: false, ratio: 8, gain: 6 }, {}, {}, {}]).out[0];
  expect(level(off, 60)).toBeCloseTo(level(x, 60), 1);
  const broken = x.slice(); broken[5000] = NaN; broken[5001] = Infinity;
  expect(run([broken]).out[0].every(Number.isFinite)).toBe(true);
});
