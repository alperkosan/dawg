import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EQCalculations } from '../../src/lib/audio/EQCalculations';
import { response } from '../../src/components/plugins/effects/MultiBandEQUI_V2';
import { findPeaks, noteName, pitchText } from '../../src/components/plugins/effects/eqScreen';
import { bandFreq, bandGains } from '../../src/features/mixer/stage/mixAnalysis';
import { bandSections, cutPeak, listenSections } from '../../public/worklets/eq-bands.js';
import { CASES, RATES, checksum, run as runOld } from './eqOldCases';
import old from './eqOld.json';

vi.mock('@/lib/core/ShortcutManager', () => ({}));
vi.mock('../../src/components/plugins/kit', async () => import('../../src/components/plugins/kit/units'));

let Processor;
beforeAll(async () => {
  vi.stubGlobal('AudioWorkletProcessor', class { constructor() { this.port = { sent: [], postMessage(m) { this.sent.push(m); } }; } });
  vi.stubGlobal('registerProcessor', (_, cls) => { Processor = cls; });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('../../public/worklets/effects/multiband-eq-processor-v2.js');
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const block = (n) => 128 * Math.ceil(n / 128);
const tone = (rate, hz, db, seconds = 1.5) => Float32Array.from({ length: block(rate * seconds) }, (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * i) / rate));
const sum = (...xs) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
const silence = (rate, seconds) => new Float32Array(block(rate * seconds));
const join = (a, b) => { const x = new Float32Array(a.length + b.length); x.set(a); x.set(b, a.length); return x; };

function make(rate, bands, options = {}) {
  vi.stubGlobal('sampleRate', rate);
  return new Processor({ processorOptions: { settings: { bands }, ...options } });
}
const send = (node, data) => node.port.onmessage({ data });

/** Runs channels (and a key, [] for a key input without channels) through a node in blocks of 128 */
function render(node, channels, { key = [], wet = 1, output = 1, each } = {}) {
  const length = channels[0].length;
  const out = channels.map(() => new Float32Array(length));
  for (let i = 0; i < length; i += 128) {
    each?.(i);
    const keyBlock = key.map((x) => x.subarray(i, i + 128));
    node.process([channels.map((x) => x.subarray(i, i + 128)), keyBlock], [out.map((x) => x.subarray(i, i + 128))], { wet: [wet], output: [output] });
  }
  return out;
}

/** Level of one frequency in dB over [from, from + length), by a DFT over whole periods */
function level(x, rate, hz, from, length) {
  let re = 0, im = 0;
  for (let i = from; i < from + length; i++) {
    const a = (2 * Math.PI * hz * i) / rate;
    re += x[i] * Math.cos(a);
    im -= x[i] * Math.sin(a);
  }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / length);
}
/** How much a frequency changed from input to output over the last half second */
const moved = (input, output, rate, hz, from = input.length - rate / 2, length = rate / 2) => level(output, rate, hz, from, length) - level(input, rate, hz, from, length);

/**
 * Frequency response of a node from its impulse response. A faint tone at Nyquist under it keeps the EQ from
 * taking the tail for silence (after 8 quiet blocks it stops computing) without touching the band below.
 */
function measure(rate, bands, length = 16384) {
  const impulse = Float32Array.from({ length }, (_, i) => (i ? (i % 2 ? -2e-6 : 2e-6) : 1));
  const [y] = render(make(rate, bands), [impulse]);
  return (hz) => {
    const w = (2 * Math.PI * hz) / rate;
    let re = 0, im = 0;
    for (let i = 0; i < y.length; i++) { re += y[i] * Math.cos(w * i); im -= y[i] * Math.sin(w * i); }
    return 20 * Math.log10(Math.hypot(re, im));
  };
}
const pointsAt = (rate, list) => list.map((hz) => {
  const w = (2 * Math.PI * hz) / rate;
  return { c1: Math.cos(w), s1: Math.sin(w), c2: Math.cos(2 * w), s2: Math.sin(2 * w) };
});

