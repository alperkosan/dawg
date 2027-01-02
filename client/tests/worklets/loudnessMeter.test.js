import { beforeAll, describe, expect, it, vi } from 'vitest';
import { LoudnessMeter } from '../../public/worklets/meter/loudness.js';
import { kFilters } from '@/lib/audio/dsp/kWeighting';

const RATE = 48000;
/** Tones of 1 kHz one after another: [seconds, dBFS]. null is silence. */
function tones(parts, rate = RATE) {
  const x = new Float32Array(Math.round(parts.reduce((sum, [s]) => sum + s, 0) * rate)); let at = 0;
  for (const [seconds, level] of parts) { const end = Math.min(x.length, at + Math.round(seconds * rate)); if (level !== null) for (let i = at; i < end; i++) x[i] = 10 ** (level / 20) * Math.sin((2 * Math.PI * 1000 * i) / rate); at = end; }
  return x;
}
const measured = (x, rate = RATE) => { const meter = new LoudnessMeter(rate); meter.push(x); return meter.read(); };
const near = (value, wanted, off = 0.1) => { expect(value).toBeGreaterThanOrEqual(wanted - off - 1e-9); expect(value).toBeLessThanOrEqual(wanted + off + 1e-9); };
const twenty = Array.from({ length: 20 }, (_, i) => i);

// The numbers are those of the tables "Minimum requirements test signals". 6 to 8 need surround sound or the recordings of the EBU.
describe('EBU Tech 3341', () => {
  it.each([[1, -23], [2, -33]])('%i: a steady tone at %f', (_, level) => {
    const { momentary, shortTerm, integrated } = measured(tones([[20, level]]));
    [momentary, shortTerm, integrated].forEach((v) => near(v, level));
  });
  it.each([
    [3, [[10, -36], [60, -23], [10, -36]]], [4, [[10, -72], [10, -36], [60, -23], [10, -36], [10, -72]]], [5, [[20, -26], [20.1, -20], [20, -26]]],
  ])('%i: integrated leaves out what is far below the rest', (_, parts) => near(measured(tones(parts)).integrated, -23));
  it('9: short-term holds still while the level jumps', () => {
    const x = tones(Array.from({ length: 5 }, () => [[1.34, -20], [1.66, -30]]).flat()), meter = new LoudnessMeter(RATE);
    for (let i = 0; i + 480 <= x.length; i += 480) { meter.push(x.subarray(i, i + 480)); if (i > 3.1 * RATE) near(meter.shortTerm, -23); }
  });
  it('10 and 13: no place in time is missed', () => {
    for (const i of twenty) { near(measured(tones([[i * 0.15, null], [3, -23], [1, null]])).maxShortTerm, -23); near(measured(tones([[i * 0.02, null], [0.4, -23], [1, null]])).maxMomentary, -23); }
  });
  it('11: the highest short-term of a running meter', () => {
    const meter = new LoudnessMeter(RATE);
    for (const i of twenty) { meter.push(tones([[i * 0.15, null], [3, -38 + i], [3 - i * 0.15, null]])); near(meter.maxS, -38 + i); }
  });
  it('12: momentary holds still while the level jumps', () => {
    const x = tones(Array.from({ length: 25 }, () => [[0.18, -20], [0.22, -30]]).flat()), meter = new LoudnessMeter(RATE);
    for (let i = 0; i + 480 <= x.length; i += 480) { meter.push(x.subarray(i, i + 480)); if (i > 1.1 * RATE) near(meter.momentary, -23); }
  });
  it('14: the highest momentary of a running meter', () => {
    const meter = new LoudnessMeter(RATE);
    for (const i of twenty) { meter.push(tones([[i * 0.02, null], [0.4, -38 + i], [0.4 - i * 0.02, null]])); near(meter.maxM, -38 + i); }
  });
  it.each([[15, 4, 0.5, 0, -6], [16, 4, 0.5, 45, -6], [17, 6, 0.5, 60, -6], [18, 8, 0.5, 67.5, -6], [19, 4, 1.41, 45, 3]])('%i: a top between the samples', (_, part, size, degrees, wanted) => {
    const n = RATE / 2, fade = 0.01 * RATE, x = Float32Array.from({ length: n }, (_, i) => size * Math.min(1, i / fade, (n - 1 - i) / fade) * Math.sin((2 * Math.PI * i) / part + (degrees * Math.PI) / 180));
    const { truePeak } = measured(x); expect(truePeak).toBeGreaterThan(wanted - 0.4); expect(truePeak).toBeLessThan(wanted + 0.2);
  });
  it('20 to 23: one loud period, wherever the samples fall', () => {
    const fast = 4 * RATE, n = fast / 4, loud = 16, y = new Float64Array(n); // fs/6 is 24 samples long at 4 fs, fs/4 is 16
    const start = 24 * 200; for (let i = 0; i < n; i++) { const fade = Math.min(1, i / 1920, (n - 1 - i) / 1920); y[i] = i >= start && i < start + loud ? Math.sin((2 * Math.PI * (i - start)) / 16) : fade * 0.5 * Math.sin((2 * Math.PI * (i < start ? i : i - start - loud)) / 24); }
    const reach = 256, taps = Array.from({ length: 2 * reach + 1 }, (_, i) => { const t = (i - reach) / 4, w = (Math.PI * (i - reach)) / reach; return (t ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w)) / 4; });
    for (const offset of [0, 1, 2, 3]) {
      const x = Float32Array.from({ length: n / 4 }, (_, i) => taps.reduce((sum, tap, k) => sum + tap * (y[4 * i + offset + k - reach] || 0), 0));
      const { truePeak } = measured(x); expect(truePeak, `offset ${offset}`).toBeGreaterThan(-0.4); expect(truePeak, `offset ${offset}`).toBeLessThan(0.2);
    }
  });
});

