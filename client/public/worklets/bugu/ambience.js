/**
 * The air of each place: a very quiet bed behind the melody. Nothing is recorded. It carries no pitch (short or sliding events
 * and moving noise), and it closes to a loop without a seam.
 *
 *   air('street', 48000)  ->  [left, right], LOOP seconds, at -51 LUFS: 31 dB under a melody at -20
 */
import { lufs } from './measure.js';

export const LOOP = 12; // seconds
let rate = 48000;
const TAU = 2 * Math.PI;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const dicer = (t) => () => ((t = (t * 16807) % 2147483647) - 1) / 2147483646;

/** A filter on a ring: it warms up on the last 0.7 s, so the end meets the beginning. */
function sift(x, kind, hz, Q = 0.7) {
  const n = x.length, y = new Float32Array(n), moving = typeof hz === 'function' ? hz : null, k = 1 / Q;
  let g = 0, a1 = 0, a2 = 0, a3 = 0, s1 = 0, s2 = 0;
  const tune = (h) => { g = Math.tan((Math.PI * clamp(h, 15, 18000)) / rate); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; };
  tune(moving ? moving(0) : hz);
  for (let i = -Math.min(n, Math.round(0.7 * rate)); i < n; i++) {
    const j = i < 0 ? n + i : i;
    if (moving && (i & 31) === 0) tune(moving(j / n));
    const v3 = x[j] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    if (i >= 0) y[i] = kind === 'low' ? v2 : kind === 'high' ? x[j] - k * v1 - v2 : v1 * k;
  }
  return y;
}

/** A slow move that fits the loop, 0..1. */
function drift(n, r, count = 3, power = 1) {
  const parts = Array.from({ length: count }, (_, i) => [i + 1 + Math.floor(r() * 2), r() * TAU, 1 / (i + 1.2)]), total = parts.reduce((s, q) => s + q[2], 0);
  return (u) => clamp(0.5 + ((0.5 * parts.reduce((s, [k, p, g]) => s + g * Math.sin(TAU * k * u + p), 0)) / total) * 1.4) ** power;
}

const nothing = (n) => [new Float32Array(n), new Float32Array(n)];
const sides = (pan, g) => [Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * g, Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * g];

function add(y, x, gain, pan = 0, shape = null) {
  const n = x.length, [l, r] = sides(pan, gain);
  for (let i = 0; i < n; i++) { const q = shape ? shape(i / n) : 1; y[0][i] += x[i] * l * q; y[1][i] += x[i] * r * q; }
}

/** One event: f(seconds) for `seconds`, from frame p of the ring on. */
function event(y, p, seconds, f, gain = 1, pan = 0) {
  const n = y[0].length, m = Math.round(seconds * rate), [l, r] = sides(pan, gain);
  for (let i = 0; i < m; i++) { const v = f(i / rate), j = (p + i) % n; y[0][j] += v * l; y[1][j] += v * r; }
}

/** Irregular moments, one every `every` seconds on average, never closer than `apart`. */
function moments(n, r, every, apart = 0) {
  const seconds = n / rate, count = Math.max(1, Math.round(seconds / every)), list = [];
  for (let q = 0; q < count * 6 && list.length < count; q++) { const t = r() * seconds; if (list.every((z) => Math.min(Math.abs(z - t), seconds - Math.abs(z - t)) > apart)) list.push(t); }
  return list.map((t) => Math.floor(t * rate) % n);
}

/** A few reflections put the events in a place. */
function inRoom(y, delays, feedback, top) {
  for (let c = 0; c < 2; c++) {
    const x = y[c], n = x.length;
    for (const [d, g] of delays.map((q, i) => [Math.round((q + (c ? 0.0031 : 0)) * rate), feedback ** (i + 1)])) { const z = sift(x, 'low', top); for (let i = 0; i < n; i++) x[(i + d) % n] += z[i] * g; }
  }
}

