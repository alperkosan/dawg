// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { averageOf } from '@/lib/audio/effects/bugu/levels';
import { levelsFor, shares } from '@/lib/audio/effects/bugu/mix';
import { read, slowed } from '@/lib/audio/effects/bugu/reading';
import { SOUNDS, resolve } from '@/lib/audio/effects/bugu/sounds';

const RATE = 48000, BPM = 120, BEAT = (RATE * 60) / BPM, BLOCK = 128;
let Bugu, chain, measure, work;
vi.setConfig({ testTimeout: 60000 });

beforeAll(async () => {
  Object.assign(globalThis, { sampleRate: RATE, currentTime: 0, currentFrame: 0 });
  globalThis.AudioWorkletProcessor = class { port = { postMessage: vi.fn() }; };
  globalThis.registerProcessor = (name, cls) => { if (name === 'bugu-processor') Bugu = cls; };
  await import('../../public/worklets/effects/bugu-processor.js');
  [chain, measure, work] = await Promise.all(['chain', 'measure', 'work'].map((name) => import(`../../public/worklets/bugu/${name}.js`)));
});

// Four chords in four bars, with a rest before the third and a run at the end
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const notes = [
  ...CHORDS.flatMap((c, bar) => c.map((m) => ({ t: bar * 4, d: bar === 1 ? 2 : 3, m, s: 0.8 }))),
  ...[0, 1, 2, 3].map((i) => ({ t: 14 + i / 2, d: 0.5, m: 67 + i * 2, s: 0.7 })),
];
const BEATS = 16;

/** The melody as a plucked sound; `level` moves the whole channel. */
const played = new Map();
function melody(seconds, { level = 0.12, loop = BEATS, list = notes } = {}) {
  const name = `${seconds}|${level}`;
  if (played.has(name)) return played.get(name).map((ch) => ch.slice());
  const x = [new Float32Array(Math.ceil((seconds * RATE) / BLOCK) * BLOCK), null], turns = Math.ceil((x[0].length / BEAT) / loop);
  for (let turn = 0; turn < turns; turn++) for (const n of list) {
    const from = Math.round((turn * loop + n.t) * BEAT), hz = 440 * 2 ** ((n.m - 69) / 12), length = Math.round((n.d * BEAT) + 0.08 * RATE);
    for (let i = 0; i < length && from + i < x[0].length; i++) {
      const t = i / RATE, env = Math.min(1, i / 60) * Math.exp(-t * 2.2) * Math.min(1, (length - i) / (0.08 * RATE));
      x[0][from + i] += level * n.s * env * (Math.sin(2 * Math.PI * hz * t) + 0.4 * Math.sin(4 * Math.PI * hz * t) + 0.2 * Math.sin(6 * Math.PI * hz * t));
    }
  }
  x[1] = x[0].slice();
  played.set(name, x);
  return x.map((ch) => ch.slice());
}

const said = read(notes, BPM, BEATS);
const prepared = new Map();
/** What BuguEffect hands to the processor for this melody. */
function kit(id, { settings = {}, x = melody(8), wiped = [], bpm = BPM, level } = {}) {
  const S = resolve({ sound: id, ...settings }), key = JSON.stringify([S.key, S.distance, bpm, level]), { slow } = S.recipe.motion;
  const move = (list) => list.map((b) => (slow ? slowed(b, slow) : b)).filter((b) => b !== null);
  if (!prepared.has(key)) {
    const fit = work.fit({ x, rate: RATE, bpm, recipe: S.recipe, mix: shares(S), strokes: move(said.strokes), chords: move(said.chords) }), levels = levelsFor(S, fit);
    const phrases = said.phrases.map((beat) => ({ id: `p${beat}`, x: x.map((ch) => ch.slice(Math.round(beat * BEAT), Math.round(beat * BEAT) + 0.75 * RATE)) })).filter((p) => p.x[0].length);
    prepared.set(key, { fit, levels, swells: work.swells({ phrases, recipe: S.recipe, rate: RATE, bpm, input: levels.input }).map(({ id: name, swell }) => [name, swell]) });
  }
  const { levels, swells, fit } = prepared.get(key);
  return {
    S, fit, sound: { key: S.key, id: S.id, family: `${S.id}|${S.take}`, recipe: S.recipe }, levels, swells,
    score: { strokes: move(said.strokes), chords: move(said.chords), breaths: said.phrases.map((b) => ({ beat: slow ? slowed(b, slow) : b, id: `p${b}` })).filter((b) => b.beat !== null), wiped },
  };
}
const clock = (beats = 0, time = 0, end = BEATS, bpm = BPM) => ({ beats, time, bpm, start: 0, end });
const make = (bugu) => { Object.assign(globalThis, { sampleRate: RATE, currentTime: 0, currentFrame: 0 }); return new Bugu({ processorOptions: { bugu } }); };

