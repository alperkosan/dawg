/**
 * Settings saved before bands had a direction, range, key, slope or place, and the sound the equaliser of
 * origin/main (6a6ff0cd) made of them. eqOld.json holds that sound as a checksum over every output sample;
 * it was written by running these cases through `git show origin/main:client/public/worklets/effects/multiband-eq-processor-v2.js`.
 */
export const RATES = [44100, 48000];
export const LENGTH = 16384;

const mix = [
  { id: 'a', type: 'highpass', frequency: 40, gain: 0, q: 0.71, active: true },
  { id: 'b', type: 'lowshelf', frequency: 120, gain: 4, q: 0.71, active: true },
  { id: 'c', type: 'peaking', frequency: 450, gain: -3, q: 1.2, active: true },
  { id: 'd', type: 'peaking', frequency: 2500, gain: 5, q: 2, active: true },
  { id: 'e', type: 'notch', frequency: 3000, gain: 0, q: 4, active: true },
  { id: 'f', type: 'highshelf', frequency: 9000, gain: 3, q: 0.71, active: true },
  { id: 'g', type: 'lowpass', frequency: 16000, gain: 0, q: 0.9, active: true },
  { id: 'h', type: 'peaking', frequency: 700, gain: 6, q: 1, active: false },
];
const dynamic = [
  { id: 'a', type: 'peaking', frequency: 200, gain: -2, q: 1, active: true, dynamicEnabled: true, threshold: -30, ratio: 4, attack: 5, release: 80 },
  { id: 'b', type: 'lowshelf', frequency: 80, gain: 3, q: 0.71, active: true, dynamicEnabled: true, threshold: -24, ratio: 2, attack: 10, release: 100 },
  { id: 'c', type: 'peaking', frequency: 1000, gain: 2, q: 1.4, active: true },
  { id: 'd', type: 'highshelf', frequency: 7000, gain: -1, q: 0.71, active: true, dynamicEnabled: true, threshold: -36, ratio: 3, attack: 1, release: 200 },
  { id: 'e', type: 'highpass', frequency: 30, gain: 0, q: 0.71, active: true, dynamicEnabled: true },
];

export const CASES = {
  flat: { bands: [
    { id: 'band-1', type: 'highpass', frequency: 30, gain: 0, q: 0.71, active: true },
    { id: 'band-2', type: 'lowshelf', frequency: 100, gain: 0, q: 0.71, active: true },
    { id: 'band-3', type: 'peaking', frequency: 500, gain: 0, q: 1.0, active: true },
  ] },
  static: { bands: mix },
  staticWet: { bands: mix, wet: 0.6, output: 1.3 },
  dynamic: { bands: dynamic },
  dynamicWet: { bands: dynamic, wet: 0.7, output: 0.8 },
  dynamicMono: { bands: dynamic, channels: 1 },
  dynamicAlone: { bands: [{ id: 'x', type: 'peaking', frequency: 1000, gain: 0, q: 1, active: true, dynamicEnabled: true, threshold: -40, ratio: 8, attack: 3, release: 60 }] },
  // Bands edited while it plays: reordered, one removed, one added
  edited: {
    bands: mix,
    later: [mix[3], { ...mix[1], gain: -2 }, mix[0], { id: 'n', type: 'peaking', frequency: 300, gain: 4, q: 3, active: true, dynamicEnabled: true, threshold: -20, ratio: 3 }],
  },
};

/** Stereo test sound: hits, a bass line, a tone and noise, with a silent stretch in the middle. */
export function sound(rate) {
  let seed = 11;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1;
  const L = new Float32Array(LENGTH), R = new Float32Array(LENGTH);
  for (let i = 0; i < LENGTH; i++) {
    if (i >= 6000 && i < 10000) continue;
    const t = i / rate, beat = t % 0.125;
    const kick = Math.sin(2 * Math.PI * (50 * beat + 6 * (1 - Math.exp(-beat * 40)))) * Math.exp(-beat * 20) * 0.7;
    const bass = 0.2 * Math.sin(2 * Math.PI * 82 * t);
    const tone = 0.1 * Math.sin(2 * Math.PI * 1000 * t);
    const n = noise() * 0.08;
    L[i] = kick + bass + tone + n;
    R[i] = kick + bass * 0.8 + tone * 1.2 - n * 0.5;
  }
  return [L, R];
}

/** FNV-1a over the bits of every sample */
export function checksum(channels) {
  let h = 0x811c9dc5;
  for (const channel of channels) {
    const bits = new Uint32Array(channel.buffer, channel.byteOffset, channel.length);
    for (let i = 0; i < bits.length; i++) {
      let x = bits[i];
      for (let k = 0; k < 4; k++) { h ^= x & 255; h = Math.imul(h, 0x01000193) >>> 0; x >>>= 8; }
    }
  }
  return h >>> 0;
}

/**
 * Runs one case through a processor class. `inputs(block)` builds what process() gets: the old node had one input,
 * the new one has a second for the key, without channels when nothing is connected.
 */
export function run(Processor, rate, name, { key = false } = {}) {
  const c = CASES[name];
  globalThis.sampleRate = rate;
  const node = new Processor({ processorOptions: { settings: { bands: c.bands } } });
  const channels = c.channels || 2;
  const input = sound(rate).slice(0, channels);
  const out = input.map(() => new Float32Array(LENGTH));
  const params = { wet: [c.wet ?? 1], output: [c.output ?? 1] };
  for (let i = 0, block = 0; i < LENGTH; i += 128, block++) {
    if (c.later && block === 40) node.port.onmessage({ data: { type: 'updateBands', bands: c.later } });
    const ins = [input.map((x) => x.subarray(i, i + 128))];
    if (key) ins.push([]);
    node.process(ins, [out.map((x) => x.subarray(i, i + 128))], params);
  }
  return out;
}
