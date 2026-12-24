import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MediaPanel from '@/features/media_panel/MediaPanel';
import { getMediaPlayer, resetMediaPlayer } from '@/lib/media/MediaPlayer';

vi.mock('@/features/media_panel/components/Feed/FeedView', () => ({ default: () => null }));
afterEach(() => { cleanup(); resetMediaPlayer(); vi.restoreAllMocks(); });

it('a song that is playing does not follow into the studio', () => {
  const { unmount } = render(<MemoryRouter><MediaPanel /></MemoryRouter>);
  const pause = vi.spyOn(getMediaPlayer(), 'pause');
  unmount();
  expect(pause).toHaveBeenCalled();
});
