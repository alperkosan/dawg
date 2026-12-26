import { describe, expect, it } from 'vitest';
import { bendTo, curveHit, curveView, dragPoint, dropPoint, handleOf, insertPoint, straighten, toggleHold } from '@/lib/automation/curveGestures';
import { curveAt } from '@/lib/automation/songAutomation';

const ramp = [{ time: 0, value: 0 }, { time: 8, value: 1 }];
const area = { x: 100, y: 20, width: 160, height: 80 };
const view = curveView(area, 20);

describe('the hand on a curve', () => {
  it('puts a point where it was pointed at, and keeps it between its neighbours', () => {
    const { points, index } = insertPoint(ramp, { time: 4, value: 0.9 });
    expect(index).toBe(1);
    expect(curveAt(points, 4)).toBeCloseTo(0.9);
    expect(dragPoint(points, 1, { time: 20, value: 2 })[1]).toMatchObject({ time: 8, value: 1 });
    expect(dragPoint(points, 1, { time: -3, value: -1 })[1]).toMatchObject({ time: 0, value: 0 });
  });

  it('keeps the last point', () => {
    expect(dropPoint(ramp, 0)).toHaveLength(1);
    expect(dropPoint([ramp[0]], 0)).toHaveLength(1);
  });

  it('bends a way through the place it is taken to, also downwards', () => {
    expect(curveAt(bendTo(ramp, 0, 0.8), 4)).toBeCloseTo(0.8, 1);
    const down = [{ time: 0, value: 1 }, { time: 8, value: 0.2 }];
    expect(curveAt(bendTo(down, 0, 0.4), 4)).toBeCloseTo(0.4, 1);
    expect(curveAt(straighten(bendTo(ramp, 0, 0.8), 0), 4)).toBeCloseTo(0.5);
    expect(curveAt(toggleHold(ramp, 0), 7.9)).toBe(0);
  });

  it('is caught where it is drawn: a point before a handle before the line', () => {
    expect(curveHit(ramp, view, view.x(0) + 3, view.y(0) - 2, area)).toEqual({ kind: 'point', index: 0 });
    const handle = handleOf(ramp, 0, view);
    expect(curveHit(ramp, view, handle.x, handle.y, area)).toEqual({ kind: 'bend', index: 0 });
    expect(curveHit(ramp, view, view.x(2), view.y(0.25), area)).toEqual({ kind: 'line' });
    expect(curveHit(ramp, view, view.x(1), view.y(0.9), area)).toBeNull();
  });

  it('shows the part of the curve that is left after a cut', () => {
    const cut = curveView(area, 20, 4);
    expect(cut.x(4)).toBe(area.x);
    expect(cut.time(area.x)).toBe(4);
  });
});
