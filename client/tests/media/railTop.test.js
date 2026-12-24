import { expect, it } from 'vitest';
import { railTop } from '@/features/media_panel/hooks/useRailTop';

it('a rail that fits stays under the top edge', () => {
  expect(railTop(900, 700)).toBe(20);
});

it('a longer rail moves along until its last row is in view', () => {
  // 1000 high in a view of 700: 320 above the top edge leaves 20 free below it
  expect(railTop(700, 1000)).toBe(-320);
});