describe('settings saved before these fields', () => {
  it.each(RATES.flatMap((rate) => Object.keys(CASES).map((name) => [name, rate])))('%s at %i Hz sounds exactly as on origin/main', (name, rate) => {
    const expected = old[`${name}@${rate}`].checksum;
    // the node now has a key input; unconnected it has no channels
    expect(checksum(runOld(Processor, rate, name, { key: true }))).toBe(expected);
    expect(checksum(runOld(Processor, rate, name))).toBe(expected);
  });
});

describe.each(RATES)('key at %i Hz', (rate) => {
  const kick = { id: 'kick', type: 'peaking', frequency: 60, gain: 0, q: 2, active: true, dynamicEnabled: true, key: 'side', threshold: -30, ratio: 4, attack: 0.1, release: 500 };
  const bass = () => sum(tone(rate, 60, -12), tone(rate, 1000, -12));
  // The key at -6 dBFS is 24 dB over the threshold: 18 dB off at ratio 4, less the ripple of a 500 ms release
  const expected = -(-6.02 + 30) * 0.75;

  it('turns down only the clashing range while the key is loud', () => {
    const input = bass();
    for (const key of [[tone(rate, 60, -6)], [tone(rate, 60, -6), tone(rate, 60, -6)]]) {
      const node = make(rate, [kick], { keyed: true });
      const [out] = render(node, [input, input], { key });
      expect(Math.abs(moved(input, out, rate, 60) - expected)).toBeLessThan(0.5);
      expect(Math.abs(moved(input, out, rate, 1000))).toBeLessThan(0.1);
      const last = node.port.sent.filter((m) => m.type === 'dynamics').at(-1);
      expect(last.reduction.kick).toBeGreaterThan(17);
      expect(last.level.kick).toBeGreaterThan(-7);
      expect(last.key).toBe(true);
    }
  });

  it('leaves the band alone under a quiet key, a key without channels and no key at all', () => {
    const input = sum(tone(rate, 60, -6), tone(rate, 1000, -12));
    const quiet = render(make(rate, [kick], { keyed: true }), [input, input], { key: [tone(rate, 60, -60)] })[0];
    const empty = render(make(rate, [kick], { keyed: true }), [input, input], { key: [] })[0];
    const none = make(rate, [kick]);
    const unkeyed = render(none, [input, input], { key: [] })[0];
    const taken = make(rate, [kick], { keyed: true });
    send(taken, { type: 'sidechain', connected: false });
    // Not connected: it must not fall back to its own loud 60 Hz
    const away = render(taken, [input, input], { key: [] })[0];
    for (const out of [quiet, empty, unkeyed, away]) {
      expect(Math.abs(moved(input, out, rate, 60))).toBeLessThan(0.01);
      expect(Math.abs(moved(input, out, rate, 1000))).toBeLessThan(0.01);
    }
    const last = none.port.sent.filter((m) => m.type === 'dynamics').at(-1);
    expect(last).toMatchObject({ reduction: { kick: 0 }, key: false });
    expect(last.level.kick).toBeUndefined();
  });

  it('goes back to its setting when the key is taken away', () => {
    const input = bass();
    const node = make(rate, [kick], { keyed: true });
    const half = input.length / 2;
    const [out] = render(node, [input, input], { key: [tone(rate, 60, -6)], each: (i) => i === block(half) && send(node, { type: 'sidechain', connected: false }) });
    expect(Math.abs(moved(input, out, rate, 60))).toBeLessThan(0.01);
  });

  it('keeps hearing the key through a long silence of its own channel', () => {
    // A slow attack: a detector that lost the key meanwhile would need a good part of a second to duck again
    const slow = { ...kick, attack: 100 };
    const input = join(silence(rate, 4), tone(rate, 60, -12, 1));
    const node = make(rate, [slow], { keyed: true });
    const [out] = render(node, [input, input], { key: [tone(rate, 60, -6, 5.1)] });
    const from = block(rate * 4);
    // From the first moment it plays, 60 Hz is down as far as it is later on
    const first = moved(input, out, rate, 60, from, rate / 4);
    const later = moved(input, out, rate, 60, from + rate / 2, rate / 4);
    expect(later).toBeLessThan(-15);
    expect(Math.abs(first - later)).toBeLessThan(1);
  });
});

