import { describe, expect, it } from 'vitest';
import * as page from '@/lib/audio/effects/pedalboard/pedals';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { GUITAR_RIGS, riggedInstrument } from '@/config/guitarRigs';
import { pedalboardPresets } from '@/config/presets/pedalboardPresets';
import * as engine from '../../public/worklets/pedalboard/params.js';
import { Board, LATENCY } from '../../public/worklets/pedalboard/board.js';

const RATE = 44100;
const EMPTY = { ...page.defaultSettings, ...page.placesOf([]) };
const sine = (hz, level, seconds) => Float32Array.from({ length: Math.round(seconds * RATE / 128) * 128 }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / RATE));

/** @param settings the settings, or what they are at a second */
function play(x, settings, { bpm = 120, beats = 0 } = {}) {
  const board = new Board(RATE), out = [new Float32Array(x.length), new Float32Array(x.length)], perSample = bpm / 60 / RATE;
  for (let i = 0; i < x.length; i += 128) {
    const values = typeof settings === 'function' ? settings(i / RATE) : settings, part = x.subarray(i, i + 128);
    board.process([part, part], out.map((c) => c.subarray(i, i + 128)), values, { beats: beats + i * perSample, perSample, bpm });
  }
  return out;
}
const rms = (x, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));
const jump = (x) => { let most = 0; for (let i = 6000; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return most; };

describe('Pedalboard', () => {
  it('has the same pedals and knobs on the page and in the engine', () => {
    expect(page.KINDS).toEqual(engine.KINDS);
    expect(page.PARAMS).toEqual(engine.PARAMS);
  });

  it('tells its latency, and keeps it whatever stands on the board', () => {
    expect(EffectFactory.getLatencySamples('Pedalboard', {})).toBe(LATENCY);
    const hit = new Float32Array(128 * 20);
    hit[500] = 0.5;
    const all = page.placesOf(page.KINDS), off = Object.fromEntries(page.KINDS.map((kind) => [`${kind}On`, 0]));
    for (const settings of [EMPTY, { ...EMPTY, ...all, ...off }]) {
      const [out] = play(hit, settings);
      expect(out[500 + LATENCY]).toBeCloseTo(0.5, 6);
      expect(rms(out)).toBeCloseTo(rms(hit), 6);
    }
  });

  it('wires the pedals in the order of their places', () => {
    const x = sine(220, 0.3, 0.5), one = play(x, { ...EMPTY, ...page.placesOf(['dist', 'trem']) }), other = play(x, { ...EMPTY, ...page.placesOf(['trem', 'dist']) });
    // Before the distortion the tremolo is flattened, behind it it is heard in full
    const swing = (out) => { const parts = Array.from({ length: 40 }, (_, i) => rms(out, 6000 + i * 256, 6256 + i * 256)); return Math.max(...parts) / Math.min(...parts); };
    expect(swing(one[0])).toBeGreaterThan(swing(other[0]) * 1.3);
  });

  it('changes the order and steps on a pedal without a click', () => {
    const x = sine(220, 0.3, 1.5), base = { ...EMPTY, ...page.placesOf(['drive', 'amp', 'delay', 'reverb']), ampVoice: 0 };
    const quiet = Math.max(jump(play(x, base)[0]), 0.002);
    expect(jump(play(x, (t) => (t % 0.5 < 0.25 ? base : { ...base, ...page.placesOf(['amp', 'drive', 'delay', 'reverb']) }))[0])).toBeLessThan(quiet * 8);
    expect(jump(play(x, (t) => ({ ...base, driveOn: t % 0.5 < 0.25 ? 1 : 0, reverbOn: t % 0.4 < 0.2 ? 1 : 0 }))[0])).toBeLessThan(quiet * 8);
  });

  it('keeps about one loudness while the gain is turned up', () => {
    const x = sine(196, 0.2, 0.6);
    for (const kind of ['drive', 'dist', 'fuzz']) {
      const levels = [0, 0.25, 0.5, 0.75, 1].map((gain) => 20 * Math.log10(rms(play(x, { ...EMPTY, [`${kind}At`]: 1, [`${kind}Gain`]: gain })[0], 8000)));
      expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(6);
    }
  });

  it('lets a tail ring after the foot, and ends in silence', () => {
    const x = new Float32Array(Math.round(8 * RATE / 128) * 128);
    x.set(sine(330, 0.4, 0.5));
    const [out] = play(x, (t) => ({ ...EMPTY, reverbAt: 1, reverbMix: 0.5, reverbOn: t < 0.5 ? 1 : 0 }));
    expect(rms(out, 0.55 * RATE, 0.8 * RATE)).toBeGreaterThan(0.002);
    expect(rms(out, 7 * RATE)).toBeLessThan(1e-5);
  });

  it('puts the tremolo and the repeats on the beat', () => {
    const [trem] = play(sine(1000, 0.3, 2), { ...EMPTY, tremAt: 1, tremNote: 0, tremDepth: 1 });
    expect(rms(trem, 0.98 * RATE, 1.02 * RATE)).toBeGreaterThan(rms(trem, 0.73 * RATE, 0.77 * RATE) * 5);
    const hit = new Float32Array(128 * 400);
    hit.set(sine(500, 0.5, 0.02), 0);
    const [echo] = play(hit, { ...EMPTY, delayAt: 1, delayOn: 1, delayNote: 2, delayMix: 1 });
    expect(rms(echo, 0.25 * RATE + LATENCY, 0.27 * RATE + LATENCY)).toBeGreaterThan(20 * rms(echo, 0.15 * RATE, 0.24 * RATE));
  });

  it('puts a pedal from the box where a guitarist would', () => {
    expect(page.added(['drive', 'amp', 'reverb'], 'wah')).toEqual(['wah', 'drive', 'amp', 'reverb']);
    expect(page.added(['drive', 'amp', 'reverb'], 'delay')).toEqual(['drive', 'amp', 'delay', 'reverb']);
    const order = page.moved(['drive', 'amp', 'reverb'], 'reverb', 0);
    expect(page.orderOf({ ...page.defaultSettings, ...page.placesOf(order) })).toEqual(['reverb', 'drive', 'amp']);
  });

  it('has only settings it knows in its presets and guitars, each within its range', () => {
    const range = new Map(page.PARAMS.map(([name, , low, high]) => [name, [low, high]]));
    for (const settings of [...pedalboardPresets.map((x) => x.settings), ...GUITAR_RIGS.map((x) => x.effects[0][1])]) {
      for (const [name, value] of Object.entries(settings)) {
        expect(range.has(name), name).toBe(true);
        expect(value).toBeGreaterThanOrEqual(range.get(name)[0]);
        expect(value).toBeLessThanOrEqual(range.get(name)[1]);
      }
    }
    for (const rig of GUITAR_RIGS) expect(riggedInstrument(rig).multiSamples.length).toBeGreaterThan(5);
  });
});
