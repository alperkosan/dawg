import { beforeAll, it, expect } from 'vitest';

const RATE = 44100;
let Compressor;
beforeAll(async () => {
  globalThis.sampleRate = RATE;
  globalThis.currentTime = 0;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, processor) => { Compressor = processor; };
  await import('../../public/worklets/effects/compressor-processor.js');
});

function compressor(settings = {}) {
  const node = new Compressor();
  const values = {
    threshold: -20, ratio: 4, knee: 0, lookahead: 0, scFilterType: 0, mix: 100, wet: 1,
    upwardDepth: 0, detectionMode: 0, compressorModel: 0, autoMakeup: 0,
    attack: 0.01, release: 0.2, ...settings
  };
  const params = Object.fromEntries(Compressor.parameterDescriptors.map(p => [p.name, [values[p.name] ?? p.defaultValue]]));
  return {
    reset: () => node.handleMessage({ type: 'reset' }),
    render(...channels) {
      const output = channels.map(c => new Float32Array(c.length));
      for (let n = 0; n < channels[0].length; n += 128) {
        const block = c => c.subarray(n, n + 128);
        node.process([channels.map(block), []], [output.map(block)], params);
      }
      return output;
    }
  };
}

function burst(before = 0) {
  const loud = 10 ** (-3 / 20);
  const quiet = 10 ** (-30 / 20);
  return Float32Array.from({ length: Math.round(3.3 * RATE) }, (_, n) => {
    const amplitude = n < 0.7 * RATE ? before : n < 1.3 * RATE ? loud : quiet;
    return amplitude * Math.sin(2 * Math.PI * 1000 * n / RATE);
  });
}

function gainDb(input, output, ms) {
  const start = Math.round(ms * RATE / 1000);
  let dry = 0, wet = 0;
  for (let n = start; n < start + Math.round(RATE / 1000); n++) {
    dry += input[n] ** 2;
    wet += output[n] ** 2;
  }
  return 10 * Math.log10(wet / dry);
}

const hit = [2, 5, 10, 20, 50, 150, 500].map(t => 700 + t);
const after = [5, 20, 50, 100, 200, 500].map(t => 1300 + t);
const signal = burst();

// Fruity Compressor measurements in dB, with knob times in ms.
it.each([
  [1, 200, [-12.04,-12.61,-12.7,-12.71,-12.71,-12.71,-12.71], [-11.19,-8.17,-4.91,-2.42,-0.7,-0.02]],
  [10, 200, [-3.35,-6.59,-9.81,-11.79,-12.51,-12.56,-12.56], [-11.08,-8.1,-4.88,-2.4,-0.69,-0.02]],
  [50, 200, [-0.72,-1.57,-2.91,-5.26,-9.66,-12.14,-12.27], [-10.85,-7.96,-4.81,-2.37,-0.68,-0.02]],
  [10, 50, [-3.35,-6.59,-9.81,-11.75,-12.31,-12.32,-12.32], [-7.98,-3.1,-0.68,-0.07,0,0]],
  [10, 600, [-3.36,-6.59,-9.81,-11.79,-12.57,-12.66,-12.66], [-12.1,-10.75,-8.7,-6.42,-3.83,-1.04]],
  [100, 600, [-0.37,-0.8,-1.51,-2.85,-6.22,-11.1,-12.35], [-11.82,-10.53,-8.55,-6.32,-3.77,-1.03]]
])('matches FL at %i ms attack and %i ms release', (attack, release, on, off) => {
  const [out] = compressor({ attack: attack / 1000, release: release / 1000 }).render(signal);
  const expected = [...on, ...off];
  [...hit, ...after].forEach((ms, i) => {
    const actual = gainDb(signal, out, ms);
    expect(Math.abs(actual - expected[i]), `${ms} ms: ${actual} vs ${expected[i]} dB`).toBeLessThanOrEqual(0.3);
  });
});

it('attacks identically after silence and a -40 dBFS tone', () => {
  const tone = burst(0.01);
  const [a] = compressor().render(signal);
  const [b] = compressor().render(tone);
  for (const ms of hit) {
    expect(Math.abs(gainDb(signal, a, ms) - gainDb(tone, b, ms))).toBeLessThanOrEqual(0.1);
  }
});

it('covers 90% of a linear gain step in the knob time at 48 kHz', () => {
  globalThis.sampleRate = 48000;
  try {
    const input = new Float32Array(48000).fill(1);
    input.fill(0.01, 24000);
    const [out] = compressor().render(input);
    const target = 10 ** (-15 / 20);
    const attack = out.findIndex(x => x <= target + 0.1 * (1 - target));
    const release = out.findIndex((x, n) => n >= 24000 && x / input[n] >= 1 - 0.1 * (1 - target)) - 24000;
    expect(Math.abs(attack / 480 - 1)).toBeLessThan(0.05);
    expect(Math.abs(release / 9600 - 1)).toBeLessThan(0.05);
  } finally {
    globalThis.sampleRate = RATE;
  }
});

it('opto attacks and releases more slowly and FET more quickly than clean', () => {
  const [clean, opto, fet] = [0, 1, 2].map(compressorModel => compressor({ compressorModel }).render(signal)[0]);
  const gain = (out, ms) => gainDb(signal, out, ms);
  expect(gain(opto, 705)).toBeGreaterThan(gain(clean, 705));
  expect(gain(fet, 705)).toBeLessThan(gain(clean, 705));
  expect(gain(opto, 1400)).toBeLessThan(gain(clean, 1400));
  expect(gain(fet, 1400)).toBeGreaterThan(gain(clean, 1400));
});

it.each([0, 1])('fully links a burst on channel %i without latching', loud => {
  const quiet = new Float32Array(signal.length).fill(0.01);
  const input = loud === 0 ? [signal, quiet] : [quiet, signal];
  const out = compressor({ stereoLink: 100 }).render(...input);
  const [solo] = compressor().render(signal);
  let error = 0;
  for (let n = 0; n < signal.length; n++) {
    const gain = out[1 - loud][n] / quiet[n];
    error = Math.max(error, Math.abs(signal[n] * gain - solo[n]), Math.abs(out[loud][n] - solo[n]));
  }
  expect(error).toBeLessThan(1e-6);
  expect(out[1 - loud].at(-1)).toBe(quiet.at(-1));
});

it('resets detector, reduction and interpolation to unity', () => {
  const node = compressor();
  const [pressed] = node.render(new Float32Array(4096).fill(1));
  expect(pressed.at(-1)).toBeLessThan(0.2);
  node.reset();
  const quiet = new Float32Array(128).fill(0.01);
  expect(node.render(quiet)[0]).toEqual(quiet);
});

it('finishes a long release through silence before sleeping', () => {
  const node = compressor({ release: 3 });
  node.render(new Float32Array(8192).fill(1));
  node.render(new Float32Array(128 * Math.ceil(19 * RATE / 128)));
  const quiet = new Float32Array(128).fill(0.01);
  expect(node.render(quiet)[0]).toEqual(quiet);
});

it('uses windowed power for RMS without holding individual peaks', () => {
  const input = new Float32Array(8192);
  // One full-scale impulse per 441 samples stays below -20 dBFS RMS.
  for (let n = 0; n < input.length; n += 441) input[n] = 1;
  const [out] = compressor({ detectionMode: 1, rmsWindow: 10 }).render(input);
  expect(out).toEqual(input);
});
