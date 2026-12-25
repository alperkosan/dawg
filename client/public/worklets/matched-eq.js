// Reference: biquads matched to the analog curve (after M. Vicanek, "Matched Second Order Digital Filters", 2016)
const sq = (x) => x * x;
/** |H|^2 of the analog filter; w = f / f0, A = 10^(dB/40) */
function power(type, w, A, Q) {
  const w2 = w * w, d = w2 / (Q * Q);
  switch (type) {
    case 'peaking': return (sq(1 - w2) + d * A * A) / (sq(1 - w2) + d / (A * A));
    case 'lowshelf': return A * A * (sq(A - w2) + A * d) / (sq(1 - A * w2) + A * d);
    case 'highshelf': return A * A * (sq(1 - A * w2) + A * d) / (sq(A - w2) + A * d);
    case 'lowpass': return 1 / (sq(1 - w2) + d);
  }
}

/** Clamp the knob before applying dynamic reduction, which can take a cut below -24 dB. */
export function matchedEQ(type, frequency, gain, q, sampleRate, reduction = 0) {
  const bell = type === 'peaking';
  const low = type === 'lowshelf';
  const high = type === 'highshelf';
  if (!bell && !low && !high && type !== 'lowpass' && type !== 'highpass' && type !== 'notch') {
    return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
  }
  const f = Math.max(20, Math.min(20000, frequency));
  const Q = Math.max(0.1, Math.min(18, q));
  const db = Math.max(-24, Math.min(24, gain)) - reduction;

  // Design the lower-pole shelf direction or bell boost, then invert directly for its mirror.
  const invert = high ? db > 0 : (bell || low) && db < 0;
  const w0 = 2 * Math.PI * f / sampleRate;
  const p1 = sq(Math.sin(w0 / 2)), p0 = 1 - p1;
  if (type === 'highpass') {
    // Keep both DC zeros. Fit the denominator instead: analog low-frequency
    // asymptote, gain Q at w0 and analog gain at Nyquist (r = f / Nyquist).
    const r = w0 / Math.PI;
    const nyquist = Math.sqrt(sq(1 - r * r) + sq(r / Q));
    // Near Nyquist at high Q the three constraints can imply unstable poles.
    // Relax only the asymptote, bounding |delta| by r/Q < 1/Q.
    const dc = Math.max(w0 * w0 / 4, p1 * (nyquist - r / Q) / p0);
    const delta = nyquist - p0 * dc / p1;
    const damping = Math.sqrt(p1 / p0 * (1 / (Q * Q) - delta * delta));
    const b = 1 / (dc + nyquist + damping);
    return { b0: b, b1: -2 * b, b2: b, a1: 2 * b * (dc - nyquist), a2: 1 - 2 * b * damping };
  }

  const A = bell || low || high ? 10 ** ((invert ? -db : db) / 40) : 1;
  const wp = low ? w0 / Math.sqrt(A) : high ? w0 * Math.sqrt(A) : w0;
  const z = bell ? 1 / (2 * A * Q) : 1 / (2 * Q);
  const e = Math.exp(-z * wp), a2 = e * e;
  const a1 = -2 * e * (z <= 1 ? Math.cos(Math.sqrt(1 - z * z) * wp) : Math.cosh(Math.sqrt(z * z - 1) * wp));

  // Keep the same poles at unity so existing dynamic filter state decays continuously.
  if ((bell || low || high) && db === 0) return { b0: 1, b1: a1, b2: a2, a1, a2 };
  if (type === 'notch') {
    const c = -2 * Math.cos(w0);
    const k = (1 + a1 + a2) / (2 + c);
    return { b0: k, b1: k * c, b2: k, a1, a2 };
  }

  const A0 = sq(1 + a1 + a2), A1 = sq(1 - a1 + a2), A2 = -4 * a2;
  const p2 = 4 * p0 * p1;
  const D = A0 * p0 + A1 * p1 + A2 * p2;

  // Match analog power at DC, Nyquist and the band, then factor the numerator.
  const B0 = A0 * power(type, 0, A, Q);
  const B1 = A1 * power(type, Math.PI / w0, A, Q);
  const B2 = (D * power(type, 1, A, Q) - B0 * p0 - B1 * p1) / p2;
  const r0 = Math.sqrt(B0), r1 = Math.sqrt(B1), W = (r0 + r1) / 2;
  const b0 = (W + Math.sqrt(Math.max(0, W * W + B2))) / 2;
  const b1 = (r0 - r1) / 2;
  const b2 = -B2 / (4 * b0);
  if (invert) return { b0: 1 / b0, b1: a1 / b0, b2: a2 / b0, a1: b1 / b0, a2: b2 / b0 };
  return { b0, b1, b2, a1, a2 };
}
