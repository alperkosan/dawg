import { beforeAll, describe, expect, it, vi } from 'vitest';
import { vinylPresets } from '@/config/presets/vinylPresets';
import { pluginRegistry } from '@/config/pluginConfig';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';

const RATE = 48000;
let Vinyl;
beforeAll(async () => {
  globalThis.sampleRate = RATE;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Vinyl = cls; };
  await import('../../public/worklets/effects/vinyl-processor.js');
});

const OFF = { wear: 0, wow: 0, flutter: 0, crackle: 0, hiss: 0, follow: 0, rpm: 0, wet: 1 };
const start = () => new Vinyl();
const run = (settings, source, node = start()) => {
  const params = Object.fromEntries(Vinyl.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const [left, right] = Array.isArray(source) ? source : [source, source];
  const out = [new Float32Array(left.length), new Float32Array(left.length)];
  for (let at = 0; at + 128 <= left.length; at += 128) {
    node.process([[left.subarray(at, at + 128), right.subarray(at, at + 128)]], [out.map((c) => c.subarray(at, at + 128))], params);
  }
  return out;
};
const blocks = (seconds) => Math.floor((seconds * RATE) / 128) * 128;
const tone = (hz, seconds, level = 0.3) => Float32Array.from({ length: blocks(seconds) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
/** A short note, then nothing. */
const note = (seconds, length = 0.5) => tone(440, seconds).map((x, i) => (i < length * RATE ? x : 0));
const rms = (x, from = 0, to = x.length / RATE) => {
  let sum = 0;
  for (let i = Math.floor(from * RATE); i < Math.floor(to * RATE); i++) sum += x[i] * x[i];
  return 10 * Math.log10(sum / ((to - from) * RATE) + 1e-14);
};
const peak = (x, from = 0) => x.slice(from * RATE).reduce((a, b) => Math.max(a, Math.abs(b)), 0);

const sine = (hz, i) => Math.sin(2 * Math.PI * hz * i / RATE);
const preset = (id) => vinylPresets.find((p) => p.id === id).settings;
const atRate = (rate, fn) => {
  globalThis.sampleRate = rate;
  try { return fn(); } finally { globalThis.sampleRate = RATE; }
};

// Use a whole second so integer frequencies fall on separate bins.
function amplitude(signal, hz, rate = RATE) {
  let real = 0, imag = 0;
  for (let i = signal.length - rate; i < signal.length; i++) {
    const phase = 2 * Math.PI * hz * i / rate;
    real += signal[i] * Math.cos(phase);
    imag += signal[i] * Math.sin(phase);
  }
  return 2 * Math.hypot(real, imag) / rate;
}

function cents(signal) {
  const pitch = [];
  let last = 0, cycles = 0;
  for (let i = 1; i < signal.length; i++) {
    if (signal[i - 1] < 0 && signal[i] >= 0) {
      const t = i - signal[i] / (signal[i] - signal[i - 1]);
      if (cycles++ % 10 === 0) {
        if (last) pitch.push(1200 * Math.log2(480 / (t - last)));
        last = t;
      }
    }
  }
  return pitch;
}

describe('Vinyl', () => {
  it('passes the sound untouched with everything at zero, and at an amount of zero', () => {
    const source = tone(440, 1);
    for (const settings of [OFF, { wear: 1, wow: 1, flutter: 1, crackle: 1, hiss: 1, wet: 0 }]) {
      const [left] = run(settings, source);
      const delay = EffectFactory.getLatencySamples('Vinyl', settings, RATE);
      for (let i = delay; i < left.length; i += 97) expect(left[i]).toBeCloseTo(source[i - delay], 5);
    }
  });

  it('bends the pitch by about 20 cents at full wow, once per turn', () => {
    const [left] = run({ ...OFF, wow: 1 }, tone(1000, 6));
    const cents = [];
    const crossings = [];
    for (let i = RATE; i < left.length; i++) if (left[i - 1] < 0 && left[i] >= 0) crossings.push(i - left[i] / (left[i] - left[i - 1]));
    for (let k = 50; k < crossings.length; k += 50) cents.push(1200 * Math.log2((50 * RATE) / (crossings[k] - crossings[k - 50]) / 1000));
    expect(Math.max(...cents)).toBeGreaterThan(12);
    expect(Math.max(...cents.map(Math.abs))).toBeLessThan(30);
    expect(Math.abs(cents.reduce((a, b) => a + b, 0) / cents.length)).toBeLessThan(3);
  });

  it('takes the top and the bottom away as the record wears, and keeps the loudness of a melody', () => {
    const lost = (hz) => rms(run({ ...OFF, wear: 1 }, tone(hz, 3))[0], 2) - rms(tone(hz, 3), 2);
    expect(lost(12000)).toBeLessThan(-12);
    expect(lost(50)).toBeLessThan(-12);
    expect(Math.abs(lost(700))).toBeLessThan(1);
  });

  it('is silent until music plays, crackles on through a rest and stops with the needle', () => {
    const settings = { ...OFF, crackle: 0.6, hiss: 0.5 };
    expect(peak(run(settings, new Float32Array(blocks(1)))[0])).toBe(0);
    const [left] = run(settings, note(14));
    expect(rms(left, 1, 7)).toBeGreaterThan(-60);
    expect(peak(left, 10)).toBeLessThan(1e-5);

    const node = start();
    run(settings, note(2), node);
    node.port.onmessage({ data: { type: 'reset' } });
    expect(peak(run(settings, new Float32Array(blocks(2)), node)[0], 0.5)).toBeLessThan(1e-5);
  });

  it('keeps crackle and hiss under the music', () => {
    const rest = (settings) => { const [left] = run({ ...OFF, ...settings }, note(6)); return { rms: rms(left, 1, 6), peak: peak(left, 1) }; };
    const hiss = rest({ hiss: 1 });
    expect(hiss.rms).toBeGreaterThan(-42);
    expect(hiss.rms).toBeLessThan(-28);
    const crackle = rest({ crackle: 1 });
    expect(crackle.peak).toBeGreaterThan(0.06);
    expect(crackle.peak).toBeLessThan(0.35);
    // Follow lets it sink with the music
    expect(rms(run({ ...OFF, hiss: 1, crackle: 1, follow: 1 }, note(6))[0], 3)).toBeLessThan(-60);
  });

  it('sounds the same every time', () => {
    const settings = { wear: 0.5, wow: 0.5, flutter: 0.5, crackle: 0.8, hiss: 0.5 };
    expect(run(settings, note(2))).toEqual(run(settings, note(2)));
  });

  it('puts most of the dirt on opposite walls, some in mono, and keeps quiet cuts audible', () => {
    const distortion = (hz, db, wear) => {
      const [l, r] = run({ ...OFF, wear }, tone(hz, 1.6, 10 ** (db / 20)));
      const root = amplitude(l, hz);
      const h2 = amplitude(l, hz * 2);
      const half = (sign) => amplitude(l.map((v, i) => (v + sign * r[i]) / 2), hz * 2);
      if (hz === 1000) {
        expect(half(1)).toBeLessThan(half(-1));
        expect(half(1)).toBeGreaterThan(half(-1) * 0.2);
      }
      return h2 / root;
    };
    const quiet = distortion(1000, -30, 0.5);
    const loud = distortion(1000, -6, 0.5);
    expect(quiet).toBeGreaterThan(0.001);
    expect(loud).toBeGreaterThan(quiet);
    expect(loud).toBeLessThan(3 * quiet);
    expect(distortion(100, -6, 1)).toBeLessThan(quiet);
    expect(distortion(5000, -6, 1)).toBeGreaterThan(distortion(1000, -6, 1));
    expect(distortion(10000, -6, 0.5)).toBeGreaterThan(distortion(5000, -6, 0.5));
  });

  it('rejects folded harmonics of a 10 kHz cut at 44.1 kHz', () => {
    const rate = 44100, hz = 10007;
    const input = Float32Array.from({ length: 128 * 600 }, (_, i) => 10 ** (-18 / 20) * Math.sin(2 * Math.PI * i * hz / rate));
    const [left] = atRate(rate, () => run({ ...OFF, wear: 0.5 }, input));
    let folded = 0;
    for (let h = 3; h <= 12; h++) folded += amplitude(left, h * hz % rate, rate) ** 2;
    expect(Math.sqrt(folded) / amplitude(left, hz, rate)).toBeLessThan(0.001);
  });

  it('keeps a chord level after an 808 drops out, and preserves the low end of a loop', () => {
    const keys = tone(400, 2, 0.08).map((v, i) => v + 0.06 * sine(600, i) + 0.04 * sine(1000, i) + 0.02 * sine(4800, i));
    const sub = keys.map((_, i) => 0.55 * sine(50, i) * Math.exp(-3 * (i / RATE % 0.5)));
    let seed = 1;
    const loop = keys.map((v, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      const t = i / RATE;
      return v + sub[i] + 0.45 * sine(80, i) * Math.exp(-35 * (t % 0.5))
        + noise * (0.14 * Math.exp(-90 * (t % 0.25)) + 0.36 * Math.exp(-24 * ((t + 0.5) % 1)));
    });
    const wear = { ...OFF, wear: 0.6 };
    for (const sound of [sub, loop]) {
      expect(Math.abs(rms(run(wear, sound)[0], 1) - rms(sound, 1))).toBeLessThan(1.5);
    }
    const mix = new Float32Array(4 * RATE);
    for (let i = 0; i < mix.length; i++) {
      const j = i % keys.length;
      mix[i] = keys[j] + (i >= RATE && i < 3 * RATE ? sub[j] : 0);
    }
    const [mixed] = run(wear, mix);
    expect(Math.abs(rms(mixed, 3.2, 3.8) - rms(mixed, 0.2, 0.8))).toBeLessThan(0.1);
    for (const id of ['dusty-keys', 'sad-strings']) {
      const [left] = run({ ...OFF, wear: preset(id).wear }, keys);
      expect(amplitude(left, 4800)).toBeLessThan(0.02 * 10 ** (-3 / 20));
    }
  });

  it('holds the top steady through fractional delays and recovers from a tired motor', () => {
    const [top] = run({ ...OFF, wow: 0.3 }, tone(15000, 2.2));
    const levels = Array.from({ length: 190 }, (_, i) => rms(top.subarray(4800 + i * 480, 5280 + i * 480)));
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(0.5);
    const [motor] = run({ ...OFF, flutter: preset('tired-motor').flutter }, tone(1000, 9));
    const pitch = cents(motor);
    const bottom = pitch.indexOf(Math.min(...pitch));
    expect(pitch[bottom]).toBeLessThan(-40);
    expect(Math.abs(pitch[bottom + 100])).toBeLessThan(15);
    expect(Math.min(...pitch.slice(0, 200))).toBeGreaterThan(-15);
  });

  it('varies both kinds of drift by record and repeats each one', () => {
    const signal = tone(1000, 2);
    for (const control of ['wow', 'flutter']) {
      const pitch = (id) => {
        const node = start();
        node.port.onmessage({ data: { type: 'record', record: [id, 'fx'] } });
        return cents(run({ ...OFF, [control]: 0.7 }, signal, node)[0]);
      };
      const a = pitch('keys'), b = pitch('strings');
      expect(a).toEqual(pitch('keys'));
      expect(a.some((v, i) => Math.abs(v - b[i]) > 2)).toBe(true);
    }
  });

  it('slews jumps of pitch and amount without a pitch kick', () => {
    const source = tone(1000, 0.48);
    for (const change of [{ wow: 1 }, { flutter: 1 }, { wow: 1, rpm: 2 }, { wow: 1, flutter: 1, wet: 0 }]) {
      const node = start();
      run({ ...OFF, wow: change.rpm || change.wet === 0 ? 1 : 0 }, source, node);
      const [out] = run({ ...OFF, ...change }, source, node);
      expect(Math.max(...cents(out).map(Math.abs))).toBeLessThan(15);
    }
  });

  it('sends the same record identity live, on offline buses and on the master', async () => {
    const context = { createGain: () => ({ connect() {} }) };
    const fx = { id: 'fx1', type: 'Vinyl', settings: preset('just-dust') };
    const insert = Object.assign(Object.create(MixerInsert.prototype), {
      insertId: 'keys', effects: new Map(), effectOrder: [], audioContext: context, _autoSleepState: {}, _rebuildChain() {}
    });
    const postMessage = vi.fn();
    insert.addEffect(fx.id, { port: { postMessage } }, fx.settings, false, fx.type);
    expect(postMessage).toHaveBeenCalledWith({ type: 'record', record: ['keys', fx.id] });
    // Offline nodes must have the seed before any port messages can arrive.
    const records = [];
    vi.stubGlobal('AudioWorkletNode', class {
      constructor(_, name, options) {
        if (name === 'vinyl-processor') records.push(options.processorOptions.settings.record);
      }
      connect() {}
    });
    try {
      await insert.loadState({ insertEffects: [fx] }, EffectFactory);
      EffectFactory.deserialize(fx, context, 'master');
      expect(records).toEqual([['keys', fx.id], ['master', fx.id]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('separates records by track and insert, with identical live and offline dust', () => {
    const sound = note(4);
    const record = ['keys', 'fx1'];
    const live = start();
    live.port.onmessage({ data: { type: 'record', record } });
    const dust = (id) => run(preset('just-dust'), sound, new Vinyl({ processorOptions: { settings: { record: id } } }))[0];
    const a = run(preset('just-dust'), sound, live)[0];
    const dustCopy = dust(record);
    expect(a.every((v, i) => v === dustCopy[i])).toBe(true);
    for (const other of [['keys-copy', 'fx1'], ['keys', 'fx2']]) {
      const b = dust(other);
      const sum = rms(a.map((v, i) => v + b[i]), 1);
      expect(Math.abs(sum - rms(a, 1) - 3)).toBeLessThan(1);
    }
    const delay = EffectFactory.getLatencySamples('Vinyl', OFF, RATE);
    const [dry] = run({ ...preset('just-dust'), hiss: 0, crackle: 0 }, sound);
    expect(dry.every((v, i) => v === (sound[i - delay] || 0))).toBe(true);
  });

  it('groups ticks above fine grains and returns to a scratch each revolution', () => {
    const node = start(), ticks = [];
    node.port.postMessage = (message) => {
      if (message.type === 'spin') ticks.push(...message.ticks);
    };
    const [out] = run({ ...OFF, crackle: 0.4 }, note(7), node);
    let grains = 0, last = 0;
    for (let i = RATE; i < out.length; i++) {
      if (Math.abs(out[i]) < 0.00025) continue;
      if (i - last > RATE * 0.001) grains++;
      last = i;
    }
    expect(grains / 6).toBeGreaterThan(100);
    expect(grains / 6).toBeLessThan(250);
    const close = ticks.filter((t, i) => i && Math.abs(t.angle - ticks[i - 1].angle) < 0.015);
    expect(close.length).toBeGreaterThan(ticks.length * 0.35);
    const repeating = ticks.filter((t) => ticks.filter((other) =>
      Math.abs(other.angle - t.angle) < 0.002 && other.level === t.level).length >= 3);
    expect(repeating.length).toBeGreaterThanOrEqual(15);
  });

  it('narrows bass and treble separately and plays shellac in mono, including the surface', () => {
    const source = tone(100, 1.5, 0.1).map((v, i) => v + 0.1 * sine(1000, i) + 0.1 * sine(8000, i));
    const stereo = [source, new Float32Array(source.length)];
    const [l, r] = run({ ...OFF, wear: 0.8 }, stereo);
    const leak = (f) => amplitude(r, f) / amplitude(l, f);
    expect(leak(100)).toBeGreaterThan(leak(8000));
    expect(leak(8000)).toBeGreaterThan(leak(1000));
    const [a, b] = run(preset('shellac-78'), stereo);
    expect(a.every((x, i) => x === b[i])).toBe(true);
    const worn = run({ ...OFF, wear: 0.95, rpm: 2 }, tone(500, 1.6, 0.5))[0];
    expect(amplitude(worn, 1000) / amplitude(worn, 500)).toBeGreaterThan(0.004);
  });

  it('delays the channel little until the motor is asked to sag', () => {
    const ms = (s) => EffectFactory.getLatencySamples('Vinyl', { ...OFF, ...s }, RATE) / RATE * 1000;
    expect(ms({})).toBeLessThan(1);
    expect(ms({ wow: 0.3, flutter: 0.2 })).toBeLessThan(2.5);
    expect(ms({ wow: 1, flutter: 1 })).toBeLessThan(10.5);
  });

  it('keeps surface noise wide, rate independent and quieter in Quiet Room', () => {
    const levels = [44100, 48000, 96000].map((rate) => atRate(rate, () => {
      const source = new Float32Array(Math.floor(rate * 4 / 128) * 128);
      source[0] = 1;
      const [l, r] = run({ ...OFF, hiss: 1 }, source);
      const mid = l.map((x, i) => (x + r[i]) / 2);
      const side = l.map((x, i) => (x - r[i]) / 2);
      const bed = (x) => rms(x.subarray(rate));
      expect(bed(side)).toBeGreaterThan(bed(mid));
      if (rate === RATE) {
        let low = 0, dc = 0;
        const rumble = mid.map((v) => {
          low += 0.015 * (v - low);
          dc += 0.004 * (low - dc);
          return low - dc;
        });
        expect(bed(rumble) - bed(l)).toBeLessThan(-12);
        expect(bed(rumble) - bed(l)).toBeGreaterThan(-32);
      }
      return bed(l);
    }));
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(0.5);
    const bed = (id) => rms(run(preset(id), note(2))[0], 1);
    expect(bed('quiet-room')).toBeLessThan(bed('sampled-loop'));
  });

  it('centres the moving read head at the declared latency at each rate', () => {
    for (const rate of [44100, 48000, 96000]) atRate(rate, () => {
      const source = new Float32Array(Math.floor(4 * rate / 128) * 128);
      const spacing = Math.round(rate / 20);
      for (let i = 0; i < source.length; i += spacing) source[i] = 1;
      for (const settings of [OFF, { ...OFF, rpm: 1, wow: 0.7, flutter: 0.65, wet: 0.8 }]) {
        const [out] = run(settings, source);
        const delay = EffectFactory.getLatencySamples('Vinyl', settings, rate);
        let total = 0, count = 0;
        for (let i = 0; i + spacing <= out.length; i += spacing) {
          let best = i;
          for (let j = i; j < i + spacing; j++) if (out[j] > out[best]) best = j;
          total += best - i;
          count++;
        }
        expect(Math.abs(total / count - delay)).toBeLessThan(settings.wow ? rate * 0.0002 : 0.01);
      }
    });
  });

  it('agrees about its settings and latency everywhere', () => {
    const shape = (list) => list.map(({ name, defaultValue, minValue, maxValue }) => ({ name, defaultValue, minValue, maxValue }));
    expect(shape(effectRegistry.getEffect('Vinyl').parameters)).toEqual(shape(Vinyl.parameterDescriptors));
    const { defaultSettings } = pluginRegistry.Vinyl;
    expect(defaultSettings).toEqual(Object.fromEntries(Vinyl.parameterDescriptors.map((p) => [p.name, p.defaultValue])));
    for (const preset of vinylPresets) expect(Object.keys(preset.settings).filter((k) => !(k in defaultSettings))).toEqual([]);

    // Where a click comes out while the record turns, on average
    for (const settings of [OFF, { ...OFF, wow: 1, flutter: 1 }, { ...OFF, wow: 1, rpm: 2, wet: 0.5 }]) {
      const source = new Float32Array(blocks(20));
      const every = 9973;
      for (let i = every; i < source.length - 1000; i += every) source[i] = 0.5;
      const [left] = run(settings, source);
      const late = [];
      for (let i = every; i < source.length - 1000; i += every) {
        const near = [...left.subarray(i, i + 900)].map(Math.abs);
        late.push(near.indexOf(Math.max(...near)));
      }
      const mean = late.reduce((a, b) => a + b, 0) / late.length;
      expect(Math.abs(mean - EffectFactory.getLatencySamples('Vinyl', settings, RATE))).toBeLessThan(12);
    }
  });
});
