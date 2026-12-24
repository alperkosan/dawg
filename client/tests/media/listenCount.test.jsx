import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProjectCard from '@/features/media_panel/components/Feed/ProjectCard';
import { apiClient } from '@/services/api.js';
import { getMediaPlayer, resetMediaPlayer } from '@/lib/media/MediaPlayer';

const project = { id: 'p1', title: 'Gece', previewAudioUrl: '/a.wav', stats: { views: 4 }, author: { id: 'u1', username: 'neon' } };

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 }))));
afterEach(() => { cleanup(); resetMediaPlayer(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('pressing play counts as one listen, going on after a pause does not', async () => {
  const count = vi.spyOn(apiClient, 'countPlay').mockResolvedValue({ plays: 5 });
  render(<MemoryRouter><ProjectCard project={project} /></MemoryRouter>);
  const player = getMediaPlayer();
  player.currentUrl = project.previewAudioUrl;
  expect(count).not.toHaveBeenCalled();
  for (const event of ['play', 'pause', 'play']) await act(async () => player._notifyListeners(event));
  expect(count.mock.calls).toEqual([['p1']]);
  expect(screen.getByTestId('listens').textContent).toBe('5');
});