describe.each(RATES)('direction and range at %i Hz', (rate) => {
  const band = (extra) => ({ id: 'b', type: 'peaking', frequency: 1000, gain: 0, q: 1, active: true, dynamicEnabled: true, threshold: -30, ratio: 2, attack: 0.1, release: 500, ...extra });
  const input = tone(rate, 1000, -12);
  // -12 dBFS is 18 dB over the threshold: 9 dB at ratio 2
  const change = (extra) => moved(input, render(make(rate, [band(extra)]), [input, input])[0], rate, 1000);

  it('turns a band up when loud', () => {
    expect(Math.abs(change({ dynamicMode: 'up' }) - 9)).toBeLessThan(0.3);
    expect(Math.abs(change({}) + 9)).toBeLessThan(0.3);
  });

  it('keeps both directions within the range', () => {
    expect(Math.abs(change({ dynamicMode: 'up', range: 4 }) - 4)).toBeLessThan(0.05);
    expect(Math.abs(change({ dynamicMode: 'down', range: 4 }) + 4)).toBeLessThan(0.05);
    expect(Math.abs(change({ range: 0 }))).toBeLessThan(0.01);
  });

  it('posts a lifted band as a negative reduction', () => {
    const node = make(rate, [band({ dynamicMode: 'up' })]);
    render(node, [input, input]);
    const last = node.port.sent.filter((m) => m.type === 'dynamics').at(-1);
    expect(last.reduction.b).toBeLessThan(-8.5);
    expect(last.level.b).toBeCloseTo(-12, 0);
  });
});

describe.each([44100, 48000])('steep cuts at %i Hz', (rate) => {
  const grid = Array.from({ length: 61 }, (_, i) => 20 * 1000 ** (i / 60));
  it.each([[24, 'lowpass'], [48, 'lowpass'], [24, 'highpass'], [48, 'highpass']])('%i dB/oct %s is Butterworth and drawn as measured', (slope, type) => {
    const order = slope / 6;
    const cut = { id: 'c', type, frequency: 1000, gain: 0, q: 0.71, slope, active: true };
    const db = measure(rate, [cut]);
    const octave = type === 'lowpass' ? 2000 : 500;
    expect(Math.abs(db(octave) + 10 * Math.log10(1 + 4 ** order))).toBeLessThan(1);
    expect(Math.abs(db(1000) + 3.01)).toBeLessThan(0.1);
    for (const q of [0.71, 0.4, 2]) {
      const bands = [{ ...cut, q }, { id: 'p', type: 'peaking', frequency: 3000, gain: 4, q: 1, active: true }];
      const m = measure(rate, bands);
      const drawn = response(bands, pointsAt(rate, grid), rate, 1);
      grid.forEach((hz, i) => {
        if (m(hz) < -70) return;
        expect(Math.abs(m(hz) - drawn[i]), `${hz} Hz q ${q}`).toBeLessThan(0.1);
      });
      // The handle sits on the curve
      expect(Math.abs(measure(rate, [{ ...cut, q }])(1000) - 20 * Math.log10(cutPeak(q, slope)))).toBeLessThan(0.1);
    }
  });

  it('is predicted by the mixer and by EQCalculations', () => {
    const bands = [{ id: 'c', type: 'highpass', frequency: 150, q: 0.71, gain: 0, slope: 48, active: true }, { id: 'd', type: 'lowpass', frequency: 6000, q: 1, gain: 0, slope: 24, active: true }];
    const db = measure(rate, bands, 32768);
    bandGains(bands, undefined, rate).forEach((gain, i) => {
      if (db(bandFreq(i)) > -70) expect(Math.abs(gain - db(bandFreq(i)))).toBeLessThan(0.05);
    });
    for (const { frequency, magnitudeDB } of EQCalculations.generateResponseCurve(bands, rate, 40)) {
      if (frequency < 18000 && db(frequency) > -70) expect(Math.abs(magnitudeDB - db(frequency))).toBeLessThan(0.05);
    }
  });

  it('has stable, finite sections at every corner', () => {
    for (const frequency of [20, 1000, 12000, 20000]) {
      for (const q of [0.1, 0.71, 18]) {
        for (const slope of [24, 48]) {
          for (const type of ['lowpass', 'highpass']) {
            for (const c of bandSections({ type, frequency, q, slope, gain: 0 }, rate)) {
              expect(Object.values(c).every(Number.isFinite)).toBe(true);
              expect(Math.abs(c.a2)).toBeLessThan(1);
              expect(Math.abs(c.a1)).toBeLessThan(1 + c.a2);
            }
          }
        }
      }
    }
  });
});

