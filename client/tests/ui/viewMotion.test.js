import { describe, it, expect } from 'vitest';
import { moveView, settleZoom, wheelAxis, wheelZoom, zoomTo } from '@/lib/ui/viewMotion';

const limits = { min: 0.1, max: 10, size: 100000, visible: 1000 };
const view = (more) => {
  const v = { scrollX: 500, scrollY: 0, zoomX: 1, zoomY: 1, ...more };
  return { ...v, targetScrollX: v.scrollX, targetScrollY: v.scrollY, targetZoomX: v.zoomX, targetZoomY: v.zoomY };
};
const run = (v, each = () => {}) => {
  let frames = 0;
  while (moveView(v) && frames < 200) { frames++; each(v); }
  return frames;
};

describe('zooming a timeline', () => {
  it('keeps what lies under the pointer there, in every frame', () => {
    const v = view();
    zoomTo(v, 'x', 0.4, 300, limits);
    run(v, () => expect(v.scrollX + 300).toBeCloseTo(800 * v.zoomX, 6));
    expect(v.zoomX).toBe(0.4);
    expect(v.held).toEqual({});
  });

  it('moves in steps that shrink and comes to rest', () => {
    const v = view();
    zoomTo(v, 'x', 2, 0, limits);
    const seen = [1];
    const frames = run(v, () => seen.push(v.zoomX));
    expect(frames).toBeGreaterThan(5);
    expect(frames).toBeLessThan(30);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(moveView(v)).toBe(false);
  });

  it('leads back with as many notches out as in', () => {
    const notch = (deltaY) => wheelZoom({ deltaX: 0, deltaY });
    expect(notch(-100) * notch(100)).toBeCloseTo(1, 12);
    expect(notch(-100)).toBeGreaterThan(1);
    expect(wheelZoom({ deltaX: 100, deltaY: 0 })).toBe(notch(100)); // Shift turns the wheel sideways
  });

  it('stays inside the content and the limits', () => {
    const v = view({ scrollX: 0 });
    zoomTo(v, 'x', 0.001, 900, limits);
    run(v);
    expect(v.zoomX).toBe(0.1);
    expect(v.scrollX).toBe(0);
  });

  it('uses the same keys everywhere', () => {
    expect(wheelAxis({ shiftKey: false, altKey: false })).toBe('x');
    expect(wheelAxis({ shiftKey: true, altKey: false })).toBe('y');
    expect(wheelAxis({ shiftKey: false, altKey: true })).toBe('y');
  });

  it('gives way when the position is set from outside', () => {
    const v = view();
    zoomTo(v, 'x', 3, 100, limits);
    moveView(v);
    settleZoom(v);
    v.scrollX = v.targetScrollX = 42;
    expect(moveView(v)).toBe(false);
    expect([v.zoomX, v.scrollX]).toEqual([3, 42]);
  });
});
