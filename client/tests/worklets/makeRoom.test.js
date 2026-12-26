import { describe, expect, it } from 'vitest';
import { DEFAULTS, Room, render } from '../../public/worklets/make-room/room.js';
import { listen, lows, pushes, solve } from '../../public/worklets/make-room/solve.js';

const SR = 48000, N = 3 * SR;
const every = (s, from = 0.2) => { const l = []; for (let t = from; t < 2.9; t += s) l.push(Math.round(t * SR)); return l; };
const kick = (at, { gain = 0.7, ring = 0.09 } = {}) => {
  const y = new Float32Array(N);
  at.forEach((from, k) => {
    let turn = 0;
    for (let i = 0; from + i < (at[k + 1] ?? N); i++) { const t = i / SR; turn += (2 * Math.PI * (48 + 180 * Math.exp(-t / 0.015))) / SR; y[from + i] = gain * Math.sin(turn) * Math.exp(-t / ring); }
  });
  return y;
};
const bass = (gain = 0.3, hz = 55) => Float32Array.from({ length: N }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / SR) + 0.2 * gain * Math.sin((2 * Math.PI * 9 * hz * i) / SR));
const p = (o) => ({ ...DEFAULTS, hit: -5, ...o });

describe('make room', () => {
  it('is the input, sample for sample, with no depth or no key', () => {
    const b = bass();
    expect(render([b], [kick(every(0.5))], p({ depth: 0 }), SR).out[0]).toEqual(b);
    expect(render([b], [new Float32Array(N)], p({ depth: 12 }), SR).out[0]).toEqual(b);
  });

  it('hears every hit of a fast roll once and is back between slower ones', () => {
    const at = every(60 / 140 / 8);
    expect(render([bass()], [kick(at)], p({ depth: 8 }), SR).hits).toHaveLength(at.length);
    const { trace } = render([bass()], [kick(every(0.35))], p({ depth: 8, back: 0.16 }), SR);
    expect(Math.max(...trace)).toBeGreaterThan(7.9);
    expect(trace[Math.round((0.2 + 0.3) * SR / 4)]).toBe(0);
  });

  it('gives the same samples whatever the block size', () => {
    const b = bass(), k = kick(every(0.4)), s = p({ depth: 9 }), room = new Room(SR), y = new Float32Array(N);
    for (let i = 0, n = 1; i < N; i += n, n = 1 + ((i * 7) % 300)) { const e = Math.min(N, i + n); room.process([b.subarray(i, e)], [k.subarray(i, e)], [y.subarray(i, e)], s, e - i); }
    expect(y).toEqual(render([b], [k], s, SR).out[0]);
  });

  it('leaves the bright side of the bass alone', () => {
    const b = bass(0.3, 55).map((v, i) => v - 0.3 * Math.sin((2 * Math.PI * 55 * i) / SR)), out = render([b], [kick(every(0.5))], p({ depth: 12, top: 120 }), SR).out[0];
    const power = (x) => 10 * Math.log10(x.reduce((t, v) => t + v * v, 0));
    expect(Math.abs(power(out) - power(b))).toBeLessThan(0.3);
  });

  // A held note meets every kick somewhere else in its wave, so some hits are eaten and some are lifted.
  const held = () => ({ b: bass(0.3, 55), k: kick(every(0.353), { ring: 0.12 }) });

  it('turns the bass so that no hit is eaten, once it knows the hits', () => {
    const { b, k } = held(), a = listen([b], [k], SR), before = pushes(a, a.B), found = solve(a);
    expect(before.eaten).toBeGreaterThan(0.2);
    expect(found.settings.align).toBe(1);
    const s = { ...found.settings, depth: 0 }, after = pushes(a, lows(render([b], [k], s, SR, { known: found.known }).out[0], SR));
    expect(after.eaten).toBe(0);
    expect(after.wobble).toBeLessThan(before.wobble - 1);
  });

  it('leaves a hit alone that it does not know', () => {
    const { b, k } = held(), at = every(0.353), out = render([b], [k], p({ align: 1 }), SR).out[0];
    expect(out.subarray(0, at[1])).toEqual(b.subarray(0, at[1]));
  });

  it('keeps the loudness of the bass between hits while it turns it', () => {
    const { b, k } = held(), known = solve(listen([b], [k], SR)).known, out = render([b], [k], p({ align: 1 }), SR, { known }).out[0];
    const power = (x, from) => { let t = 0; for (let i = from; i < from + (7 / 55) * SR; i++) t += x[i] * x[i]; return 10 * Math.log10(t); }; // seven whole waves
    for (const at of every(0.353).slice(0, -1)) expect(Math.abs(power(out, at + 0.1 * SR) - power(b, at + 0.1 * SR))).toBeLessThan(0.4);
  });

  it('makes no step in the sound when it turns', () => {
    const { b, k } = held(), known = solve(listen([b], [k], SR)).known, out = render([b], [k], p({ align: 1 }), SR, { known }).out[0];
    const edge = (x) => { let m = 0; for (let i = 2; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return m; };
    expect(edge(out)).toBeLessThan(1.6 * edge(b));
  });

  it.each([
    ['room', bass(), kick(every(0.5))], ['ring', bass(0.3), kick(every(0.7), { ring: 0.5 })], ['quiet', bass(0.03), kick(every(0.5))],
    ['silent', new Float32Array(N), kick(every(0.5))], ['alone', bass(), new Float32Array(N)], ['same', kick(every(0.5)).map((v) => v * 0.5), kick(every(0.5))],
    ['fades', bass(0.18, 55), kick(every(0.353))],
  ])('tells "%s" apart', (state, b, k) => {
    const a = solve(listen([b], [k], SR));
    expect(a.state).toBe(state);
    if (state === 'room') { expect(a.settings.depth).toBeGreaterThan(2); expect(a.facts.reached).toBeGreaterThan(5.5); }
    if (state === 'ring') expect(a.advice.shorten.length).toBeLessThan(0.6);
  });
});
