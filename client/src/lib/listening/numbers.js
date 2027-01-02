export const dB = (power) => 10 * Math.log10(power + 1e-12);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
export function median(list) {
  if (!list.length) return NaN;
  const sorted = Float64Array.from(list).sort(), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}
/** How far the values usually are from their median. 1 for a normal spread of 1. */
export const spread = (list) => { const m = median(list); return list.length > 1 ? 1.4826 * median(Array.from(list, (v) => Math.abs(v - m))) : 0; };

/** Both sides together, as one channel. */
export function toMono(channels) {
  if (channels.length === 1 || channels[1] === channels[0]) return channels[0];
  const [left, right] = channels, out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) out[i] = (left[i] + right[i]) / 2;
  return out;
}

/** `length` samples from `start` on, silence where the sound has none. */
export function piece(x, start, length) {
  const out = new Float32Array(length), a = Math.max(0, start), b = Math.min(x.length, start + length);
  if (b > a) out.set(x.subarray(a, b), a - start);
  return out;
}

/** Only what lies between two frequencies, forwards and backwards, so that nothing comes later than it did. */
export function between(x, low, high, rate) {
  const out = Float64Array.from(x), top = rate * 0.47;
  const pass = (kind, hz) => {
    const w = (2 * Math.PI * Math.min(hz, top)) / rate, c = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2, a0 = 1 + alpha;
    const edge = (kind === 'low' ? 1 - c : 1 + c) / 2 / a0, b1 = (kind === 'low' ? 2 : -2) * edge, a1 = (-2 * c) / a0, a2 = (1 - alpha) / a0;
    const walk = (i, end, by) => { for (let s1 = 0, s2 = 0; i !== end; i += by) { const v = out[i], y = edge * v + s1; s1 = b1 * v - a1 * y + s2; s2 = edge * v - a2 * y; out[i] = y; } };
    walk(0, out.length, 1); walk(out.length - 1, -1, -1);
  };
  if (low > 0) pass('high', low);
  if (high < top) pass('low', high);
  return out;
}

/** Mean power around any sample, asked as often as you like. */
export function powerOf(x) {
  const sums = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sums[i + 1] = sums[i] + x[i] * x[i];
  return (from, to) => { const a = clamp(Math.round(from), 0, x.length), b = clamp(Math.round(to), 0, x.length); return b > a ? (sums[b] - sums[a]) / (b - a) : 0; };
}
