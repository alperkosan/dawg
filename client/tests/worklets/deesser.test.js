import { expect, it } from 'vitest';
import { DeEsser, limitOf } from '../../public/worklets/deesser/ess.js';
import { lineOf } from '../../src/components/plugins/deesser/line.js';

/** 1.5 s of a voice (a vowel, 180 Hz with its overtones) with an S of 120 ms in every half second */
function song(rate, { loud = 0.2, ess = 0.12 } = {}) {
  const n = Math.round(rate * 1.5), x = new Float32Array(n), isEss = new Uint8Array(n);
  let seed = 7, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate, at = t % 0.5;
    if (at > 0.36 && at < 0.48) {
      seed = (seed * 16807) % 2147483647;
      const noise = seed / 1073741824 - 1, high = noise - 2 * a + b; // the top of a noise
      b = a; a = noise;
      x[i] = high * 0.25 * (ess * loud / 0.2);
      isEss[i] = 1;
    } else if (at < 0.35) for (let k = 1; k < 20; k++) x[i] += (loud * Math.sin(2 * Math.PI * 180 * k * t)) / (k * k ** 0.5);
  }
  return { x, isEss };
}
function run(x, rate, settings, channels = [x, x]) {
  const ess = new DeEsser(rate), out = channels.map(() => new Float32Array(x.length));
  for (let i = 0; i + 128 <= x.length; i += 128) ess.process(channels.map((c) => c.subarray(i, i + 128)), out.map((c) => c.subarray(i, i + 128)), { freq: 5500, amount: 0.7, ...settings });
  return { out, ess };
}
/** dB between two sounds, over the samples `pick` names and after the first half second */
const change = (from, to, pick, rate) => {
  let a = 0, b = 0;
  for (let i = Math.round(rate / 2); i < from.length - 128; i++) if (pick(i)) { a += from[i] ** 2; b += to[i] ** 2; }
  return 10 * Math.log10(b / a);
};

it.each([44100, 48000, 96000])('turns the S down and leaves the vowel alone at %i Hz', (rate) => {
  const { x, isEss } = song(rate), { out } = run(x, rate);
  expect(change(x, out[0], (i) => isEss[i], rate)).toBeLessThan(-3);
  expect(Math.abs(change(x, out[0], (i) => !isEss[i], rate))).toBeLessThan(0.05);
});

it('does the same to a quiet voice', () => {
  const of = (loud) => { const { x, isEss } = song(48000, { loud }); return change(x, run(x, 48000).out[0], (i) => isEss[i], 48000); };
  expect(Math.abs(of(0.2) - of(0.05))).toBeLessThan(0.7);
});

it('takes more with a higher amount, and nothing at 0: sample for sample', () => {
  const { x, isEss } = song(48000), of = (amount) => change(x, run(x, 48000, { amount }).out[0], (i) => isEss[i], 48000);
  expect(of(0.9)).toBeLessThan(of(0.7) - 1);
  const { out } = run(x, 48000, { amount: 0 }), end = x.length - (x.length % 128);
  expect(out[0].subarray(0, end)).toEqual(x.subarray(0, end));
});

it('gives what it took when that is listened to: both together are the sound that came in', () => {
  const { x } = song(48000), kept = run(x, 48000).out[0], taken = run(x, 48000, { hear: true }).out[0];
  let off = 0;
  for (let i = 0; i < x.length - 128; i++) off = Math.max(off, Math.abs(kept[i] + taken[i] - x[i]));
  expect(off).toBeLessThan(1e-6);
});

it('turns both sides alike, so that an S does not wander', () => {
  const { x, isEss } = song(48000), right = x.map((s) => s * 0.3), { out } = run(x, 48000, {}, [x, right]);
  for (let i = 0; i < x.length - 128; i += 97) if (isEss[i]) expect(out[1][i]).toBeCloseTo(out[0][i] * 0.3, 5);
});

it('reports how far an S stood over the voice, and none in a vowel', () => {
  const { x } = song(48000), { ess } = run(x, 48000), said = ess.report();
  expect(said.over).toBeGreaterThan(limitOf(0.7));
  expect(said.taken).toBeGreaterThan(3);
  expect(ess.report()).toEqual({ level: 0, taken: 0, over: null });
});

it('goes on after a broken sample', () => {
  const { x } = song(48000);
  x[1000] = NaN; x[1001] = Infinity;
  expect(run(x, 48000).out[0].every(Number.isFinite)).toBe(true);
});

it('draws the line where the engine has its limit', () => {
  for (const amount of [0, 0.25, 0.7, 1]) { expect(lineOf.db(amount)).toBeCloseTo(limitOf(amount), 9); expect(lineOf.amount(limitOf(amount))).toBeCloseTo(amount, 9); }
});
