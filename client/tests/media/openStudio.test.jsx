import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectCard from '@/features/media_panel/components/Feed/ProjectCard';
import { menuPlace } from '@/features/media_panel/components/Feed/menuPlace';
import { apiClient } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';

const project = { id: 'p1', title: 'Gece', stats: {}, author: { id: 'u1', username: 'neon' } };
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address').textContent;
const card = () => render(<MemoryRouter initialEntries={['/media']}><ProjectCard project={project} /><Address /></MemoryRouter>);
const click = (element) => act(async () => { fireEvent.click(element); });

beforeEach(() => { sessionStorage.clear(); vi.spyOn(apiClient, 'showToast').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAuthStore.setState({ user: null }); });

describe('from a song into the studio', () => {
  it('opens that song at once, without the screen in front of the studio', async () => {
    const { container } = card();
    await click(container.querySelector('.project-card__studio-link'));
    expect(address()).toBe('/daw?project=p1');
    expect(sessionStorage.getItem('daw-auto-start')).toBe('true');
  });

  it('a remix opens the copy, not the original', async () => {
    vi.spyOn(apiClient, 'createRemix').mockResolvedValue({ remixProject: { id: 'r1', title: 'Gece (Remix)' }, isNew: true });
    useAuthStore.setState({ user: { id: 'me' } });
    const { container } = card();
    await click(container.querySelector('.quick-actions__trigger'));
    await click(document.querySelectorAll('.quick-actions__item')[1]);
    expect(address()).toBe('/daw?project=r1');
    expect(sessionStorage.getItem('daw-auto-start')).toBe('true');
  });
});

describe('the menu of a song', () => {
  it('opens below its button, above it at the bottom of the window', () => {
    expect(menuPlace({ top: 100, bottom: 130 }, 280, 700)).toBe(136);
    expect(menuPlace({ top: 600, bottom: 630 }, 280, 700)).toBe(314);
  });
  it('stays inside a window that is too low for either', () => {
    expect(menuPlace({ top: 150, bottom: 180 }, 280, 320)).toBe(32);
    expect(menuPlace({ top: 100, bottom: 130 }, 280, 200)).toBe(8);
  });
});
