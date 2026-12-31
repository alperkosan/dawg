import { beforeAll, describe, expect, it } from 'vitest';

const SR = 48000, SECONDS = 9, FROM = 6; // heard at 0 and at 6, asleep in between
const processors = {};
beforeAll(async () => {
  globalThis.sampleRate = SR;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { processors[name.replace('-processor', '')] = cls; };
  for (const name of ['stardust-chorus', 'vortex-phaser', 'orbit-panner', 'tidal-filter', 'bass-enhancer-808', 'saturator', 'arcade-crusher', 'pitch-shifter', 'vinyl']) await import(`../../public/worklets/effects/${name}-processor.js`);
});

const song = (i) => { const t = i / SR; return t < 1 || (t >= FROM && t < FROM + 2) ? 0.3 * Math.sin(2 * Math.PI * 700 * t) : 0; };
const settings = { rate: 0.37, lfoEnabled: 1, lfoRate: 0.37, lfoDepth: 0.8, tempoSync: 0, lfoTempoSync: 0 };

/** The song from `from` to its end; a part of it knows how much came before */
function play(name, from, more, at = song) {
  const node = new processors[name]({ processorOptions: { offline: true, sync: { beats: 0, time: 0, ...(from && { before: from }) } } });
  const params = Object.fromEntries(processors[name].parameterDescriptors.map((d) => [d.name, [{ ...settings, ...more }[d.name] ?? d.defaultValue]]));
  const first = Math.round((from * SR) / 128) * 128, left = new Float32Array(SECONDS * SR - first), right = new Float32Array(left.length);
  for (let i = 0; i + 128 <= left.length; i += 128) {
    globalThis.currentTime = i / SR;
    const input = Float32Array.from({ length: 128 }, (_, k) => at(first + i + k));
    params.rate = [typeof more?.rate === 'function' ? more.rate(from + i / SR) : params.rate?.[0]];
    node.process([input.some(Boolean) ? [input, input] : []], [[left.subarray(i, i + 128), right.subarray(i, i + 128)]], params);
  }
  return left;
}
const apart = (whole, part) => {
  const tail = whole.subarray(whole.length - part.length);
  let d = 0, e = 0;
  for (let i = 0; i < part.length; i++) { d += (tail[i] - part[i]) ** 2; e += tail[i] ** 2; }
  return 10 * Math.log10(d / e + 1e-20);
};

describe.each(['stardust-chorus', 'vortex-phaser', 'orbit-panner', 'tidal-filter'])('%s', (name) => {
  it('moves in a part of the song as it does in the song, silence before it or not', () => {
    expect(apart(play(name, 0), play(name, FROM))).toBeLessThan(-60);
  });
});

it.each(['stardust-chorus', 'vortex-phaser'])('%s of an older project still waits in silence', (name) => {
  const old = play(name, 0, { steady: 0 });
  expect(apart(play(name, 0), old)).toBeGreaterThan(-30);
  expect(apart(old, play(name, 0, { steady: 0 }))).toBeLessThan(-150);
});

describe.each([
  ['stardust-chorus'], ['vortex-phaser'], ['bass-enhancer-808', { taste: 1 }], ['saturator', { driveCurve: 4, tapeWow: 0.8, tapeFlutter: 0.5 }],
  ['arcade-crusher', { sampleRateReduction: 7.3 }], ['pitch-shifter', { pitch: 5 }], ['pitch-shifter', { pitch: 5, pitchAlgorithm: 0 }], ['vinyl', { crackle: 0, hiss: 0, wear: 0 }],
])('%s %o', (name, more) => {
  const alone = (i) => (i < 2 * SR ? 0 : song(i)), late = (samples) => samples.subarray(FROM * SR);
  it('is the same after a silence, whatever was heard before it', () => {
    expect(apart(late(play(name, 0, more)), late(play(name, 0, more, alone)))).toBeLessThan(-55);
  });
  it('is as it was in an older project', () => {
    expect(apart(late(play(name, 0, { ...more, steady: 0 })), late(play(name, 0, { ...more, steady: 0 }, alone)))).toBeGreaterThan(-45);
  });
  it('is the same in a part of the song that begins some seconds before the sound', () => {
    const from = Math.round((2.9 * SR) / 128) * 128 / SR;
    expect(apart(late(play(name, 0, more, alone)), play(name, from, more, alone).subarray((FROM - from) * SR))).toBeLessThan(-55);
    expect(apart(late(play(name, 0, { ...more, steady: 0 }, alone)), play(name, from, { ...more, steady: 0 }, alone).subarray((FROM - from) * SR))).toBeLessThan(-55);
  });
});

it.each(['stardust-chorus', 'vortex-phaser'])('%s follows its speed in silence too', (name) => {
  const more = { rate: (t) => 0.2 + 0.3 * t }, alone = (i) => (i < 2 * SR ? 0 : song(i)), late = (samples) => samples.subarray(FROM * SR);
  expect(apart(late(play(name, 0, more)), late(play(name, 0, more, alone)))).toBeLessThan(-55);
});
