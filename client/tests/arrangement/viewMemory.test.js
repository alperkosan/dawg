import { describe, it, expect } from 'vitest';
import { isKnownSong, recallView, rememberView } from '@/features/arrangement_v2/viewMemory';

const view = { scrollX: 300, scrollY: 40, zoomX: 0.5, zoomY: 1 };

describe('where the user was in the song', () => {
  it('comes back with the window, also after tracks were added or reordered', () => {
    rememberView([{ id: 'a' }, { id: 'b' }], { ...view, targetScrollX: 9 });
    expect(recallView([{ id: 'c' }, { id: 'b' }, { id: 'a' }])).toEqual(view);
  });

  it('is not carried over to another song', () => {
    expect(isKnownSong([{ id: 'x' }])).toBe(false);
    expect(recallView([{ id: 'x' }])).toBeNull();
    rememberView([], view);
    expect(isKnownSong([{ id: 'a' }])).toBe(true);
  });
});
