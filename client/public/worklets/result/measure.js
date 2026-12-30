// The picture and the solver use the same hit boundaries.
export let SR = 44100;
export function setRate(rate) {
  SR = globalThis.sampleRate = rate;
  K = weights();
  hop = Math.round(rate / 10);
}
export const BLOCK = 128;
export const dB = (x) => 20 * Math.log10(Math.max(x, 1e-7));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// BS.1770 K-weighting in 100 ms blocks.
function weights() {
  const shelf = (f, G, Q) => {
    const k = Math.tan((Math.PI * f) / SR), Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416, a = 1 + k / Q + k * k;
    return [(Vh + (Vb * k) / Q + k * k) / a, (2 * (k * k - Vh)) / a, (Vh - (Vb * k) / Q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / Q + k * k) / a];
  };
  const low = (f, Q) => { const k = Math.tan((Math.PI * f) / SR), a = 1 + k / Q + k * k; return [1, -2, 1, (2 * (k * k - 1)) / a, (1 - k / Q + k * k) / a]; };
  return [shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196), low(38.13547087602444, 0.5003270373238773)];
}
let K = weights();
let hop = SR / 10;
function weighted(x) {
  const [a, b] = K, n = Math.floor(x.length / hop), g = new Float64Array(n);
  let p1 = 0, p2 = 0, q1 = 0, q2 = 0;
  for (let k = 0, i = 0; k < n; k++) {
    let t = 0;
    for (let j = 0; j < hop; j++, i++) {
      const u = a[0] * x[i] + p1; p1 = a[1] * x[i] - a[3] * u + p2; p2 = a[2] * x[i] - a[4] * u;
      const v = b[0] * u + q1; q1 = b[1] * u - b[3] * v + q2; q2 = b[2] * u - b[4] * v;
      t += v * v;
    }
    g[k] = t / hop;
  }
  return g;
}
// Mono inserts play through both speakers.
export function lufs(L, R) {
  const a = weighted(L), b = R && R !== L ? weighted(R) : a, n = a.length, p = [];
  for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < 4; j++) t += a[(i + j) % n] + b[(i + j) % n]; p.push(t / 4); }
  const mean = (l) => l.reduce((s, v) => s + v, 0) / Math.max(1, l.length), level = (v) => -0.691 + 10 * Math.log10(v + 1e-12);
  const absolute = p.filter((v) => level(v) > -70), gate = level(mean(absolute)) - 10;
  return level(mean(absolute.filter((v) => level(v) > gate)));
}

// Hold bass peaks so zero crossings do not look like gaps. Look back only: a hit must start on its beat.
export function envelope(x, spread = 0) {
  const n = Math.floor(x.length / BLOCK), z = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let m = 0;
    for (let i = k * BLOCK; i < (k + 1) * BLOCK; i++) m = Math.max(m, Math.abs(x[i]));
    z[k] = m;
  }
  if (!spread) return z;
  return z.map((_, k) => { let m = 0; for (let j = 0; j <= 2 * spread; j++) m = Math.max(m, z[(k - j + n) % n]); return m; });
}
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let l = 2; l <= n; l <<= 1) {
    const a = (-2 * Math.PI) / l, h = l >> 1;
    for (let k = 0; k < h; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k);
      for (let i = k; i < n; i += l) { const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
}
function spectrum(x, a = 0, b = x.length, size = 4096) {
  const g = new Float64Array(size / 2), re = new Float64Array(size), im = new Float64Array(size);
  let count = 0;
  for (let s = a; s + size <= b || count === 0; s += size >> 1) {
    for (let i = 0; i < size; i++) { re[i] = (x[s + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)); im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) g[k] += re[k] * re[k] + im[k] * im[k];
    count++;
  }
  const c = 1 / (count * size * size * 0.375);
  return { g: g.map((v) => v * c * 2), hz: SR / size };
}
const band = ({ g, hz }, a, b) => { let t = 1e-14; for (let k = Math.max(1, Math.ceil(a / hz)); k < Math.min(g.length, b / hz); k++) t += g[k]; return 10 * Math.log10(t); };

function highpass(x, f) {
  const w = (2 * Math.PI * f) / SR, c = Math.cos(w), windowed = Math.sin(w) / Math.SQRT2, a0 = 1 + windowed, b0 = (1 + c) / 2 / a0, a1 = (-2 * c) / a0, a2 = (1 - windowed) / a0;
  const y = new Float32Array(x.length);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + p1; p1 = -2 * b0 * x[i] - a1 * v + p2; p2 = b0 * x[i] - a2 * v; y[i] = v; }
  return y;
}