describe('EBU Tech 3342', () => {
  it.each([[1, [-20, -30], 10], [2, [-20, -15], 5], [3, [-40, -20], 20], [4, [-50, -35, -20, -35, -50], 15]])('%i: loudness range', (_, levels, wanted) => near(measured(tones(levels.map((level) => [20, level]))).range, wanted, 1));
});

describe('the meter', () => {
  it('weighs like the rest of the studio, at every rate', () => {
    for (const rate of [44100, 48000, 96000]) { const [shelf, pass] = kFilters(rate); new LoudnessMeter(rate).weights.forEach((v, i) => expect(v).toBeCloseTo([...shelf, pass[3], pass[4]][i], 12)); near(measured(tones([[4, -18]], rate), rate).integrated, -18); }
  });
  it('gives the hits their room: a tone has 3 dB, clicks have much more', () => {
    near(measured(tones([[5, -20]])).plr, 0, 0.2); // a sine is counted on both sides, which makes up for its 3 dB
    const clicks = tones([[6, -40]]).map((v, i) => (i % 24000 < 40 ? 0.9 : v)); expect(measured(clicks).psr).toBeGreaterThan(18);
  });
  it('says nothing about silence and survives a reset', () => {
    const meter = new LoudnessMeter(RATE); meter.push(new Float32Array(RATE)); expect(meter.read().integrated).toBe(-Infinity); expect(meter.read().range).toBe(0);
    meter.push(tones([[4, -10]])); meter.reset(); meter.push(tones([[4, -30]])); near(meter.read().integrated, -30); near(meter.read().truePeak, -30);
  });
});

describe('the plugin', () => {
  let Meter, sent;
  beforeAll(async () => { vi.stubGlobal('sampleRate', RATE); vi.stubGlobal('currentFrame', 0); vi.stubGlobal('AudioWorkletProcessor', class { port = { postMessage: (m) => sent.push(m) }; }); vi.stubGlobal('registerProcessor', (_, c) => { Meter = c; }); await import('../../public/worklets/effects/meter-processor.js'); });
  const run = (node, x, y = x, key = null) => { const out = [new Float32Array(x.length), new Float32Array(x.length)]; for (let i = 0; i + 128 <= x.length; i += 128) { globalThis.currentFrame = i; const o = [new Float32Array(128), new Float32Array(128)]; node.process([[x.subarray(i, i + 128), y.subarray(i, i + 128)], key ? [key.subarray(i, i + 128)] : []], [o]); o.forEach((v, s) => out[s].set(v, i)); } return out; };

  it.each(['Spectrum', 'Loudness'])('%s lets the sound through bit for bit', (effectType) => {
    sent = []; const node = new Meter({ processorOptions: { effectType } }), x = tones([[0.2, -6]]).map((v, i) => v + 1e-9 * i), y = x.map((v) => -v * 0.3); node.port.onmessage({ data: { type: 'watch', on: true } });
    const out = run(node, x, y), end = x.length - (x.length % 128); expect(out[0].subarray(0, end)).toEqual(x.subarray(0, end)); expect(out[1].subarray(0, end)).toEqual(y.subarray(0, end));
  });
  it('shows every sample once and in order, and nothing while nobody looks', () => {
    sent = []; const node = new Meter({ processorOptions: { effectType: 'Scope' } }), x = Float32Array.from({ length: 12800 }, (_, i) => i / 12800), key = x.map((v) => -v);
    run(node, x); expect(sent).toEqual([]);
    node.port.onmessage({ data: { type: 'watch', on: true } }); run(node, x, x, key);
    const got = []; let frame = 0; for (const m of sent) { expect(m.type).toBe('sound'); expect(m.frame).toBe(frame); expect(m.sides).toBe(4); frame += m.used; got.push(...m.data.subarray(0, m.used)); expect(m.data[3 * 1024 + 5]).toBe(-m.data[5]); }
    expect(Float32Array.from(got)).toEqual(x.subarray(0, got.length)); expect(got.length).toBeGreaterThan(12800 - 1025);
  });
  it('measures loudness while its window is closed', () => {
    sent = []; const node = new Meter({ processorOptions: { effectType: 'Loudness' } }); run(node, tones([[4, -23]])); expect(sent).toEqual([]);
    node.port.onmessage({ data: { type: 'watch', on: true } }); run(node, tones([[0.2, -23]]));
    expect(sent[0].type).toBe('history'); expect(sent[0].values.length).toBeGreaterThan(6); near(sent.find((m) => m.type === 'loudness').integrated, -23);
  });
});
