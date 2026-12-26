import { describe, it, expect } from 'vitest';
import { fadeHandleAt, fadeHandles, fadeWidths, CLIP_HEADER } from '@/features/arrangement_v2/renderers/fades';

const box = { x: 100, y: 4, width: 160 };
const clip = (more) => ({ duration: 16, fadeIn: 0, fadeOut: 0, ...more }); // 10 px per beat

describe('fades of an audio clip', () => {
  it('show no longer than they play: half the clip', () => {
    expect(fadeWidths(clip({ fadeIn: 4, fadeOut: 14 }), 10)).toEqual({ fadeIn: 40, fadeOut: 80 });
    expect(fadeWidths(clip({ fadeIn: undefined }), 10).fadeIn).toBe(0);
  });

  it('have their handle at the end of the line, under the name of the clip', () => {
    const at = fadeHandles(clip({ fadeIn: 4 }), box, 10);
    expect(at).toEqual({ y: 4 + CLIP_HEADER, fadeIn: 140, fadeOut: 252 });
  });

  it('are caught where the handle is seen, and nowhere else', () => {
    const faded = clip({ fadeIn: 4 });
    const y = 4 + CLIP_HEADER;
    expect(fadeHandleAt(faded, box, 10, 143, y)).toBe('fadeIn');
    expect(fadeHandleAt(faded, box, 10, 255, y + 6)).toBe('fadeOut');
    expect(fadeHandleAt(faded, box, 10, 104, y)).toBeNull();   // the corner is free again
    expect(fadeHandleAt(faded, box, 10, 140, 8)).toBeNull();   // the name bar moves the clip
    expect(fadeHandleAt(faded, box, 10, 140, y + 20)).toBeNull();
  });

  it('give the nearer handle when both meet in the middle', () => {
    const full = clip({ fadeIn: 8, fadeOut: 7.5 });
    expect(fadeHandleAt(full, box, 10, 179, 4 + CLIP_HEADER)).toBe('fadeIn');
    expect(fadeHandleAt(full, box, 10, 186, 4 + CLIP_HEADER)).toBe('fadeOut');
  });
});