/* eslint-disable */
const PLACES = {
  // An evening courtyard: plates far away, a tap, the air of rooms behind closed windows
  kitchen(n, r, g) { const y = nothing(n); const w = drift(n, r, 3, 1.5); for (const c of [-1, 1]) add(y, sift(sift(g(), 'low', 420), 'high', 110), 0.16, c * 0.8, (u) => 0.35 + 0.65 * w((u + (c > 0 ? 0.13 : 0)) % 1));
    for (const p of moments(n, r, 1.7, 0.5)) { const count = 1 + Math.floor(r() * 3), pan = r() * 1.4 - 0.7; let t = 0; for (let k = 0; k < count; k++) { const m = [0, 1, 2, 3].map(() => [1900 + 4300 * r(), 60 + 90 * r(), r()]), s = 0.25 + 0.5 * r(); event(y, (p + Math.round(t * rate)) % n, 0.09, (q) => m.reduce((v, [f, d, h]) => v + h * Math.sin(TAU * f * q) * Math.exp(-q * d), 0) * Math.min(1, q * 3000), s * 0.16, pan); t += 0.05 + 0.16 * r(); } }
    const m = moments(n, r, 7, 3)[0], su = sift(sift(g(), 'band', 1500, 0.8), 'high', 700), sp = dicer(9); add(y, su, 0.22, 0.45, (u) => { const d = (((u - m / n) % 1) + 1) % 1 * n / rate; return d < 1.7 ? Math.min(1, d * 6) * Math.min(1, (1.7 - d) * 5) * (0.5 + 0.5 * Math.abs(Math.sin(d * 37 + 3 * Math.sin(d * 11)))) : 0; }); inRoom(y, [0.031, 0.057, 0.093], 0.5, 1500); return y; },
  // Rain: fine drops, big ones from the eaves, one car on the wet road
  street(n, r, g) { const y = nothing(n), w = drift(n, r, 3); for (let k = 0; k < (n / rate) * 260; k++) { const p = Math.floor(r() * n), f = 2500 + 6500 * r(), d = 500 + 1500 * r(), s = 0.03 + 0.12 * r() ** 4; if (r() > 0.45 + 0.55 * w(p / n)) continue; event(y, p, 0.006, (q) => (r() - 0.5) * 2 * Math.exp(-q * d) * Math.sin(TAU * f * q + 1), s, r() * 2 - 1); }
    for (const p of moments(n, r, 0.24)) { const f0 = 500 + 900 * r(), s = 0.05 + 0.17 * r() ** 2; event(y, p, 0.05, (q) => Math.sin(TAU * f0 * (q + 9 * q * q)) * Math.exp(-q * 110) + (r() - 0.5) * Math.exp(-q * 700), s, r() * 1.6 - 0.8); }
    for (const c of [-1, 1]) add(y, sift(sift(g(), 'high', 900), 'low', 5200), 0.022, c * 0.9, (u) => 0.4 + 0.6 * w(u)); const m = 0.35 + 0.3 * r(), L = sift(g(), 'band', (u) => 500 + 900 * Math.exp(-((((u - m) * n) / rate / 1.1) ** 2)), 0.6), z = (k) => (u) => { const d = ((u - m) * n) / rate; return Math.exp(-((d / 1.5) ** 2)) * clamp(0.5 + (k * d) / 2.4); }; add(y, L, 0.11, -0.8, z(-1)); add(y, L, 0.11, 0.8, z(1)); return y; },
  // Harbour: water at the pier, a creaking rope, the low breath of a machine far off
  ferry(n, r, g) { const y = nothing(n); for (const p of moments(n, r, 1.25, 0.6)) { const s = 0.3 + 0.7 * r(), pan = r() * 1.5 - 0.75, f = 260 + 340 * r(); let a = 0, b = 0; event(y, p, 0.95, (q) => { const c = clamp((f * (1 + 1.4 * Math.exp(-q * 7)) * 6.28) / rate); a += c * ((r() - 0.5) * 2 - a); b += c * (a - b); return b * 5 * Math.min(1, q * 22) * Math.exp(-q * 4.4) * (0.7 + 0.3 * Math.sin(q * 43 + p)); }, s * 0.55, pan); for (let k = 0; k < 4; k++) { const f1 = 420 + 700 * r(); event(y, (p + Math.floor((0.12 + 0.5 * r()) * rate)) % n, 0.03, (q) => Math.sin(TAU * f1 * (q + 14 * q * q)) * Math.exp(-q * 130) * Math.min(1, q * 900), 0.05 * s, pan); } }
    for (const p of moments(n, r, 5.5, 2.5)) { let ph = 0; const pan = r() - 0.5; event(y, p, 0.55, (q) => { ph += (26 + 30 * Math.sin(q * 5) + 8 * Math.sin(q * 31)) / rate; const v = ph % 1; return (v < 0.06 ? (r() - 0.5) * 2 : 0) * Math.sin(Math.PI * q / 0.55); }, 0.35, pan); } const w = drift(n, r, 4); for (const c of [-1, 1]) add(y, sift(sift(g(), 'low', 150), 'high', 45), 0.35, c * 0.5, (u) => 0.3 + 0.7 * w(u)); inRoom(y, [0.083, 0.151], 0.3, 900); return y; },
  // Silence of snow: wind between the trees, snow falling from a branch
  snow(n, r, g) { const y = nothing(n); for (const c of [-1, 1]) { const w = drift(n, r, 4, 2.6), v = drift(n, r, 3); add(y, sift(sift(g(), 'band', (u) => 260 + 620 * v(u), 0.75), 'high', 160), 0.6, c * 0.85, (u) => 0.03 + w(u)); }
    for (const p of moments(n, r, 3.4, 1.4)) { const pan = r() * 1.6 - 0.8; let a = 0; event(y, p, 0.4, (q) => { a += 0.05 * ((r() - 0.5) * 2 - a); return a * 6 * Math.min(1, q * 60) * Math.exp(-q * 13); }, 0.3 + 0.3 * r(), pan); for (let k = 0; k < 14; k++) event(y, (p + Math.floor((0.05 + 0.5 * r() ** 2) * rate)) % n, 0.004, (q) => (r() - 0.5) * Math.exp(-q * 900), 0.05 * r(), pan + r() * 0.4 - 0.2); } return y; },
  // Under water: a muffled swirl and rising bubbles
  lake(n, r, g) { const y = nothing(n); for (const c of [-1, 1]) { const w = drift(n, r, 5, 1.6); add(y, sift(sift(g(), 'low', 230), 'high', 50), 0.5, c * 0.7, (u) => 0.12 + 0.88 * w(u)); }
    for (const p of moments(n, r, 1.5, 0.7)) { const k = 3 + Math.floor(r() * 7), pan = r() * 1.4 - 0.7; let t = 0; for (let i = 0; i < k; i++) { const f = 260 + 520 * r(), s = 0.12 + 0.2 * r(), h = 5 + 8 * r(); event(y, (p + Math.floor(t * rate)) % n, 0.075, (q) => Math.sin(TAU * f * (q + h * q * q)) * Math.sin(Math.PI * clamp(q / 0.075)) ** 0.7 * Math.exp(-q * 26), s, pan + 0.2 * r()); t += 0.035 + 0.11 * r(); } } return y; },
  // Wide water: waves that reach the far shore and draw back
  shore(n, r, g) { const y = nothing(n), k = Math.max(2, Math.round(n / rate / 4.6)); for (let i = 0; i < k; i++) { const m = (i + 0.25 * r()) / k, s = 0.6 + 0.4 * r(), pan = r() * 1.2 - 0.6, z = (u) => { const d = ((((u - m) % 1) + 1) % 1) * n / rate; return d < 4.4 ? Math.sin(Math.PI * Math.min(1, d / 1.5) / 2) ** 3 * Math.exp(-Math.max(0, d - 1.5) * 1.5) * Math.min(1, (4.4 - d) * 2) : 0; }; const x = g(), a = sift(x, 'band', (u) => 380 + 1500 * z(u), 0.5); add(y, a, 0.5 * s, pan, z); const c = sift(x, 'high', 2600); add(y, c, 0.06 * s, -pan, (u) => z(u) ** 2.2); }
    for (const p of moments(n, r, 0.5)) event(y, p, 0.02, (q) => (r() - 0.5) * Math.exp(-q * 300), 0.05 * r(), r() * 2 - 1); return y; },
  // A room: rustling sheets, air that comes and goes like a sleeper
  pillow(n, r, g) { const y = nothing(n), k = Math.max(2, 2 * Math.round(n / rate / 5)); add(y, sift(sift(g(), 'low', 900), 'high', 180), 0.22, 0.1, (u) => { const f = (u * k) % 1; return Math.sin(Math.PI * f) ** 2 * (Math.floor(u * k) % 2 ? 0.55 : 1); });
    for (const p of moments(n, r, 2.3, 1)) { const sr = 0.25 + 0.5 * r(), pan = r() * 1.2 - 0.6; let a = 0, b = 0, t = 0, h = 0; event(y, p, sr, (q) => { if (q >= t) { t = q + 0.004 + 0.02 * r(); h = r() ** 2; } const v = (r() - 0.5) * 2; a += 0.38 * (v - a); b += 0.09 * (a - b); return (a - b) * h * Math.sin(Math.PI * q / sr) ** 1.4; }, 0.34, pan); } return y; },
  // Embers: scattered crackles, sometimes a handful, a flame flickering below
  smoke(n, r, g) { const y = nothing(n); for (const p of moments(n, r, 0.85, 0.15)) { const k = r() < 0.3 ? 4 + Math.floor(9 * r()) : 1 + Math.floor(2 * r()), pan = r() * 1.2 - 0.6; let t = 0; for (let i = 0; i < k; i++) { const s = 0.1 + 0.9 * r() ** 3, d = 250 + 1400 * r(), f = 900 + 3800 * r(); event(y, (p + Math.floor(t * rate)) % n, 0.02, (q) => ((r() - 0.5) * 1.6 + 0.5 * Math.sin(TAU * f * q)) * Math.exp(-q * d), 0.4 * s, pan); t += 0.008 + 0.09 * r() ** 2; } }
    const w = drift(n, r, 5, 1.4), h = 5 * Math.round(n / rate), a = sift(sift(g(), 'low', 240), 'high', 60); add(y, a, 0.4, 0, (u) => (0.15 + 0.85 * w(u)) * (0.62 + 0.38 * Math.sin(TAU * h * u + 2.6 * Math.sin(TAU * 7 * u)))); inRoom(y, [0.041], 0.25, 2500); return y; },
  // Morning: air through an open window, a curtain that fills and lets go
  voile(n, r, g) { const y = nothing(n), l = moments(n, r, 3.1, 1.8); for (const c of [-1, 1]) { const w = drift(n, r, 4, 2.2); add(y, sift(sift(g(), 'high', 1300), 'low', (u) => 2200 + 5200 * w(u)), 0.16, c * 0.9, (u) => 0.05 + 0.95 * w(u)); }
    for (const p of l) { const pan = r() * 1.4 - 0.7; let a = 0; event(y, p, 0.8, (q) => { a += 0.022 * ((r() - 0.5) * 2 - a); return a * 9 * Math.sin(Math.PI * clamp(q / 0.8)) ** 2 * (0.6 + 0.4 * Math.sin(q * 60 + 5 * Math.sin(q * 13))); }, 0.32, pan); for (let k = 0; k < 6; k++) { let b = 0; event(y, (p + Math.floor((0.1 + 0.6 * r()) * rate)) % n, 0.05, (q) => { b += 0.3 * ((r() - 0.5) * 2 - b); return b * Math.sin(Math.PI * q / 0.05); }, 0.14 * r(), pan); } } return y; },
  // A field at night: wind crossing the grass from side to side
  sleep(n, r, g) { const y = nothing(n), k = Math.max(2, Math.round(n / rate / 5)); for (let i = 0; i < k; i++) { const m = (i + 0.3 * r()) / k, yon = r() < 0.5 ? -1 : 1, x = sift(sift(g(), 'band', 900 + 700 * r(), 0.45), 'high', 260), bi = (u) => { const d = ((((u - m) % 1) + 1) % 1) * n / rate / 4.4; return d < 1 ? Math.sin(Math.PI * d) ** 2.4 : 0; }, d = (u) => ((((u - m) % 1) + 1) % 1) * n / rate / 4.4, t = drift(n, r, 9); add(y, x, 0.36, -0.9 * yon, (u) => bi(u) * (1 - d(u)) * (0.55 + 0.45 * t((u * 6) % 1))); add(y, x, 0.36, 0.9 * yon, (u) => bi(u) * d(u) * (0.55 + 0.45 * t((u * 6) % 1))); }
    for (const p of moments(n, r, 0.8)) { let b = 0; event(y, p, 0.05, (q) => { b += 0.4 * ((r() - 0.5) * 2 - b); return b * Math.sin(Math.PI * q / 0.05) ** 2; }, 0.09 * r(), r() * 2 - 1); } return y; },
  // A frozen lake: ice cracking far away, the fine ticking of frost
  frost(n, r, g) { const y = nothing(n); for (const p of moments(n, r, 2.6, 1.1)) { const f1 = 2600 + 2200 * r(), f0 = 240 + 160 * r(), d = 16 + 14 * r(), s = 0.25 + 0.6 * r() ** 2, pan = r() * 1.6 - 0.8; let ph = 0; event(y, p, 0.34, (q) => { ph += (f0 + (f1 - f0) * Math.exp(-q * d * 1.8)) / rate; return (Math.sin(TAU * ph) * 0.6 + (r() - 0.5) * 0.7 * Math.exp(-q * 60)) * Math.exp(-q * d) * Math.min(1, q * 2500); }, 0.3 * s, pan); }
    for (const p of moments(n, r, 0.16)) { const f = 5000 + 5500 * r(), d = 700 + 1200 * r(); event(y, p, 0.007, (q) => Math.sin(TAU * f * q) * Math.exp(-q * d), 0.05 * r() ** 2, r() * 2 - 1); } for (const c of [-1, 1]) { const w = drift(n, r, 4, 2.4); add(y, sift(sift(g(), 'band', 520, 0.5), 'high', 200), 0.1, c * 0.9, (u) => w(u)); } inRoom(y, [0.127, 0.211, 0.347], 0.45, 2600); return y; },
  // A cellar: drops and the answer of the stone, water wandering in a pipe
  cellar(n, r, g) { const y = nothing(n); for (const p of moments(n, r, 0.95, 0.28)) { const f = 620 + 1100 * r(), s = 0.25 + 0.75 * r() ** 2, h = 7 + 9 * r(), pan = r() < 0.6 ? -0.45 : 0.6; event(y, p, 0.004, (q) => (r() - 0.5) * Math.exp(-q * 1400), 0.3 * s, pan); event(y, (p + Math.floor(0.012 * rate)) % n, 0.07, (q) => Math.sin(TAU * f * (q + h * q * q)) * Math.exp(-q * 62) * Math.min(1, q * 1500), 0.32 * s, pan); }
    inRoom(y, [0.037, 0.071, 0.113, 0.173], 0.62, 2100); const w = drift(n, r, 5, 3); add(y, sift(sift(g(), 'band', 700, 0.7), 'high', 300), 0.09, 0.5, (u) => 0.04 + w(u) * (0.5 + 0.5 * Math.sin(TAU * 40 * Math.round(n / rate / 4) * u + 4 * Math.sin(TAU * 9 * u)))); return y; },
};
/* eslint-enable */

export function air(id, sampleRate, seconds = LOOP) {
  rate = sampleRate;
  const n = Math.round(seconds * rate), r = dicer(7001 + 131 + [...id].reduce((s, c) => s * 7 + c.charCodeAt(0), 1) % 99991);
  for (let i = 0; i < 9; i++) r();
  let t = 11;
  const noise = () => { const q = dicer(5003 + 977 * t++), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = (q() - 0.5) * 2; return x; };
  const y = PLACES[id](n, r, noise), gain = 10 ** ((-51 - lufs(y, rate)) / 20);
  for (const ch of y) for (let i = 0; i < n; i++) ch[i] *= gain;
  return y;
}
