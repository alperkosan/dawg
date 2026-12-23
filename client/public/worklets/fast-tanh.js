/**
 * tanh from a table, for per-sample shapers. Math.tanh takes about 45 ns, which at twice the sample rate in stereo is
 * most of what a saturator costs. Off by less than 2e-6 (-114 dB), and exact at 0.
 */
const REACH = 8;                 // tanh(8) is 1 within 3e-7
const PER_UNIT = 256;
const table = new Float64Array(2 * REACH * PER_UNIT + 2);
for (let i = 0; i < table.length; i++) table[i] = Math.tanh(i / PER_UNIT - REACH);

export function fastTanh(x) {
  if (x >= REACH) return 1;
  if (x <= -REACH) return -1;
  const at = (x + REACH) * PER_UNIT;
  const i = at | 0;
  return table[i] + (table[i + 1] - table[i]) * (at - i);
}
