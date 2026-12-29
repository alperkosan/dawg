import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSessions } from '@/features/sessions/useSessions';
import SessionsUI, { SessionBar, SessionInvite } from '@/features/sessions/SessionsUI';
import MediaPanel from '@/features/media_panel/MediaPanel';
import NotificationsView from '@/features/media_panel/components/Notifications/NotificationsView';
import NavigationHeader from '@/components/layout/NavigationHeader';
import { apiClient } from '@/services/api';

vi.mock('@/features/media_panel/components/Feed/FeedView', () => ({ default: () => null }));
vi.mock('@/components/layout/SettingsMenu', () => ({ default: () => null }));
vi.mock('@/components/common/QuickAuthModal', () => ({ default: () => null }));
vi.mock('@/components/common/ProjectSelector', () => ({ default: () => <button>Project selector</button> }));

const owner = { id: 'a', username: 'ada', displayName: 'Ada', online: true };
const peer = { id: 'b', username: 'efe', displayName: 'Efe', online: true };
const offline = { id: 'c', username: 'can', displayName: 'Can', online: false };
const session = { id: 'r1', projectId: 'p1', title: 'Gece', ownerId: 'a', pilotId: 'a', members: [owner, peer] };
const invite = { id: 'i1', from: peer, to: owner, title: 'Gece', expiresAt: new Date(Date.now() + 90000).toISOString() };
const button = name => screen.getByRole('button', { name });
const click = element => act(async () => { fireEvent.click(element); });
const state = () => useSessions.getState();
const update = changes => act(() => useSessions.setState(changes));
const page = (contents, path = '/media') => render(<MemoryRouter initialEntries={[path]}>{contents}</MemoryRouter>);
const initial = useSessions.getState();

beforeEach(() => {
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ isGuest: false, user: owner, isAuthenticated: true });
  const actions = Object.fromEntries(['searchPeople', 'loadProjects', 'invite', 'accept', 'decline', 'cancel',
    'requestControl', 'setFreeControl', 'handoff', 'end', 'leave', 'rejoin', 'clearError'].map(key => [key, vi.fn().mockResolvedValue(true)]));
  useSessions.setState({
    ...actions, watchUser: vi.fn(() => vi.fn()), people: [owner, peer, offline],
    projects: [{ id: 'p1', title: 'Gece', version: 2 }], incoming: [], outgoing: [],
    busy: false, error: null, connected: true, ready: true, session: null, saveState: 'saved',
  });
});
afterEach(() => {
  cleanup();
  useSessions.setState(initial, true);
  useAuthStore.setState({ user: null, isGuest: true, isAuthenticated: false });
  vi.restoreAllMocks();
});

it('shows online and offline people and sends an invitation for the selected private project', async () => {
  page(<MediaPanel />);
  await click(screen.getByRole('tab', { name: 'Sessions' }));
  expect(screen.getByText('Çevrimdışı')).toBeInTheDocument();
  expect(screen.queryByText('Ada')).toBeNull();
  expect(screen.queryByRole('button', { name: /Can/ })).toBeNull();
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '@efe' } });
  expect(screen.queryByText('Can')).toBeNull();
  await click(button('Stüdyoya davet et · Efe'));
  expect(state().loadProjects).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p1' } });
  await click(button('Davet gönder'));
  expect(state().invite).toHaveBeenCalledWith(peer.id, 'p1');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps card presence live and blocks sending if the invited person goes offline', async () => {
  const unwatch = vi.fn();
  state().watchUser.mockReturnValue(unwatch);
  const { unmount } = page(<SessionInvite person={peer} />);
  expect(state().watchUser).toHaveBeenCalledWith(peer.id);
  await click(button('Stüdyoya davet et · Efe'));
  expect(screen.getByRole('combobox').value).toBe('new');
  update({ people: [{ ...peer, online: false }] });
  expect(button('Davet gönder')).toBeDisabled();
  expect(state().invite).not.toHaveBeenCalled();
  update({ people: [peer] });
  await click(button('Davet gönder'));
  expect(state().invite).toHaveBeenCalledWith(peer.id, 'new');
  unmount();
  expect(unwatch).toHaveBeenCalledOnce();
});

it('shows incoming and outgoing actions and hides expired invites', async () => {
  update({ incoming: [invite, { ...invite, title: 'Eski', id: 'expired', expiresAt: '2001-01-01T00:00:00Z' }] });
  page(<SessionsUI />);
  expect(screen.queryByText('Eski')).toBeNull();
  expect(screen.getByText(/otomatik olarak etiketlenirsin/)).toBeInTheDocument();
  await click(button('Katıl'));
  expect(state().accept).toHaveBeenCalledWith('i1');
  await click(button('Reddet'));
  expect(state().decline).toHaveBeenCalledWith('i1');
  update({ incoming: [], outgoing: [{ ...invite, from: owner, to: peer }] });
  await click(button('Daveti iptal et'));
  expect(state().cancel).toHaveBeenCalledWith('i1');
});

