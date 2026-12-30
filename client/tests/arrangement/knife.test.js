import { expect, it } from 'vitest';
import { knifeCuts, knifeSpan } from '@/features/arrangement_v2/knife';

const tracks = ['a', 'b', 'c', 'd'].map((id) => ({ id, locked: id === 'c' }));
const clips = [
  ...tracks.map(({ id }) => ({ id: `${id}1`, trackId: id, startTime: 0, duration: 16 })),
  { id: 'a2', trackId: 'a', startTime: 16, duration: 16 },
  { id: 'b2', trackId: 'b', startTime: 16, duration: 16, locked: true },
];
const song = { tracks, clips, height: 50, grid: 1 };
const cut = (from, to = from, more = {}, rest = {}) =>
  knifeCuts({ from: { beat: from[0], y: from[1] }, to: { beat: to[0], y: to[1] }, slanted: false, ...more }, { ...song, ...rest })
    .map(({ clip, beat }) => [clip.id, beat]);

it('cuts only the clip that is clicked', () => {
  expect(cut([5.2, 60])).toEqual([['b1', 5]]);
  expect(cut([40, 60])).toEqual([]); // nothing there
  expect(cut([5, 900])).toEqual([]); // below the last row
});

it('cuts the rows it is dragged over, up or down, where it was pressed', () => {
  expect(cut([5.2, 10], [9, 90])).toEqual([['a1', 5], ['b1', 5]]);
  expect(cut([5.2, 190], [2, 60])).toEqual([['b1', 5], ['d1', 5]]); // c is locked
  expect(knifeSpan({ from: { y: 10 }, to: { y: 90 } }, 50)).toEqual([0, 100]);
});

it('leaves locked clips and the edges of a clip alone', () => {
  expect(cut([20, 60])).toEqual([]);
  expect(cut([15.8, 10])).toEqual([]); // the grid takes it to the seam
  expect(cut([15.8, 10], undefined, {}, { grid: 0 })).toEqual([['a1', 15.8]]);
});

it('goes slanted through the middle of the rows', () => {
  expect(cut([2, 25], [8, 175], { slanted: true })).toEqual([['a1', 2], ['b1', 4], ['d1', 8]]);
});
