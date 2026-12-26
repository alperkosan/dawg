/** The ear of ITU-R BS.1770: what every loudness in the studio is measured with. */

/** The two K-weighting filters for any sample rate, as [b0, b1, b2, a1, a2]. */
export function kFilters(rate) {
  const shelf = () => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const vh = 10 ** (3.999843853973347 / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0,
      (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const pass = () => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  return [shelf(), pass()];
}

/** How much power K weighting leaves of a frequency. */
export function kWeight(hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  const power = (c0, c1, c2) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
  return kFilters(rate).reduce((all, [b0, b1, b2, a1, a2]) => (all * power(b0, b1, b2)) / power(1, a1, a2), 1);
}
