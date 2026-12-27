/** Loudness as BS.1770 hears it, of the layers of a sound and of any mix of them. */
import { BLOCK } from './engines.js';

export const LAYERS = 5; // near, far, echo, room, breath

function weighting(rate) {
  const shelf = (f, gain, Q) => {
    const k = Math.tan((Math.PI * f) / rate), high = 10 ** (gain / 20), band = high ** 0.4996667741545416, a = 1 + k / Q + k * k;
    return [(high + (band * k) / Q + k * k) / a, (2 * (k * k - high)) / a, (high - (band * k) / Q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / Q + k * k) / a];
  };
  const cut = (f, Q) => { const k = Math.tan((Math.PI * f) / rate), a = 1 + k / Q + k * k; return [1, -2, 1, (2 * (k * k - 1)) / a, (1 - k / Q + k * k) / a]; };
  return [shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196), cut(38.13547087602444, 0.5003270373238773)];
}

export function weighted(x, rate) {
  const y = new Float32Array(x.length), [a, b] = weighting(rate);
  let p1 = 0, p2 = 0, q1 = 0, q2 = 0;
  for (let i = 0; i < x.length; i++) {
    const u = a[0] * x[i] + p1;
    p1 = a[1] * x[i] - a[3] * u + p2;
    p2 = a[2] * x[i] - a[4] * u;
    const v = b[0] * u + q1;
    q1 = b[1] * u - b[3] * v + q2;
    q2 = b[2] * u - b[4] * v;
    y[i] = v;
  }
  return y;
}

const loudness = (power) => -0.691 + 10 * Math.log10(power + 1e-12);

/** Which 100 ms parts count: 400 ms windows above -70 LUFS and above 10 LU below the mean of those. */
function gate(powers) {
  const n = powers.length, wide = powers.map((_, i) => {
    let sum = 0, count = 0;
    for (let j = i; j < Math.min(n, i + 4); j++) { sum += powers[j]; count++; }
    return sum / count;
  });
  const mean = (list) => list.reduce((s, v) => s + v, 0) / Math.max(1, list.length);
  const heard = wide.filter((v) => loudness(v) > -70);
  if (!heard.length) return null;
  const limit = loudness(mean(heard)) - 10;
  return wide.map((v) => loudness(v) > Math.max(-70, limit));
}

/** Integrated loudness of a stereo sound, or null when there is nothing to hear. */
export function lufs(x, rate) {
  const part = Math.round(rate / 10), y = x.map((ch) => weighted(ch, rate)), powers = [];
  for (let at = 0; at + part <= y[0].length; at += part) {
    let sum = 0;
    for (const ch of y) for (let i = at; i < at + part; i++) sum += ch[i] * ch[i];
    powers.push(sum / part);
  }
  const open = gate(powers);
  if (!open) return null;
  let sum = 0, count = 0;
  powers.forEach((_, i) => { if (open[i]) for (let j = i; j < Math.min(powers.length, i + 4); j++) { sum += powers[j]; count++; } });
  return loudness(sum / count);
}

/**
 * The power of every pair of layers over the parts that count: 15 numbers, from which the loudness of any mix follows at once.
 * `levels`: the mix that decides which parts count.
 */
export function pairs(layers, levels, rate) {
  const part = Math.round(rate / 10), n = Math.floor(layers[0][0].length / part), y = layers.map((l) => l.map((ch) => weighted(ch, rate)));
  const tables = [], powers = [];
  for (let b = 0; b < n; b++) {
    const table = new Float64Array(15);
    let k = 0, power = 0;
    for (let i = 0; i < LAYERS; i++) for (let j = i; j < LAYERS; j++) {
      let sum = 0;
      for (let ch = 0; ch < 2; ch++) { const p = y[i][ch], q = y[j][ch]; for (let s = b * part; s < (b + 1) * part; s += 2) sum += p[s] * q[s]; }
      table[k++] = (2 * sum) / part;
      power += (i === j ? 1 : 2) * levels[i] * levels[j] * ((2 * sum) / part);
    }
    tables.push(table);
    powers.push(power);
  }
  const open = gate(powers);
  if (!open) return null;
  const out = new Float64Array(15), weight = new Float64Array(n);
  open.forEach((on, i) => { if (on) for (let j = i; j < Math.min(n, i + 4); j++) weight[j]++; });
  const total = weight.reduce((s, v) => s + v, 0);
  tables.forEach((table, b) => { for (let k = 0; k < 15; k++) out[k] += (table[k] * weight[b]) / total; });
  return Array.from(out, (v) => +v.toPrecision(5));
}

/** A prepared chain at the start of its own time: the same work gives the same result, whatever was done before it. */
export function rewind(chain, beat, bpm) {
  globalThis.currentTime = 0;
  chain.sync(beat, 0, (beat * 60) / bpm);
}

/** Runs a whole sound through a chain. `events` of the song in frames; the latency is taken off. */
export function render(chain, x, { strokes = [], chords = [], beat = 0, perBeat }, latency) {
  const n = x[0].length, layers = [0, 1, 2, 3].map(() => [new Float32Array(n), new Float32Array(n)]), input = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  let s = 0, c = 0;
  for (let at = 0; at < n + latency; at += BLOCK) {
    globalThis.currentTime = at / chain.rate;
    for (let ch = 0; ch < 2; ch++) { input[ch].fill(0); if (at < n) input[ch].set(x[ch].subarray(at, Math.min(n, at + BLOCK))); }
    const events = { strokes: [], chords: [] };
    for (; s < strokes.length && strokes[s] < at + BLOCK; s++) events.strokes.push({ at: strokes[s] - at, gap: (strokes[s + 1] ?? 0) - strokes[s] > 0 ? strokes[s + 1] - strokes[s] : 0, seed: Math.round((beat + strokes[s] / perBeat) * 96) });
    for (; c < chords.length && chords[c] < at + BLOCK; c++) events.chords.push(chords[c] - at);
    chain.run(input, events, beat + at / perBeat, perBeat);
    [chain.near, chain.far, chain.echo, chain.room].forEach((layer, l) => {
      for (let ch = 0; ch < 2; ch++) for (let i = Math.max(0, latency - at); i < BLOCK && at + i - latency < n; i++) layers[l][ch][at + i - latency] = layer[ch][i];
    });
  }
  return layers;
}
