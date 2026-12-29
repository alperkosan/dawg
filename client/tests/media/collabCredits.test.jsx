import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FeedView from '@/features/media_panel/components/Feed/FeedView';
import ProjectCard from '@/features/media_panel/components/Feed/ProjectCard';
import InteractionsView from '@/features/media_panel/components/Interactions/InteractionsView';
import { useSessions } from '@/features/sessions/useSessions';
import { apiClient } from '@/services/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const author = { id: 'a', username: 'ada' };
const lead = { id: 'b', username: 'neon', displayName: 'Efe S.', avatarUrl: '/efe.jpg' };
const bass = { id: 'c', username: 'sub', displayName: 'Can' };
const solo = { id: 'p1', title: 'Tek', author };
const collab = { id: 'p2', title: 'Gece', author, collaborators: [lead, bass] };
const initialSessions = useSessions.getState();
const initialUser = useAuthStore.getState();
const page = content => render(<MemoryRouter>{content}</MemoryRouter>);

beforeEach(() => {
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ isGuest: false, user: author, isAuthenticated: true });
  useSessions.setState({
    connected: true, people: [{ ...lead, online: true }, { ...bass, online: false }],
    watchUser: vi.fn(() => vi.fn()), loadProjects: vi.fn(), invite: vi.fn().mockResolvedValue(true),
  });
});
afterEach(() => {
  cleanup();
  useSessions.setState(initialSessions, true);
  useAuthStore.setState(initialUser, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('omits the label and profile controls on solo projects', () => {
  page(<><ProjectCard project={solo} /><ProjectCard project={{ ...solo, collaborators: [] }} /></>);
  expect(screen.queryByText('Collab')).toBeNull();
  expect(useSessions.getState().watchUser).not.toHaveBeenCalled();
});

it('opens only the selected profile and addresses a studio invite to that contributor', async () => {
  const selectProject = vi.fn();
  page(<div onClick={selectProject}><ProjectCard project={collab} /></div>);
  const { watchUser, invite } = useSessions.getState();
  expect(watchUser).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: '@neon' });
  button.focus();
  fireEvent.click(button);
  const profile = screen.getByRole('dialog', { name: /Efe S.*@neon/ });
  expect(watchUser).toHaveBeenCalledWith('b');
  expect(profile.querySelector('img')).toHaveAttribute('src', lead.avatarUrl);
  const inviteButton = within(profile).getByRole('button', { name: /Stüdyoya davet et/ });
  fireEvent.click(inviteButton);
  fireEvent(screen.getByRole('dialog', { name: 'Stüdyoya davet et' }), new Event('cancel', { cancelable: true }));
  expect(screen.getByRole('dialog')).toBe(profile);
  fireEvent.click(inviteButton);
  fireEvent.click(screen.getByRole('button', { name: 'Davet gönder' }));
  expect(invite).toHaveBeenCalledWith('b', 'new');
  expect(await screen.findByRole('dialog', { name: /Efe S.*@neon/ })).toBe(profile);
  fireEvent.click(within(profile).getByRole('button', { name: 'Kapat' }));
  expect(button).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '@sub' }));
  expect(screen.getByRole('dialog', { name: /Can.*@sub/ })).toHaveTextContent('Çevrimdışı');
  expect(selectProject).not.toHaveBeenCalled();
});

it('finds credited producers in the feed and keeps rail links independent of opening a project', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(apiClient, 'getFeed').mockResolvedValue({ projects: [solo, collab] });
  vi.spyOn(apiClient, 'getTrending').mockResolvedValue({ projects: [collab] });
  page(<FeedView />);
  expect(await screen.findAllByRole('article')).toHaveLength(2);
  const rail = within(screen.getByRole('complementary'));
  const link = rail.getByRole('button', { name: '@neon' });
  expect(link.parentElement.closest('button')).toBeNull();
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kapat' }));
  for (const value of ['@neon', 'Efe S.', 'Collab']) {
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    expect(screen.getByRole('article')).toHaveTextContent('Gece');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Trendler' }));
  expect(await screen.findByRole('button', { name: '@sub' })).toBeInTheDocument();
});

it('lists published collaborations without requiring a manual share or like', async () => {
  const load = vi.spyOn(apiClient, 'getInteractions').mockResolvedValueOnce({ projects: [] })
    .mockResolvedValue({ projects: [collab] });
  page(<InteractionsView />);
  fireEvent.click(screen.getByRole('button', { name: 'Collab' }));
  expect(await screen.findByRole('button', { name: '@neon' })).toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith('collabs', { page: 1, limit: 20 });
});

it('retains credits in the shared projects tab', async () => {
  const load = vi.spyOn(apiClient, 'getInteractions').mockResolvedValueOnce({ projects: [] })
    .mockResolvedValue({ projects: [collab] });
  page(<InteractionsView />);
  fireEvent.click(screen.getByRole('button', { name: 'Paylaşılanlar' }));
  expect(await screen.findByRole('button', { name: '@neon' })).toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith('shared', { page: 1, limit: 20 });
});
