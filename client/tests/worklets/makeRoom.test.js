import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, Room, backLine, pulled, render } from '../../public/worklets/make-room/room.js';
import { atBest, findHits, listen, lows, pushes, solve } from '../../public/worklets/make-room/solve.js';
import { retune } from '../../public/worklets/make-room/align.js';
import { kindOf } from '../../public/worklets/make-room/kind.js';
import { endSearch, forget, judge, measure, rank, search, song } from '../../public/worklets/make-room/work.js';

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

  it('hears a kick in front of the effects of its channel, and still turns the bass to how it leaves them', () => {
    // An all-pass at 60 Hz stands for an equaliser: the kick meets the bass turned, and nothing in the key shows it
    const { b, k: ear } = held(), w = (2 * Math.PI * 60) / SR, s = Math.sin(w), c = Math.cos(w), k = new Float32Array(N);
    for (let i = 0, u = 0, v = 0; i < N; i++) { const y = ((1 - s) * ear[i]) / (1 + s) + u; u = (-2 * c * ear[i]) / (1 + s) + (2 * c * y) / (1 + s) + v; v = ear[i] - ((1 - s) * y) / (1 + s); k[i] = y; }
    const a = listen([b], [k], SR, ear), found = solve(a), after = (known, apart) => pushes(a, lows(render([b], [ear], { ...found.settings, depth: 0, align: 1, apart }, SR, { known }).out[0], SR)).eaten;
    expect(pushes(a, a.B).eaten).toBeGreaterThan(0.2);
    expect(found.known.every((hit) => hit.t)).toBe(true);
    expect(after(found.known, 1)).toBe(0);
    expect(after(solve(listen([b], [ear], SR)).known, 1)).toBeGreaterThan(0); // the ear alone would turn it the wrong way
    // What it is not taught it leaves alone, instead of learning the wrong thing
    const room = new Room(SR);
    room.process([b], [ear], [new Float32Array(N)], { ...found.settings, apart: 1 }, N);
    expect(room.align.past).toEqual([]);
    expect(retune(found.known, SR, 44100)[0].t).toHaveLength(retune(found.known, SR, 44100)[0].k.length);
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

describe('in a song', () => {
  /** Two kicks a little apart in pitch whose tails go on for long. */
  const ringing = (at, hz, gain) => { const y = new Float32Array(N); at.forEach((from) => { for (let i = 0; from + i < N; i++) { const t = i / SR; const p = 2 * Math.PI * (hz * t + 4 * (1 - Math.exp(-t / 0.02))); y[from + i] += gain * Math.exp(-t / 0.2) * (Math.sin(p) + 0.3 * Math.sin(3 * p) + 0.3 * Math.sin(5 * p)); } }); return y; };
  it('hears two kicks on one beat as one hit, though their tails beat against each other', () => {
    const at = every(0.6), a = ringing(at, 45, 0.4), b = ringing(at, 49, 0.38), both = a.map((v, i) => v + b[i]);
    expect(findHits(both, SR).list).toHaveLength(at.length);
    // A softer second hit soon after is still one
    const soft = kick(at.flatMap((x) => [x, x + Math.round(0.12 * SR)])).map((v, i) => (at.some((x) => i >= x + 0.12 * SR && i < x + 0.5 * SR) ? 0.6 * v : v));
    expect(findHits(soft, SR).list).toHaveLength(2 * at.length);
  });

  const eaten = () => { const at = every(0.45), k = kick(at, { ring: 0.12 }), b = bass(0.35, 52); return { at, k, b, found: solve(listen([b], [k], SR)) }; };
  it('knows its hits again wherever in the block they fall, and at another sample rate', () => {
    const { k, b } = eaten(), a = listen([b], [k], SR), s = { ...DEFAULTS, hit: a.level, align: 1 }, room = new Room(SR), out = [new Float32Array(128)];
    for (let i = 0; i + 128 <= N; i += 128) room.process([b.subarray(i, i + 128)], [k.subarray(i, i + 128)], out, s, 128);
    const { past } = room.align, turnsAt = (shift, known) => { const move = (x) => { const y = new Float32Array(N); y.set(x.subarray(0, N - shift), shift); return y; }; return render([move(b)], [move(k)], s, SR, { known }).turns.map(([, turn]) => turn); };
    const first = turnsAt(0, past);
    expect(first.some((turn) => turn > 0)).toBe(true);
    for (const shift of [5, 11, 17, 23]) expect(turnsAt(shift, past)).toEqual(first);
    const there = retune(past, SR, 44100), back = retune(there, 44100, SR);
    expect(there[1].b.length).not.toBe(past[1].b.length);
    for (const name of ['b', 'k']) { let e = 0, p = 0; past[2][name].forEach((v, i) => { if (i < 5 || i > past[2][name].length - 5) return; e += (v - back[2][name][i]) ** 2; p += v * v; }); expect(e / p).toBeLessThan(1e-3); }
  });

  it('does not forget what it was taught, and learns only what is new', () => {
    const { k, b } = eaten(), a = listen([b], [k], SR), s = { ...DEFAULTS, hit: a.level, align: 1 }, room = new Room(SR), out = [new Float32Array(128)];
    const run = () => { for (let i = 0; i + 128 <= N; i += 128) room.process([b.subarray(i, i + 128)], [k.subarray(i, i + 128)], out, s, 128); };
    run();
    const taught = room.align.past;
    room.know(taught);
    room.align.past = [];
    room.reset();
    run();
    expect(room.align.taught).toHaveLength(taught.length);
    expect(room.align.past).toHaveLength(0);
  });

  it('counts the fader behind the bass when it weighs a turn, and nowhere else', () => {
    const { k, b, found } = eaten(), quiet = b.map((v) => v / 4), s = { ...found.settings, depth: 6, align: 0 };
    const one = render([quiet], [k], { ...s, level: 4 }, SR).out[0], other = render([quiet], [k], { ...s, level: 1 }, SR).out[0];
    expect(one).toEqual(other);
  });

  it('tells a kick from an 808 and from a snare by ear', () => {
    const shot = (f) => Float32Array.from({ length: SR }, (_, i) => f(i / SR));
    expect(kindOf(shot((t) => Math.sin(2 * Math.PI * (50 * t + 2 * (1 - Math.exp(-t / 0.015)))) * Math.exp(-t / 0.08)), SR).kind).toBe('kick');
    expect(kindOf(shot((t) => Math.sin(2 * Math.PI * 45 * t) * Math.exp(-t / 0.7)), SR).kind).toBe('long');
    let r = 1; const noise = () => ((r = (r * 48271) % 2147483647) / 2147483647) * 2 - 1;
    expect(kindOf(shot((t) => (0.4 * Math.sin(2 * Math.PI * 190 * t) + 0.6 * noise()) * Math.exp(-t / 0.08)), SR).kind).toBeNull();
    expect(kindOf(new Float32Array(SR), SR).kind).toBeNull();
  });

  it('measures the song and a part of it with the same result', () => {
    const { k, b } = eaten(), told = song({ id: 'x', rate: SR, bass: b, kick: k }), { settings } = told.found, whole = measure({ id: 'x', settings }), from = Math.round(1.05 * SR), part = measure({ id: 'x', settings, from, to: N });
    expect(told.hits.length).toBe(whole.hits.length);
    expect(whole.gain).toBeGreaterThan(0.5);
    const last = whole.hits.length - 2, there = part.list.indexOf(last);
    expect(part.hits[there].over).toBeCloseTo(whole.hits[last].over, 0);
    expect(part.lines[there].bass).toHaveLength(720);
    // A second kick over the same bass needs the bass only once
    const other = song({ id: 'y', rate: SR, kick: k.map((v) => 0.8 * v), like: 'x' });
    expect(other.hits.length).toBe(told.hits.length);
    forget({ id: 'x' });
    expect(measure({ id: 'x', settings })).toBeNull();
    forget({ id: 'y' });
  });

  it('takes a short road in the solver that equals the effect to the last bit', () => {
    const at = every(0.31).concat(every(0.31).map((x) => x + Math.round(0.09 * SR))).sort((a, b) => a - b), k = kick(at.filter((x) => x < N)), b = bass(0.4, 61);
    for (const [depth, back] of [[12, 0.12], [3.5, 0.22], [0, 0.1], [18, 0.07]]) {
      const s = { ...DEFAULTS, depth, back, top: 131, hit: -7.3 };
      expect(pulled(b, backLine(k, s, SR), s, SR)).toEqual(render([b], [k], s, SR).out[0]);
    }
  });

  it('never says of a kick that it cannot suit when it can', () => {
    for (const [loud, ring, hz] of [[0.1, 0.05, 55], [0.2, 0.09, 48], [0.35, 0.09, 62], [0.5, 0.05, 44], [0.3, 0.3, 55]]) {
      const heard = listen([bass(loud, hz)], [kick(every(0.42), { ring })], SR);
      expect(atBest(heard)).toBeGreaterThanOrEqual(solve(heard).facts.cleanNow ?? 0);
    }
  });

  it('tries other kicks where the old one hits, as loud as it was', () => {
    const at = every(0.5), own = kick(at), b = bass(0.3), one = (o) => kick([0], o).slice(0, SR), shots = [{ id: 'same', x: one() }, { id: 'none', x: new Float32Array(SR) }];
    expect(search({ id: 's', rate: SR, bass: b, own, ownShot: one(), rest: null, shots }).hits).toBe(at.length);
    const [same] = rank({ id: 's', kicks: ['same', 'none'] });
    expect(same.gain).toBeCloseTo(1, 1);
    expect(judge({ id: 's', kick: 'none', least: 0.8 })).toBe(0);
    const own2 = solve(listen([b], [own], SR)).facts.cleanNow;
    expect(judge({ id: 's', kick: 'same', least: 0 })).toBeCloseTo(own2, 1);
    endSearch({ id: 's' });
    expect(() => judge({ id: 's', kick: 'same', least: 0 })).toThrow();
  });
});

it('takes a kick that plays on the channel of the bass out of it, and puts it back untouched', async () => {
  let Processor;
  vi.stubGlobal('AudioWorkletProcessor', class { constructor() { this.port = { postMessage() {} }; } });
  vi.stubGlobal('registerProcessor', (_, made) => { Processor = made; });
  vi.stubGlobal('sampleRate', SR);
  vi.stubGlobal('currentTime', 0);
  await import('../../public/worklets/effects/make-room-processor.js');
  const k = kick(every(0.5)), b = bass(), settings = p({ depth: 9, level: 0.5 }), run = (inputs) => {
    const node = new Processor({ processorOptions: { settings } }), y = new Float32Array(N);
    for (let i = 0; i + 128 <= N; i += 128) { const out = [new Float32Array(128), new Float32Array(128)]; node.process(inputs.map((x) => (x ? [x.subarray(i, i + 128), x.subarray(i, i + 128)] : [])), [out], { depth: [9] }); y.set(out[0], i); }
    return y;
  };
  const both = run([b.map((v, i) => v + k[i]), null, k]), apart = run([b, k.map((v) => v * 0.5), null]);
  const most = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  expect(most(both.map((v, i) => v - k[i] - apart[i]))).toBeLessThan(1e-6);
  expect(most(apart.map((v, i) => v - b[i]))).toBeGreaterThan(0.05);
  vi.unstubAllGlobals();
});
