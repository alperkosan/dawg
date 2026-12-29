import { describe, expect, it } from 'vitest';
import { touchView } from '@/features/arrangement_v2/hooks/useTimelineTouch';

describe('touch navigation in the arrangement', () => {
  const start = { x: 80, y: 60, scrollX: 120, scrollY: 50, zoomX: 0.5, distance: 100 };
  it('pans on both axes without crossing the start', () => {
    expect(touchView({ ...start, distance: 0 }, { x: 45, y: 140, distance: 0 }, 0.1, 10))
      .toEqual({ scrollX: 155, scrollY: 0, zoomX: 0.5 });
  });
  it('keeps the beat under the moving midpoint while pinching', () => {
    const view = touchView(start, { x: 110, y: 60, distance: 200 }, 0.1, 10);
    expect(view.zoomX).toBe(1);
    expect((view.scrollX + 110) / view.zoomX).toBe((start.scrollX + start.x) / start.zoomX);
  });
  it('respects the overview and maximum zoom limits', () => {
    expect(touchView(start, { ...start, distance: 1 }, 0.1, 10).zoomX).toBe(0.1);
    expect(touchView(start, { ...start, distance: 3000 }, 0.1, 10).zoomX).toBe(10);
  });
});
