/**
 * How loud a record makes a channel, worked out from its settings and from what the channel holds: no measuring while it
 * plays, so nothing pumps, and a file is as loud as what was heard.
 *
 * A record loses what its cuts take away and what goes from the sides to the middle. `fit` says how the sound of the channel
 * is spread: { loudness (LUFS), peak (dB), mid, side }: power in thirds of an octave as the ear weighs it, in dB.
 */
const BANDS = Array.from({ length: 26 }, (_, i) => 40 * 2 ** (i / 3));
// A piano: for channels nobody has listened to
const TYPICAL = { mid: [-60, -52, -44, -34, -22, -15, -11, -9, -8, -8, -9, -10, -12, -14, -16, -18, -20, -22, -25, -28, -32, -37, -43, -50, -58, -66], side: [] };

// ---- the curves of the engine, see vinyl-processor.js

const mul = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c];
const inv = ([a, b]) => { const m = a * a + b * b; return [a / m, -b / m]; };
/** What one band keeps, as power: [middle, sides]. */
function kept(hz, { wear, dark, rpm, wet }) {
  const depth = wear * wet, darkness = dark * wet, blend = Math.min(1, Math.max(depth, darkness) * 6);
  let pass = [1, 0];
  if (blend > 0) {
    const low = 14 + 116 * depth ** 6, high = (3000 + 17000 / (1 + (depth / 0.21) ** 5)) * 2 ** (-1.2 * darkness), second = (x) => inv([1 - x * x, Math.SQRT2 * x]);
    const x = hz / low, up = mul([-x * x, 0], second(x)), down = second(hz / high), cut = mul(up, [1.08 * down[0] - 0.08, 1.08 * down[1]]);
    pass = [1 - blend + blend * cut[0], blend * cut[1]];
  }
  const one = (corner) => inv([1, hz / corner]), bottom = one(260), top = one(3500);
  const width = [1 - depth * (bottom[0] + 0.5 * (1 - top[0])), -depth * (bottom[1] - 0.5 * top[1])], power = (pass[0] ** 2 + pass[1] ** 2) * (1 + 0.1 * depth) ** 2;
  return [power, power * (width[0] ** 2 + width[1] ** 2) * (rpm === 2 ? (1 - wet) ** 2 : 1)];
}

/** dB that make up for it. */
export function levelFor(raw, fit) {
  const { mid, side } = Array.isArray(fit?.mid) ? fit : TYPICAL;
  let before = 1e-12, after = 1e-12;
  BANDS.forEach((hz, i) => {
    const [m, s] = kept(hz, raw), a = mid[i] === undefined ? 0 : 10 ** (mid[i] / 10), b = side[i] === undefined ? 0 : 10 ** (side[i] / 10);
    before += a + b;
    after += a * m + b * s;
  });
  return Math.round(100 * Math.min(6, Math.max(-6, 10 * Math.log10(before / after)))) / 100;
}

// ---- listening

function weigh(x, rate) {
  const shelf = () => { const k = Math.tan((Math.PI * 1681.974450955533) / rate), high = 10 ** (3.999843853973347 / 20), band = high ** 0.4996667741545416, q = 0.7071752369554196, a = 1 + k / q + k * k; return [(high + (band * k) / q + k * k) / a, (2 * (k * k - high)) / a, (high - (band * k) / q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a]; };
  const cut = () => { const k = Math.tan((Math.PI * 38.13547087602444) / rate), q = 0.5003270373238773, a = 1 + k / q + k * k; return [1, -2, 1, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a]; };
  let y = x;
  for (const [b0, b1, b2, a1, a2] of [shelf(), cut()]) {
    const z = new Float32Array(y.length);
    let p = 0, q = 0;
    for (let i = 0; i < y.length; i++) { const v = b0 * y[i] + p; p = b1 * y[i] - a1 * v + q; q = b2 * y[i] - a2 * v; z[i] = v; }
    y = z;
  }
  return y;
}
const lufs = (power) => -0.691 + 10 * Math.log10(power + 1e-12);

const SIZE = 2048;
function fft(re, im) {
  for (let i = 1, j = 0; i < SIZE; i++) { let bit = SIZE >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let size = 2; size <= SIZE; size <<= 1) {
    const half = size >> 1, angle = (-2 * Math.PI) / size;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(angle * k), s = Math.sin(angle * k);
      for (let i = k; i < SIZE; i += size) { const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
}

/** What a stereo sound holds, or null when there is nothing to hear. */
export function fitTo([l, r], rate) {
  const y = [weigh(l, rate), weigh(r, rate)], step = Math.round(rate / 10), tenths = [];
  let peak = 0;
  for (const x of [l, r]) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let at = 0; at + step <= l.length; at += step) { let sum = 0; for (const x of y) for (let i = at; i < at + step; i++) sum += x[i] * x[i]; tenths.push(sum / step); }
  const wide = tenths.map((_, i) => { const part = tenths.slice(i, i + 4); return part.reduce((a, b) => a + b, 0) / part.length; }), mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
  const heard = wide.filter((p) => lufs(p) > -70);
  if (!heard.length) return null;
  const loudness = lufs(mean(heard.filter((p) => lufs(p) > lufs(mean(heard)) - 10))), mid = new Float64Array(BANDS.length), side = new Float64Array(BANDS.length);
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE), window = Float64Array.from(re, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  for (let at = 0; at + SIZE <= l.length; at += SIZE) {
    // Middle and sides at once, as the two halves of one complex signal
    for (let i = 0; i < SIZE; i++) { const a = y[0][at + i], b = y[1][at + i]; re[i] = ((a + b) / 2) * window[i]; im[i] = ((a - b) / 2) * window[i]; }
    fft(re, im);
    for (let k = 1; k < SIZE / 2; k++) {
      const band = Math.round(3 * Math.log2((k * rate) / SIZE / BANDS[0]));
      if (band < 0 || band >= BANDS.length) continue;
      const c = re[k], d = im[k], e = re[SIZE - k], f = im[SIZE - k];
      mid[band] += (c + e) ** 2 + (d - f) ** 2;
      side[band] += (d + f) ** 2 + (e - c) ** 2;
    }
  }
  const all = 10 * Math.log10(mid.reduce((a, b) => a + b, 1e-20) + side.reduce((a, b) => a + b, 0)), inDb = (list) => Array.from(list, (v) => Math.max(-80, Math.round(10 * (10 * Math.log10(v + 1e-20) - all)) / 10));
  const round = (v) => Math.round(v * 10) / 10;
  return { loudness: round(loudness), peak: round(20 * Math.log10(peak + 1e-9)), mid: inDb(mid), side: inDb(side) };
}