/** `act`: { [second]: (node) => .. } */
function run(node, x, act = {}, wet = 1) {
  const n = x[0].length, y = [new Float32Array(n), new Float32Array(n)], todo = Object.entries(act).map(([s, f]) => [Number(s) * RATE, f]).sort((a, b) => a[0] - b[0]);
  for (let at = 0; at < n; at += BLOCK) {
    globalThis.currentFrame = at;
    globalThis.currentTime = at / RATE;
    while (todo.length && todo[0][0] <= at) todo.shift()[1](node);
    node.process([x.map((ch) => ch.subarray(at, at + BLOCK))], [y.map((ch) => ch.subarray(at, at + BLOCK))], { wet: [wet] });
  }
  return y;
}
const tell = (data) => (node) => node.port.onmessage({ data });
const peakAt = (y, from, to) => { let top = 0, at = from; for (let i = Math.max(0, from); i < to; i++) { const v = Math.abs(y[0][i]) + Math.abs(y[1][i]); if (v > top) { top = v; at = i; } } return { top, at }; };
const rms = (y, from, to) => { let s = 0; for (let i = from; i < to; i++) s += y[0][i] ** 2 + y[1][i] ** 2; return Math.sqrt(s / (to - from)); };
/** Only the breath is let through. */
const breathOnly = (k) => ({ ...k, levels: { ...k.levels, gains: k.levels.gains.map((g, i) => (i === 4 ? 1 : 0)) } });

