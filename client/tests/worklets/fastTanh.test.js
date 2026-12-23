import { it, expect } from 'vitest';
import { fastTanh } from '../../public/worklets/fast-tanh.js';

it('follows Math.tanh to within 2e-6, through 0 and past the table', () => {
  let worst = 0;
  for (let x = -12; x <= 12; x += 0.00137) worst = Math.max(worst, Math.abs(fastTanh(x) - Math.tanh(x)));
  expect(worst).toBeLessThan(2e-6);
  expect(fastTanh(0)).toBe(0);
  expect(fastTanh(1e-5) / 1e-5).toBeCloseTo(1, 4);
  expect([fastTanh(Infinity), fastTanh(-Infinity)]).toEqual([1, -1]);
});