// sound: what the channel is known to play, 'drums', 'note' or 'sound'. Only without it the spectrum has to guess.
export function analyze(x, { bpm, channels, sound } = {}) {
  const t = spectrum(x), n = Math.floor(x.length / BLOCK), duration = x.length / SR;
  const total = band(t, 20, 20000), lowDb = band(t, 20, 150) - total;
  const spread = lowDb > -1.5 ? 6 : lowDb > -5 ? 3 : 0;
  const z = envelope(x, spread), z0 = envelope(x), topDb = dB(z.reduce((m, v) => Math.max(m, v), 0));
  // Detect a 5 dB onset over 45 ms. Ignore sub cycles in a bass-heavy mix.
  const zv = lowDb < -0.6 && lowDb > -2 ? envelope(highpass(x, 200)) : z0, maxDb = dB(zv.reduce((m, v) => Math.max(m, v), 0));
  const hits = [], back = Math.round(0.045 * SR / BLOCK), ahead = Math.round(0.05 * SR / BLOCK);
  for (let k = 0; k < n; k++) {
    let valley = 9, onset = 0;
    for (let j = 1; j <= back; j++) valley = Math.min(valley, zv[(k - j + n) % n]);
    for (let j = 0; j < 4; j++) onset = Math.max(onset, zv[(k + j) % n]);
    if (dB(onset) - dB(valley) < 5 || dB(onset) < maxDb - 30) continue;
    const last = hits.at(-1);
    let peakDb = 0;
    for (let j = 0; j < ahead; j++) peakDb = Math.max(peakDb, zv[(k + j) % n]);
    if (last && (k - last.k) * BLOCK / SR < 0.09) continue;
    if (last) {
      let recent = 0; for (let j = 2; j < back; j++) recent = Math.max(recent, zv[(k - j + n) % n]);
      if (dB(peakDb) < dB(recent) + 1.5) continue;
    }
    hits.push({ k, t: (k * BLOCK) / SR });
  }
  if (hits.length > 1 && (hits[0].k + n - hits.at(-1).k) * BLOCK / SR < 0.09) hits.pop();
  if (!hits.length) {
    const k = z0.indexOf(Math.max(...z0));
    hits.push({ k, t: k * BLOCK / SR });
  }
  hits.forEach((v, i) => {
    v.index = i;
    v.gap = i + 1 < hits.length ? hits[i + 1].t - v.t : hits[0].t + duration - v.t;
    // Classify the new sound by subtracting the spectrum just before the onset.
    const N = x.length, windowed = (s) => { const p = new Float32Array(2048); for (let j = 0; j < 2048; j++) p[j] = x[(s + j + 4 * N) % N]; return spectrum(p, 0, 2048, 2048); };
    const b = windowed(v.k * BLOCK), previous = windowed(v.k * BLOCK - 2300);
    b.g = b.g.map((g, j) => Math.max(0, g - previous.g[j]));
    const T = band(b, 20, 20000), low = band(b, 20, 160) - T, high = band(b, 4000, 20000) - T;
    const drum = high > -1.5 ? 'hat' : high > -14 ? 'snare' : low > -3.5 ? 'kick' : null;
    v.kind = sound === 'drums' ? drum || 'hit' : lowDb > -0.6 ? 'bass' : drum === 'hat' ? drum : sound || drum || 'note';
    v.peakDb = peak(x, v);
  });
  const main = hits.filter((v) => v.kind !== 'hat');
  // An S is still no hit to work on, but it is no hat either
  if (sound && sound !== 'drums') hits.forEach((v) => { if (v.kind === 'hat') v.kind = sound; });
  return { duration, bpm, spread, lowDb, envelope: z, topDb, lufs: lufs(...channels), hits, main: main.length ? main : hits };
}
// Stop before the next hit.
export function peak(x, v) {
  const n = x.length, last = Math.round(Math.min(0.13, v.gap - 0.004) * SR);
  let m = 0;
  for (let i = -90; i < last; i++) { const a = Math.abs(x[(v.k * BLOCK + i + n) % n]); if (a > m) m = a; }
  return dB(m);
}
export function power(x, v, a = 0.02, b = 0.25) {
  const n = x.length, i0 = v.k * BLOCK + Math.round(a * SR), i1 = v.k * BLOCK + Math.round(Math.min(b, v.gap - 0.004) * SR);
  let t = 0;
  for (let i = i0; i < i1; i++) t += x[i % n] ** 2;
  return 10 * Math.log10(t / Math.max(1, i1 - i0) + 1e-14);
}