describe.each(RATES)('middle and sides at %i Hz', (rate) => {
  const statics = [
    { id: 'a', type: 'highpass', frequency: 40, gain: 0, q: 0.71, active: true },
    { id: 'b', type: 'peaking', frequency: 400, gain: -4, q: 1.5, active: true },
    { id: 'c', type: 'highshelf', frequency: 8000, gain: 3, q: 0.71, active: true },
  ];
  const dynamicBell = { id: 'd', type: 'peaking', frequency: 120, gain: 2, q: 1, active: true, dynamicEnabled: true, threshold: -30, ratio: 3 };
  const sideBands = [
    { id: 's1', type: 'peaking', frequency: 2000, gain: 9, q: 0.7, place: 'side', active: true },
    { id: 's2', type: 'lowpass', frequency: 300, gain: 0, q: 0.71, slope: 48, place: 'side', active: true },
    { id: 's3', type: 'lowshelf', frequency: 200, gain: -6, q: 0.71, place: 'side', active: true, dynamicEnabled: true, threshold: -40, ratio: 4 },
  ];
  let seed = 3;
  const noise = Float32Array.from({ length: block(rate * 0.5) }, (_, i) => 0.3 * Math.sin(i * 0.013) + 0.2 * ((seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1));

  it.each([
    ['static', statics, sideBands.slice(0, 2)],
    // A dynamic band takes the whole EQ onto its sample-by-sample path, so the comparison has one on both sides
    ['dynamic', [...statics, dynamicBell], sideBands],
  ])('a side band leaves a mono sound bit for bit (%s)', (_, bands, sides) => {
    for (const [wet, output] of [[1, 1], [0.6, 1.4]]) {
      const plain = render(make(rate, bands), [noise, noise], { wet, output });
      const wide = render(make(rate, [...bands, ...sides]), [noise, noise], { wet, output });
      expect(wide[0]).toEqual(plain[0]);
      expect(wide[1]).toEqual(plain[1]);
      // A single channel has no sides
      const [alone] = render(make(rate, [...bands, ...sides]), [noise], { wet, output });
      expect(alone).toEqual(render(make(rate, bands), [noise], { wet, output })[0]);
    }
  });

  it('a mid band leaves a sound that is all sides bit for bit', () => {
    const minus = noise.map((x) => -x);
    const mids = sideBands.map((b) => ({ ...b, place: 'mid' }));
    const [l, r] = render(make(rate, mids), [noise, minus]);
    expect(l).toEqual(noise);
    expect(r).toEqual(minus);
  });

  it('a side band works on what differs between left and right', () => {
    const l = tone(rate, 1000, -12), r = l.map((x) => -x);
    const band = { id: 's', type: 'peaking', frequency: 1000, gain: -12, q: 1, place: 'side', active: true };
    const [outL, outR] = render(make(rate, [band]), [l, r]);
    expect(Math.abs(moved(l, outL, rate, 1000) + 12)).toBeLessThan(0.05);
    expect(Math.abs(moved(r, outR, rate, 1000) + 12)).toBeLessThan(0.05);
    const [sameL] = render(make(rate, [{ ...band, place: 'mid' }]), [l, r]);
    expect(Math.abs(moved(l, sameL, rate, 1000))).toBeLessThan(0.001);
  });
});

describe('hear band', () => {
  const rate = 48000;
  const input = sum(tone(rate, 100, -12), tone(rate, 1000, -12), tone(rate, 8000, -12));
  const bands = [
    { id: 'bell', type: 'peaking', frequency: 1000, gain: 0, q: 2, active: true },
    { id: 'low', type: 'lowshelf', frequency: 200, gain: 0, q: 0.71, active: true },
    { id: 'high', type: 'highpass', frequency: 4000, gain: 0, q: 0.71, active: false },
    { id: 'top', type: 'lowpass', frequency: 4000, gain: 0, q: 0.71, active: true },
  ];
  const hear = (id) => {
    const node = make(rate, bands);
    send(node, { type: 'listen', band: id });
    return render(node, [input, input])[0];
  };

  it('lets through only the range a band works on', () => {
    const bell = hear('bell');
    expect(Math.abs(moved(input, bell, rate, 1000))).toBeLessThan(0.5);
    expect(moved(input, bell, rate, 100)).toBeLessThan(-30);
    expect(moved(input, bell, rate, 8000)).toBeLessThan(-20);
    const low = hear('low');
    expect(Math.abs(moved(input, low, rate, 100))).toBeLessThan(0.5);
    expect(moved(input, low, rate, 1000)).toBeLessThan(-30);
    // A low cut: what it takes away, below it; a high cut: above it
    const high = hear('high');
    expect(moved(input, high, rate, 1000)).toBeGreaterThan(-0.5);
    expect(moved(input, high, rate, 8000)).toBeLessThan(-20);
    const top = hear('top');
    expect(moved(input, top, rate, 8000)).toBeGreaterThan(-0.5);
    expect(moved(input, top, rate, 1000)).toBeLessThan(-40);
  });

  it('ends without a trace in the sound', () => {
    const node = make(rate, bands);
    const stop = block(rate * 0.5);
    const [out] = render(node, [input, input], { each: (i) => i === 0 ? send(node, { type: 'listen', band: 'bell' }) : i === stop && send(node, { type: 'listen', band: null }) });
    const [plain] = render(make(rate, bands), [input, input]);
    expect(out.subarray(stop)).toEqual(plain.subarray(stop));
  });

  it('listens around a bell, below a low shelf and above a high shelf', () => {
    const at = (band, hz) => listenSections(band, rate).reduce((s, c) => s + EQCalculations.getFrequencyResponse(c, hz, rate).magnitudeDB, 0);
    expect(at({ type: 'peaking', frequency: 500, q: 1 }, 500)).toBeCloseTo(0, 5);
    expect(at({ type: 'highshelf', frequency: 5000, q: 0.71 }, 12000)).toBeGreaterThan(-1);
    expect(at({ type: 'highshelf', frequency: 5000, q: 0.71 }, 1000)).toBeLessThan(-40);
  });
});

describe('the screen', () => {
  it('names notes with cents when they are off', () => {
    expect(noteName(440)).toBe('A4');
    expect(noteName(196)).toBe('G3');
    expect(noteName(196 * 2 ** (12 / 1200))).toBe('G3 +12');
    expect(noteName(261.63 * 2 ** (-30 / 1200))).toBe('C4 -30');
    expect(pitchText(196)).toBe('196 Hz  G3');
  });

  it('finds the real peaks of a spectrum and not the noise around them', () => {
    const binHz = 48000 / 8192;
    let seed = 5;
    const bins = Float32Array.from({ length: 4096 }, () => -70 + 3 * ((seed = (seed * 16807) % 2147483647) / 2147483647));
    const put = (hz, db) => { const i = Math.round(hz / binHz); bins[i] = db; bins[i - 1] = db - 6; bins[i + 1] = db - 6; };
    put(196, -20); put(1000, -30); put(3000, -25);
    const peaks = findPeaks(bins, binHz);
    expect(peaks).toHaveLength(3);
    [196, 3000, 1000].forEach((hz, i) => expect(Math.abs(peaks[i].f - hz)).toBeLessThan(binHz));
  });
});