it('only explicit actions accept a notification, never a click on the message', async () => {
  update({ incoming: [invite] });
  vi.spyOn(apiClient, 'getNotifications').mockResolvedValue({ notifications: [{
    id: 'n1', type: 'studio_invite', isRead: false, createdAt: new Date().toISOString(),
    data: { inviteId: invite.id, fromUsername: peer.username, projectTitle: invite.title }
  }] });
  const mark = vi.spyOn(apiClient, 'markNotificationAsRead').mockResolvedValue({});
  page(<NotificationsView />);
  await click(await screen.findByText('Gece'));
  expect(mark).toHaveBeenCalledWith('n1');
  expect(state().accept).not.toHaveBeenCalled();
  expect(screen.getByText(/otomatik olarak etiketlenirsin/)).toBeInTheDocument();
  await click(button('Katıl'));
  expect(state().accept).toHaveBeenCalledWith('i1');
});

it('replaces regular save and project controls with the shared session header and offers handoff', async () => {
  update({ session: { ...session, requestedBy: peer.id } });
  page(<><NavigationHeader /><SessionsUI /></>, '/daw?project=p1&session=r1');
  expect(screen.queryByText('Project selector')).toBeNull();
  expect(screen.queryByTitle('Kaydet')).toBeNull();
  expect(screen.queryByText('Oturuma dön')).toBeNull();
  expect(screen.getByText('Efe kontrol istiyor')).toBeInTheDocument();
  await click(button('Kontrolü devret'));
  expect(state().handoff).toHaveBeenCalledOnce();
  await click(button('Oturumu bitir'));
  expect(screen.getByText(/katkıda bulunanlar otomatik olarak etiketlenir/)).toBeInTheDocument();
  await click(button('Kaydet ve bitir'));
  expect(state().end).toHaveBeenCalledWith(true);
});

it('prevents saving under another pilot and requires a second explicit confirmation to discard', async () => {
  page(<SessionBar session={{ ...session, pilotId: peer.id }} />);
  await click(button('Kontrol iste'));
  expect(state().requestControl).toHaveBeenCalledOnce();
  await click(button('Oturumu bitir'));
  expect(button('Kaydet ve bitir')).toBeDisabled();
  await click(button('Kaydetmeden bitir…'));
  expect(state().end).not.toHaveBeenCalled();
  expect(screen.queryByText(/otomatik olarak etiketlenir/)).toBeNull();
  await click(button('Değişiklikleri sil'));
  expect(state().end).toHaveBeenCalledWith(false);
});

it('lets the owner recover from an offline pilot and removes handoff after the guest leaves', async () => {
  const { rerender } = render(<SessionBar session={{ ...session, pilotId: peer.id, members: [owner, { ...peer, online: false }] }} />);
  await click(button('Kontrolü geri al'));
  expect(state().handoff).toHaveBeenCalledOnce();
  rerender(<SessionBar session={{ ...session, members: [owner] }} />);
  expect(screen.getByText(/Katılımcı ayrıldı/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Kontrolü devret' })).toBeNull();
});

it('guests can leave without ending or discarding the owner’s project', async () => {
  useLocaleStore.setState({ locale: 'en' });
  useAuthStore.setState({ user: peer });
  page(<SessionBar session={session} />);
  await click(button('Leave session'));
  expect(screen.getByText(/tagged automatically/)).toBeInTheDocument();
  await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave' }));
  expect(state().leave).toHaveBeenCalledOnce();
  expect(state().end).not.toHaveBeenCalled();
});

it('resumes an active session from Media without sending a second invitation', async () => {
  update({ session });
  page(<SessionsUI />);
  await click(button('Oturuma dön'));
  expect(state().rejoin).toHaveBeenCalledOnce();
});

it('defaults to moderated control and lets only the owner change it without stealing focus', async () => {
  const { rerender } = render(<SessionBar session={session} />);
  const toggle = screen.getByRole('switch', { name: 'Serbest kontrol' });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  toggle.focus();
  await click(toggle);
  expect(state().setFreeControl).toHaveBeenCalledWith(true);
  update({ busy: true });
  await click(toggle);
  expect(state().setFreeControl).toHaveBeenCalledOnce();
  expect(toggle).toHaveFocus();
  update({ busy: false });
  rerender(<SessionBar session={{ ...session, freeControl: true }} />);
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(toggle).toHaveFocus();
  await click(toggle);
  expect(state().setFreeControl).toHaveBeenLastCalledWith(false);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('offers direct takeover in free mode and reports handoff inline without double sending', async () => {
  useAuthStore.setState({ user: peer });
  const free = { ...session, freeControl: true };
  const { rerender } = render(<SessionBar session={free} />);
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.getByText('Devralmak için stüdyoya tıkla')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Ada · Moderatör/ })).toHaveAttribute('data-pilot', 'true');
  await click(button('Kontrolü al'));
  expect(state().requestControl).toHaveBeenCalledOnce();
  rerender(<SessionBar session={{ ...free, requestedBy: peer.id }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Kontrol geçiyor');
  await click(button('Kontrolü al'));
  expect(state().requestControl).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(<SessionBar session={{ ...free, pilotId: peer.id }} />);
  expect(screen.getByRole('img', { name: /Efe/ })).toHaveAttribute('data-pilot', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('Kontrol sende');
});

it('does not ask the pilot to confirm an automatic handoff', async () => {
  render(<SessionBar session={{ ...session, freeControl: true, requestedBy: peer.id }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Kontrol geçiyor');
  expect(screen.queryByText(/kontrol istiyor/)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  await click(button('Kontrolü devret'));
  expect(state().handoff).not.toHaveBeenCalled();
});
