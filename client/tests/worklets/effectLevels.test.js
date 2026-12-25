import { describe, it, expect, beforeAll } from 'vitest';
import { tidalFilterPresets } from '../../src/config/presets/tidalFilterPresets';
import { ottPresets } from '../../src/config/presets/ottPresets';
import { maximizerPresets } from '../../src/config/presets/maximizerPresets';
import { limiterPresets } from '../../src/config/presets/limiterPresets';
import { arcadeCrusherPresets } from '../../src/config/presets/arcadeCrusherPresets';
import { stardustChorusPresets } from '../../src/config/presets/stardustChorusPresets';

const RATE = 48000;
const processors = {};
beforeAll(async () => {
  let latest;
  globalThis.sampleRate = RATE;
  globalThis.currentTime = 0;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { latest = cls; };
  for (const name of ['modern-delay', 'stardust-chorus', 'multiband-compressor', 'compressor', 'tidal-filter',
    'maximizer', 'limiter', 'saturator', 'arcade-crusher', 'pitch-shifter', 'orbit-panner']) {
    await import(`../../public/worklets/effects/${name}-processor.js`);
    processors[name] = latest;
  }
});

/** Runs a mono source through an effect; returns both output channels. */
const run = (name, settings, source, onMessage) => {
  const Effect = processors[name];
  const node = new Effect({ processorOptions: { settings } });
  if (onMessage) node.port.postMessage = onMessage;
  const params = Object.fromEntries(Effect.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const out = [new Float32Array(source.length), new Float32Array(source.length)];
  for (let at = 0; at + 128 <= source.length; at += 128) {
    const block = source.subarray(at, at + 128);
    node.process([[block, block], []], [out.map((c) => c.subarray(at, at + 128))], params);
  }
  return out;
};
const db = (x) => 20 * Math.log10(x + 1e-9);
const rms = (channels, from = 0) => {
  let sum = 0;
  let n = 0;
  for (const c of channels) for (let i = from; i < c.length; i++) { sum += c[i] * c[i]; n++; }
  return db(Math.sqrt(sum / n));
};
const peak = (channels) => db(channels.reduce((top, c) => c.reduce((t, x) => Math.max(t, Math.abs(x)), top), 0));

const noise = (seconds, level = 0.1) => {
  let seed = 7;
  return Float32Array.from({ length: Math.floor(seconds * RATE / 128) * 128 }, () => {
    seed = (seed * 16807) % 2147483647;
    return level * (2 * (seed / 2147483647) - 1) * 1.732;
  });
};
const tone = (hz, seconds, level = 0.3) =>
  Float32Array.from({ length: Math.floor(seconds * RATE / 128) * 128 }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));

describe('turning an effect up does not turn the track down', () => {
  it.each([0.2, 0.35, 0.5, 0.7, 1])('delay and chorus at a mix of %s', (wet) => {
    const source = noise(2);
    const dry = rms([source], RATE);
    expect(Math.abs(rms(run('modern-delay', { wet, feedbackLeft: 0, feedbackRight: 0, filterFreq: 20000 }, source), RATE) - dry)).toBeLessThan(1.5);
    // Moving copies are a little dark, like the real circuits: up to 1.8 dB on white noise, far less on music
    expect(Math.abs(rms(run('stardust-chorus', { wet }, source), RATE) - dry)).toBeLessThan(2);
  });

  it.each(stardustChorusPresets.map((p) => [p.name, p.settings]))('chorus "%s" keeps a deep bass note', (_name, settings) => {
    const bass = tone(45, 3);
    expect(rms(run('stardust-chorus', settings, bass), RATE) - rms([bass], RATE)).toBeGreaterThan(-5);
  });

  it('an open filter passes the sound at full level', () => {
    const source = tone(200, 1);
    for (const filterModel of [0, 1, 2, 3]) {
      const change = rms(run('tidal-filter', { cutoff: 18000, resonance: 0, filterModel }, source), RATE / 2) - rms([source], RATE / 2);
      expect(Math.abs(change)).toBeLessThan(1);
    }
  });
});

describe('compression changes the dynamics, not the volume', () => {
  it.each([0, 1, 2])('legacy compressor model %i follows quiet and loud input', compressorModel => {
    const settings = { compressorModel, threshold: -20, ratio: 4, knee: 6, autoMakeup: 1, makeup: 0 };
    for (const level of [0.03, 0.1, 0.3]) {
      const source = noise(5, level);
      const change = rms(run('compressor', settings, source), 3 * RATE) - rms([source], 3 * RATE);
      expect(Math.abs(change)).toBeLessThan(1.5);
    }
  });

  it.each(ottPresets.map((p) => [p.name, p.settings]))('%s does not let a hit after a pause jump out', (_name, settings) => {
    const hit = noise(1, 0.002);
    const loud = tone(120, 0.2, 0.5);
    hit.set(loud, RATE / 2);
    expect(peak(run('multiband-compressor', settings, hit)) - peak([hit])).toBeLessThan(6);
  });

  it('OTT leaves near silence alone', () => {
    const hiss = noise(1, 0.00005);
    const ott = ottPresets.find((p) => p.id === 'ott-aggressive').settings;
    expect(rms(run('multiband-compressor', ott, hiss), RATE / 2) - rms([hiss], RATE / 2)).toBeLessThan(3);
  });
});

