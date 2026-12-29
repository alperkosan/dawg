import { describe, expect, it } from 'vitest';
import { songZoom } from '@/features/arrangement_v2/hooks/useArrangementCanvas';

describe('opening view of the arrangement', () => {
  it.each([[1152, 660, 176, 13], [520, 410, 176, 13], [210, 300, 2048, 8]])(
    'fits the full timeline and real tracks into %i × %i', (width, height, beats, tracks) => {
      const { zoomX, zoomY } = songZoom(width, height, beats, tracks);
      expect(zoomX * 48 * beats).toBeCloseTo(width - 32);
      expect(zoomY * 80 * tracks).toBeLessThanOrEqual(height);
      expect(zoomY * 80 * (tracks + 1)).toBeGreaterThan(height);
    }
  );

  it('keeps short songs and dense sessions readable', () => {
    expect(songZoom(1800, 800, 1, 2)).toEqual({ zoomX: 4, zoomY: 1 });
    expect(songZoom(800, 400, 100, 100).zoomY).toBe(0.2);
  });
});
