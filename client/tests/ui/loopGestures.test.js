import { describe, expect, it } from 'vitest';
import { draggedLoop, loopPart, takeLoop } from '@/lib/ui/loopGestures';

const loop = { start: 8, end: 16 };
const plain = {};
const ctrl = { ctrlKey: true };

describe('setting a loop on a ruler', () => {
  it('finds the edge before the body', () => {
    expect(loopPart(loop, 8.4, 0.5)).toBe('start');
    expect(loopPart(loop, 15.8, 0.5)).toBe('end');
    expect(loopPart(loop, 12, 0.5)).toBe('body');
    expect(loopPart(loop, 20, 0.5)).toBeNull();
    expect(loopPart(null, 20, 0.5)).toBeNull();
  });

  it('leaves the playhead to a plain press, also inside the loop', () => {
    expect(takeLoop(plain, null, 4, null)).toBeNull();
    expect(takeLoop(plain, 'body', 12, loop)).toBeNull();
    expect(takeLoop(plain, 'end', 16, loop)?.part).toBe('end');
  });

  it('draws a new loop in either direction, and none without a length', () => {
    const hold = takeLoop(ctrl, null, 8, null);
    expect(draggedLoop(hold, 12, 1)).toEqual({ start: 8, end: 12 });
    expect(draggedLoop(hold, 4, 1)).toEqual({ start: 4, end: 8 });
    expect(draggedLoop(hold, -3, 1)).toEqual({ start: 0, end: 8 });
    expect(draggedLoop(hold, 8, 1)).toBeNull();
  });

  it('moves the loop up to the beginning and keeps its length', () => {
    const hold = takeLoop(ctrl, 'body', 12, loop);
    expect(draggedLoop(hold, 14, 1)).toEqual({ start: 10, end: 18 });
    expect(draggedLoop(hold, 0, 1)).toEqual({ start: 0, end: 8 });
  });

  it('never lets one edge pass the other', () => {
    expect(draggedLoop({ part: 'start', from: 8, loop }, 40, 1)).toEqual({ start: 15, end: 16 });
    expect(draggedLoop({ part: 'end', from: 16, loop }, 0, 1)).toEqual({ start: 8, end: 9 });
  });
});