it('filter presets that promise movement move with the song', () => {
  for (const id of ['low-sweep', 'high-rise', 'band-wave', 'resonant-acid', 'vowel-morph', 'gentle-sweep']) {
    const { settings } = tidalFilterPresets.find((p) => p.id === id);
    expect(settings).toMatchObject({ lfoEnabled: 1, lfoTempoSync: 1 });
    // Half depth used to span 0.74 octaves. Measure the actual travel across a bar.
    const cutoffs = [];
    run('tidal-filter', { ...settings, bpm: 120 }, tone(200, 2), m => cutoffs.push(m.cutoff));
    expect(Math.log2(Math.max(...cutoffs) / Math.min(...cutoffs))).toBeGreaterThan(2);
  }
});

describe('loudness comes from the gain you set', () => {
  it.each([0, 0.3, 0.6, 1])('maximizer: saturation of %s leaves quiet sound as loud as it was', (saturation) => {
    const quiet = noise(1, 0.02);
    const change = rms(run('maximizer', { inputGain: 0, saturation }, quiet), RATE / 2) - rms([quiet], RATE / 2);
    expect(Math.abs(change)).toBeLessThan(0.3);
  });

  it('limiter gain lifts quiet sound by exactly that much', () => {
    const quiet = noise(1, 0.01);
    const change = rms(run('limiter', { gain: 6 }, quiet), RATE / 2) - rms([quiet], RATE / 2);
    expect(change).toBeCloseTo(6, 1);
  });

  it.each([...maximizerPresets.map((p) => ['maximizer', p.name, p.settings]), ...limiterPresets.map((p) => ['limiter', p.name, p.settings])])(
    '%s "%s" stays under its ceiling', (effect, _name, settings) => {
      expect(peak(run(effect, settings, noise(1, 0.4)))).toBeLessThan(settings.ceiling + 0.05);
    });
});

it.each([0, 1, 2, 3, 4])('legacy saturator with Match level keeps the level, curve %s', (driveCurve) => {
  const source = tone(220, 6, 0.3);
  for (const distortion of [0.1, 0.5, 1.2]) {
    for (const multiband of [0, 1]) {
      const change = rms(run('saturator', { driveCurve, distortion, multiband, wet: 1, makeup: 0 }, source), 4 * RATE) - rms([source], 4 * RATE);
      expect(Math.abs(change)).toBeLessThan(1);
    }
  }
});

it.each([0, 1, 2, 3, 4])('fixed saturator leaves quiet keys at the same level after an 808, curve %s', driveCurve => {
  const keys = tone(440, 2, 0.02).map((v, i) => v + 0.012 * Math.sin(2 * Math.PI * 660 * i / RATE));
  const song = keys.slice();
  tone(50, 0.8, 0.6).forEach((v, i) => { song[i] += v; });
  for (const multiband of [0, 1]) {
    const settings = { driveCurve, distortion: 0.6, wet: 1, multiband, autoGain: 1 };
    const fromStart = run('saturator', settings, song);
    const fromKeys = run('saturator', { ...settings, makeup: 1 }, keys);
    expect(rms(fromStart, RATE)).toBeCloseTo(rms(fromKeys, RATE), 3);
  }
});

it('a pitch shifter blended with the dry sound does not get quieter', () => {
  const source = noise(2);
  const change = rms(run('pitch-shifter', { pitch: 7, wet: 0.5 }, source), RATE) - rms([source], RATE);
  expect(Math.abs(change)).toBeLessThan(1.5);
});

it('auto pan leaves the sound untouched when it does not move, and equally loud when it does', () => {
  const source = noise(4);
  const still = run('orbit-panner', { depth: 0 }, source);
  expect(Math.max(...still.map((c) => c.reduce((m, x, i) => Math.max(m, Math.abs(x - source[i])), 0)))).toBeLessThan(1e-5);
  expect(Math.abs(rms(run('orbit-panner', { depth: 1, rate: 1 }, source)) - rms([source]))).toBeLessThan(0.3);
});

it('the telephone crusher has no bass and no air', () => {
  const { settings } = arcadeCrusherPresets.find((p) => p.id === 'telephone');
  // Without the held samples: those fold high notes back into the middle, as intended
  const through = (hz) => rms(run('arcade-crusher', { ...settings, sampleRateReduction: 1 }, tone(hz, 1)), RATE / 2);
  expect(through(1000) - through(80)).toBeGreaterThan(15);
  expect(through(1000) - through(9000)).toBeGreaterThan(10);
});
