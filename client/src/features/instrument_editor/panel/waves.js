import { WAVETABLE_NAMES, isCustomWavetable, isUserWave, userWaveName, waveHarmonics } from '@/lib/audio/synth/WavetableBank';

const BASIC = [['sine', 'Sine'], ['triangle', 'Triangle'], ['sawtooth', 'Saw'], ['square', 'Square'], ['supersaw', 'Super saw']];
const NOISE = [['noise', 'White noise'], ['pink_noise', 'Pink noise']];
const NAMES = {
  warm_saw: 'Warm saw', supersaw_bright: 'Bright saw', juno_pulse: 'Soft pulse', pwm_thin: 'Thin pulse', rhodes_tine: 'Tine', fm_epiano: 'FM keys',
  crystal_bell: 'Crystal bell', organ_drawbar: 'Drawbars', choir_ah: 'Choir ah', brass_ens: 'Brass', strings_ens: 'Strings', nylon_pluck: 'Nylon',
  glass_pad: 'Glass', hollow_wood: 'Hollow wood', reese_grit: 'Reese', sub_warm: 'Warm sub', lofi_tape: 'Tape',
};
export const OWN = 'own-file';

/** Everything an oscillator can play, for a Pick. A wave made from the user's own sound shows its file name. */
export function waveOptions(current, { noise, own }) {
  return [
    ...(isUserWave(current) ? [{ value: current, label: userWaveName(current) }] : []),
    { value: OWN, label: own },
    ...[...BASIC, ...WAVETABLE_NAMES.map((n) => [n, NAMES[n] || n.replace(/_/g, ' ')]), ...(noise ? NOISE : [])].map(([value, label]) => ({ value, label })),
  ];
}

const POINTS = 256;
const shapes = {
  sine: (x) => Math.sin(2 * Math.PI * x),
  triangle: (x) => 1 - 4 * Math.abs(((x + 0.25) % 1) - 0.5),
  sawtooth: (x) => 2 * ((x + 0.5) % 1) - 1,
  square: (x, width) => (x % 1 < width ? 1 : -1),
};
// Fixed grain, so noise does not flicker on the screen
const grain = Array.from({ length: POINTS }, (_, i) => ((Math.sin(i * 127.1) * 43758.5453) % 1));
const cache = new Map();

/** One period of a waveform, -1..1. */
function period(name, width) {
  const key = name === 'square' ? `square${width.toFixed(2)}` : name;
  if (cache.has(key)) return cache.get(key);
  let wave;
  if (isCustomWavetable(name)) {
    const { real, imag } = waveHarmonics(name);
    wave = Array.from({ length: POINTS }, (_, i) => {
      let y = 0;
      for (let k = 1; k < real.length; k++) {
        const a = (2 * Math.PI * k * i) / POINTS;
        y += real[k] * Math.cos(a) + imag[k] * Math.sin(a);
      }
      return y;
    });
    const peak = Math.max(1e-6, ...wave.map(Math.abs));
    wave = wave.map((y) => y / peak);
  } else if (name.includes('noise')) wave = grain;
  else {
    const shape = shapes[name === 'supersaw' ? 'sawtooth' : name] || shapes.sawtooth;
    wave = Array.from({ length: POINTS }, (_, i) => shape(i / POINTS, width));
  }
  if (cache.size > 80) cache.clear();
  cache.set(key, wave);
  return wave;
}

/** What the oscillators add up to over two periods of the played note. */
export function mixWave(oscillators, points = 320) {
  const on = oscillators.filter((o) => o.enabled && o.level > 0);
  const out = new Float32Array(points);
  let total = 0;
  for (const o of on) {
    const a = period(o.waveform, o.pulseWidth ?? 0.5);
    const m = o.waveformB && !o.waveform.includes('noise') ? o.morph || 0 : 0;
    const b = m > 0 ? period(o.waveformB, o.pulseWidth ?? 0.5) : a;
    const speed = 2 ** ((o.octave || 0) + (o.semitone || 0) / 12);
    total += o.level;
    for (let i = 0; i < points; i++) {
      const at = Math.floor((((i / points) * 2 * speed) % 1) * POINTS);
      out[i] += o.level * (a[at] * (1 - m) + b[at] * m);
    }
  }
  if (total > 0) for (let i = 0; i < points; i++) out[i] /= total;
  return out;
}