describe('Buğu, the processor', () => {
  it('reports its latency, and a wiped sound is exactly the input', () => {
    for (const rate of [44100, 48000, 96000]) expect(EffectFactory.getLatencySamples('Bugu', {}, rate)).toBe(chain.latencyOf(rate));
    const late = chain.latencyOf(RATE), x = melody(3), node = make({ ready: true, ...kit('frost', { wiped: [[0, 16]] }), clock: clock() }), y = run(node, x);
    let worst = 0;
    for (let i = late * 3; i < x[0].length; i++) worst = Math.max(worst, Math.abs(y[0][i] - x[0][i - late]));
    expect(worst).toBeLessThan(1e-6);
  });

  it.each(SOUNDS.map((s) => s.id))('%s is as loud as what came in, whatever the level of the channel and the distance, and stays so on one speaker', (id) => {
    for (const [level, distance] of [[0.12, undefined], [0.012, 0.95]]) {
      const x = melody(16, { level }), k = kit(id, { x: melody(8, { level }), level: `${level}`, settings: distance === undefined ? {} : { mine: { [id]: { distance } } } });
      const y = run(make({ ready: true, ...k, clock: clock() }), x);
      expect(Math.abs(measure.lufs(y.map((c) => c.slice(8 * RATE)), RATE) - measure.lufs(x.map((c) => c.slice(8 * RATE)), RATE))).toBeLessThan(1.05);
      const one = y[0].map((v, i) => (v + y[1][i]) / Math.SQRT2);
      expect(20 * Math.log10(rms(y, RATE, 16 * RATE) / rms([one, new Float32Array(one.length)], RATE, 16 * RATE))).toBeLessThan(3.2);
    }
  });

  it.each(['street', 'snow', 'sleep', 'pillow'])('%s breathes towards the first note of a phrase and is gone with it, through the loop', (id) => {
    const k = kit(id), late = chain.latencyOf(RATE), node = make({ ready: true, ...breathOnly(k), clock: clock() }), y = run(node, melody(18));
    let heard = 0;
    for (let turn = 0; turn < 3; turn++) for (const { beat } of k.score.breaths) {
      const note = Math.round((turn * BEATS + beat) * BEAT) + late;
      if (note < BEAT || note > y[0].length - RATE) continue;
      const { top, at } = peakAt(y, note - 0.3 * RATE, note + 0.2 * RATE);
      expect(top).toBeGreaterThan(1e-4);
      expect(note - at).toBeGreaterThan(0);
      expect(note - at).toBeLessThan(0.005 * RATE);
      expect(peakAt(y, note, note + 0.1 * RATE).top).toBeLessThan(1e-9);
      heard++;
    }
    expect(heard).toBeGreaterThan(k.score.breaths.length);
  });

  it('breathes on the note after a jump and at another tempo, and not at all when the note has gone', () => {
    const k = breathOnly(kit('street')), late = chain.latencyOf(RATE);
    // The song jumps to beat 7 at 1.5 s: the next phrase begins at beat 8, half a second later
    let y = run(make({ ready: true, ...k, clock: clock() }), melody(4), { 1.5: tell({ type: 'clock', clock: clock(7, 1.5) }) });
    let note = Math.round(2 * RATE) + late;
    expect(k.score.breaths.some((b) => b.beat === 8)).toBe(true);
    expect(note - peakAt(y, note - 0.2 * RATE, note + 0.2 * RATE).at).toBeLessThan(0.005 * RATE);
    expect(y[0].slice(note, note + 4000).every((v) => Math.abs(v) < 1e-9)).toBe(true);
    // 90 BPM from the start: the processor places it by the clock, not by its own idea of the tempo
    y = run(make({ ready: true, ...k, clock: clock(0, 0, BEATS, 90) }), melody(8));
    note = Math.round((8 * RATE * 60) / 90) + late;
    expect(note - peakAt(y, note - 0.2 * RATE, note + 0.2 * RATE).at).toBeLessThan(0.005 * RATE);
    // The phrase is deleted while its breath is already under way
    y = run(make({ ready: true, ...k, clock: clock() }), melody(6), { 3.9: tell({ type: 'score', score: { ...k.score, breaths: k.score.breaths.filter((b) => b.beat !== 8) } }) });
    expect(peakAt(y, 3.95 * RATE, 4.1 * RATE).top).toBeLessThan(1e-6);
    // The song stops
    y = run(make({ ready: true, ...k, clock: clock() }), melody(6), { 3.9: tell({ type: 'clock', clock: null }) });
    expect(peakAt(y, 3.95 * RATE, 6 * RATE).top).toBeLessThan(1e-6);
  });

  it('carries over what goes on under it', () => {
    for (const id of ['street', 'ferry', 'frost']) {
      const k = kit(id), late = chain.latencyOf(RATE), x = melody(9), all = run(make({ ready: true, ...k, clock: clock() }), x);
      const mute = { ...k.levels, gains: k.levels.gains.map((g, i) => (i === 4 ? 0 : g)) }, rest = run(make({ ready: true, ...k, levels: mute, clock: clock() }), x), note = 4 * RATE + late;
      expect(20 * Math.log10(rms(all.map((c, ch) => c.map((v, i) => v - rest[ch][i])), note - 0.15 * RATE, note) / rms(rest, note - 0.15 * RATE, note))).toBeGreaterThan(-3);
    }
  });

  it('wipes a bar from its first note on, and brings the mist back after it', () => {
    const late = chain.latencyOf(RATE), x = melody(8), y = run(make({ ready: true, ...kit('sleep', { wiped: [[4, 8]] }), clock: clock() }), x);
    let worst = 0, other = 0;
    for (let i = 4 * BEAT + late; i < 8 * BEAT; i++) worst = Math.max(worst, Math.abs(y[0][i] - x[0][i - late]));
    for (let i = 9 * BEAT; i < 11 * BEAT; i++) other = Math.max(other, Math.abs(y[0][i] - x[0][i - late]));
    expect(worst).toBeLessThan(1e-6);
    expect(other).toBeGreaterThan(0.01);
  });

  it('goes through all twelve sounds, all versions and distances without a click or a hole', () => {
    // A steady tone: anything abrupt stands out of its second difference. The crackle of the old sampler alone reaches 0.06
    const x = [Float32Array.from({ length: 1500 * BLOCK * 3 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 220 * i) / RATE)), null];
    x[1] = x[0];
    const strange = (y, from) => { let top = 0; for (let i = from; i < y[0].length; i++) top = Math.max(top, Math.abs(y[0][i] - 2 * y[0][i - 1] + y[0][i - 2])); return top; };
    const act = {};
    let at = 0.4;
    for (let k = 0; k < 60; k++) {
      const sound = SOUNDS[(k * 5) % 12].id, S = resolve({ sound, mine: { [sound]: { take: k % 4, distance: (k * 7 % 10) / 10 } } });
      act[at] = tell({ type: 'sound', sound: { key: S.key, id: sound, family: `${sound}|${S.take}`, recipe: S.recipe }, levels: levelsFor(S, { loudness: -17, ...averageOf(S) }) });
      at += k % 3 ? 0.03 + (k % 7) * 0.02 : 0.45;
    }
    const y = run(make({ ready: true, ...(({ sound, levels }) => ({ sound, levels }))(kit('street')) }), x, act);
    expect(strange(y, RATE / 4)).toBeLessThan(0.02);
    for (let i = RATE / 2; i + 960 < y[0].length; i += 960) expect(rms(y, i, i + 960)).toBeGreaterThan(0.004);
  });

  it('moves a value of the same sound without starting it again', () => {
    const k = kit('street'), node = make({ ready: true, ...k, clock: clock() }), prepare = vi.spyOn(chain.Chain.prototype, 'prepare');
    const warmer = resolve({ sound: 'street', mine: { street: { edits: { colour: { far: 1500, heat: 0.6 } } } } });
    run(node, melody(2), { 1: tell({ type: 'sound', sound: { ...k.sound, key: warmer.key, recipe: warmer.recipe }, levels: k.levels }) });
    expect(prepare).not.toHaveBeenCalled();
    expect(node.slots.find((s) => s.on).chain.units.farTop.values.cutoff[0]).toBeLessThan(2600);
    prepare.mockRestore();
  });

  it('starts half speed in the middle of its turn with what has just been played', () => {
    const k = kit('street'), slow = kit('sleep'), y = run(make({ ready: true, ...k, clock: clock() }), melody(8), { 5: tell({ type: 'sound', sound: slow.sound, levels: slow.levels, score: slow.score }) });
    for (let t = 5.2; t < 6; t += 0.1) expect(rms(y, Math.round(t * RATE), Math.round((t + 0.1) * RATE))).toBeGreaterThan(0.003);
  });

  it('renders the same file twice, and live the same as in the file', () => {
    for (const id of ['smoke', 'ferry']) {
      const k = kit(id), x = melody(9), file = run(make({ ready: true, ...k, clock: clock(0, 0, null) }), x), again = run(make({ ready: true, ...k, clock: clock(0, 0, null) }), x);
      expect(again[0].every((v, i) => v === file[0][i])).toBe(true);
      // Live the node has been there for a while when the song starts, in the middle of a block, and gets its things as messages
      const wait = 0.7 * RATE + 37, late = [0, 1].map((c) => { const z = new Float32Array(Math.ceil((x[c].length + wait) / BLOCK) * BLOCK); z.set(x[c], wait); return z; });
      const { score, swells, ...first } = k, act = { 0.2: tell({ type: 'score', score }), 0.65: tell({ type: 'clock', clock: clock(0, wait / RATE) }) };
      act[0.3] = (node) => swells.forEach(([name, swell]) => tell({ type: 'swell', sound: k.sound.key, id: name, swell })(node));
      const live = run(make({ sound: first.sound, levels: first.levels }), late, act);
      const parts = [];
      for (let i = RATE; i + 4800 < 7.5 * RATE; i += 4800) parts.push(Math.abs(20 * Math.log10((rms(live.map((c) => c.subarray(wait)), i, i + 4800) + 1e-4) / (rms(file, i, i + 4800) + 1e-4))));
      expect(parts.sort((a, b) => a - b)[parts.length >> 1]).toBeLessThan(0.6);
      expect(parts.at(-1)).toBeLessThan(3);
    }
  });

  it('falls silent on stop, sleeps in silence and wakes for a breath', () => {
    const k = kit('snow'), x = melody(4), long = x.map((c) => { const z = new Float32Array(30 * RATE); z.set(c); return z; });
    const y = run(make({ ready: true, ...k, clock: clock() }), x, { 3: tell({ type: 'reset' }) });
    expect(rms(y, Math.round(2.8 * RATE), 3 * RATE)).toBeGreaterThan(0.001);
    const quiet = make({ ready: true, ...k }), z = run(quiet, long), seen = vi.spyOn(chain.Chain.prototype, 'run');
    expect(z[0].slice(29 * RATE).every((v) => Math.abs(v) < 1e-5)).toBe(true);
    const nothing = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    quiet.process([nothing], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], { wet: [1] });
    expect(seen).not.toHaveBeenCalled();
    globalThis.currentFrame = 40 * RATE;
    globalThis.currentTime = 40;
    tell({ type: 'clock', clock: clock(7.3, 40) })(quiet);
    for (let i = 0; i < 80; i++) { quiet.process([nothing], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], { wet: [1] }); globalThis.currentFrame += BLOCK; globalThis.currentTime = globalThis.currentFrame / RATE; }
    expect(seen).toHaveBeenCalled();
    seen.mockRestore();
  });

  it('ends when it is taken out, and only then', () => {
    const node = make({ ready: true, ...kit('street') }), block = () => [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    expect(node.process([block()], [block()], { wet: [1] })).toBe(true);
    tell({ type: 'remove' })(node);
    expect(node.process([block()], [block()], { wet: [1] })).toBe(false);
  });

  it('finds the strokes itself when a key is played without a song', () => {
    const node = make({ ready: true, ...(({ sound, levels }) => ({ sound, levels }))(kit('street')) }), spy = vi.spyOn(chain.Chain.prototype, 'run');
    run(node, melody(7));
    const strokes = spy.mock.calls.flatMap(([, events], i) => events.strokes.length ? [i] : []);
    spy.mockRestore();
    expect(strokes.length).toBe(0); // the lists are used again every block
    expect(node.shot).toBeGreaterThanOrEqual(4);
    expect(node.shot).toBeLessThanOrEqual(9);
  });

  it('measures the same melody the same way, also as the first work of a fresh worker', () => {
    const S = resolve({ sound: 'ferry' }), ask = () => work.fit({ x: melody(8), rate: RATE, bpm: BPM, recipe: S.recipe, mix: shares(S), strokes: said.strokes, chords: said.chords });
    delete globalThis.currentTime;
    const first = ask();
    expect(first.pairs.every(Number.isFinite)).toBe(true);
    globalThis.currentTime = 77.7;
    expect(ask()).toEqual(first);
  });

  it('survives a broken neighbour', () => {
    const x = melody(2);
    x[0][RATE] = NaN;
    x[1][RATE + 5] = Infinity;
    const y = run(make({ ready: true, ...kit('frost'), clock: clock() }), x);
    expect(y[0].every(Number.isFinite)).toBe(true);
    expect(rms(y, 1.5 * RATE, 2 * RATE)).toBeGreaterThan(0.001);
  });
});
