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
    'requestControl', 'setFreeControl', 'handoff', 'setMemberRole', 'removeMember', 'end', 'leave', 'rejoin', 'clearError'].map(key => [key, vi.fn().mockResolvedValue(true)]));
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

const listener = { id: 'd', displayName: 'Deniz', username: 'deniz', role: 'listener', online: true };
const editor = { id: 'e', displayName: 'Emir', username: 'emir', role: 'editor', online: true };
const room = { ...session, capacity: 8, members: [
  { ...owner, role: 'owner' }, listener, { ...peer, role: 'editor' }, editor, { ...offline, role: 'editor' },
] };

it('sends a listener invitation from Media and never offers contribution credits for listening', async () => {
  page(<><SessionInvite person={peer} /><SessionsUI /></>);
  await click(button('Stüdyoya davet et · Efe'));
  expect(screen.getByRole('radio', { name: 'Editör' })).toBeChecked();
  await click(screen.getByRole('radio', { name: 'Dinleyici' }));
  await click(button('Davet gönder'));
  expect(state().invite).toHaveBeenCalledWith(peer.id, 'new', 'listener');
  update({ incoming: [{ ...invite, role: 'listener' }] });
  expect(screen.getByText('Dinleyici')).toBeInTheDocument();
  expect(screen.getByText(/sohbete katılabilirsin/)).toBeInTheDocument();
  expect(screen.queryByText(/etiketlenirsin/)).toBeNull();
});

it('lets the pilot choose an online editor and targets the requester directly when one is waiting', async () => {
  const { rerender } = render(<SessionBar session={room} />);
  await click(button('Kontrolü devret'));
  expect(state().handoff).not.toHaveBeenCalled();
  const dialog = within(screen.getByRole('dialog', { name: 'Katılımcılar' }));
  expect(dialog.getByText('5 / 8 kişi')).toBeInTheDocument();
  expect(dialog.getAllByRole('button', { name: /Kontrolü devret ·/ })).toHaveLength(2);
  expect(dialog.queryByRole('button', { name: /Kontrolü devret · (Can|Deniz|Ada)/ })).toBeNull();
  await click(button('Kontrolü devret · Emir'));
  expect(state().handoff).toHaveBeenCalledWith(editor.id);
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(<SessionBar session={{ ...room, requestedBy: peer.id }} />);
  expect(screen.getByText('Efe kontrol istiyor')).toBeInTheDocument();
  await click(button('Kontrolü devret'));
  expect(state().handoff).toHaveBeenLastCalledWith(peer.id);
});

it('allows only the owner to manage roles, protects the current pilot and confirms removal', async () => {
  const { rerender } = render(<SessionBar session={{ ...room, pilotId: editor.id }} />);
  await click(button('Katılımcılar'));
  expect(screen.queryByRole('combobox', { name: /Rol · (Emir|Ada)/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Odadan çıkar.*(Emir|Ada)/ })).toBeNull();
  const role = screen.getByRole('combobox', { name: 'Rol · Deniz' });
  expect(role).toHaveValue('listener');
  fireEvent.change(role, { target: { value: 'editor' } });
  expect(state().setMemberRole).toHaveBeenCalledWith(listener.id, 'editor');
  await click(button('Odadan çıkar… · Efe'));
  expect(state().removeMember).not.toHaveBeenCalled();
  await click(button('Odadan çıkar · Efe'));
  expect(state().removeMember).toHaveBeenCalledWith(peer.id);
  act(() => useAuthStore.setState({ user: editor }));
  rerender(<SessionBar session={{ ...room, pilotId: editor.id }} />);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button', { name: /Odadan çıkar|Davet et/ })).toBeNull();
  await click(button('Kontrolü devret · Ada'));
  expect(state().handoff).toHaveBeenCalledWith(owner.id);
});

it('allows the owner to recover from an offline pilot even when other members are online', async () => {
  render(<SessionBar session={{ ...room, pilotId: offline.id }} />);
  expect(screen.getByText('Can çevrimdışı')).toBeInTheDocument();
  await click(button('Kontrolü geri al'));
  expect(state().handoff).toHaveBeenCalledWith(owner.id);
  expect(state().requestControl).not.toHaveBeenCalled();
});

it('limits listeners to watching, listening, chat and leaving in free-control rooms', async () => {
  useAuthStore.setState({ user: listener });
  render(<SessionBar session={{ ...room, pilotId: editor.id, freeControl: true }} />);
  expect(screen.getByText('Kontrol · Emir')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Emir · Editör/ })).toHaveAttribute('data-pilot', 'true');
  expect(screen.getByText('Dinleyici')).toBeInTheDocument();
  expect(screen.queryByText(/Devralmak için/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Kontrol/ })).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(button(/Dinlemeyi/)).toBeEnabled();
  expect(button('Oda sohbeti')).toBeEnabled();
  await click(button('Katılımcılar'));
  expect(screen.queryByRole('button', { name: /Kontrol|Odadan çıkar|Davet et/ })).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  await click(button('Kapat'));
  await click(button('Oturumdan ayrıl'));
  expect(screen.queryByText(/etiketlenir/)).toBeNull();
  await click(button('Ayrıl'));
  expect(state().leave).toHaveBeenCalledOnce();
});

it('invites online non-members into the same room, filters pending invitations and cancels one', async () => {
  const sent = { ...invite, sessionId: room.id, from: owner, to: editor, role: 'editor' };
  const other = { ...invite, id: 'external', sessionId: 'elsewhere', from: owner, to: listener };
  update({ people: [owner, peer, editor, listener, offline], outgoing: [sent, other] });
  render(<SessionBar session={session} />);
  const toggle = button('Katılımcılar');
  toggle.focus();
  await click(toggle);
  expect(button('Daveti iptal et · Emir')).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Daveti iptal et · Deniz' })).toBeNull();
  await click(button('Davet et'));
  expect(screen.getByRole('radio', { name: 'Dinleyici' })).toBeChecked();
  expect(screen.getAllByRole('button', { name: /Davet et ·/ })).toHaveLength(1);
  await click(button('Davet et · Deniz'));
  expect(state().invite).toHaveBeenCalledWith(listener.id, undefined, 'listener', session.id);
  await click(screen.getByRole('radio', { name: 'Editör' }));
  await click(button('Davet et · Deniz'));
  expect(state().invite).toHaveBeenLastCalledWith(listener.id, undefined, 'editor', session.id);
  expect(state().loadProjects).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '@emir' } });
  expect(screen.queryByRole('button', { name: /Davet et ·/ })).toBeNull();
  await click(button('Daveti iptal et · Emir'));
  expect(state().cancel).toHaveBeenCalledWith(sent.id);
  await click(button('Kapat'));
  expect(toggle).toHaveFocus();
  expect(state().searchPeople).toHaveBeenLastCalledWith('');
});

it('keeps the roster and pending cancellations available at capacity without offering new invites', async () => {
  const members = [...room.members, ...[1, 2, 3].map(n => ({ ...listener, id: 'x' + n, displayName: 'X' + n }))];
  update({ outgoing: [{ ...invite, sessionId: room.id, from: owner, to: { id: 'z', username: 'yeni' } }] });
  render(<SessionBar session={{ ...room, members }} />);
  expect(button('Katılımcılar')).toHaveTextContent('+5');
  await click(button('Katılımcılar'));
  expect(screen.getByText('8 / 8 kişi')).toBeInTheDocument();
  expect(screen.getByText('Oda dolu')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Davet et' })).toBeNull();
  expect(button('Daveti iptal et · yeni')).toBeEnabled();
});

it('allows a new request if the previous requester goes offline and responds to role changes', async () => {
  useAuthStore.setState({ user: peer });
  const { rerender } = render(<SessionBar session={{ ...room, requestedBy: editor.id }} />);
  await click(button('Kontrol iste'));
  expect(state().requestControl).not.toHaveBeenCalled();
  rerender(<SessionBar session={{ ...room, requestedBy: offline.id }} />);
  await click(button('Kontrol iste'));
  expect(state().requestControl).toHaveBeenCalledOnce();
  const members = room.members.map(m => m.id === peer.id ? { ...m, role: 'listener' } : m);
  rerender(<SessionBar session={{ ...room, freeControl: true, members }} />);
  expect(screen.queryByRole('button', { name: /Kontrol/ })).toBeNull();
  expect(screen.getByText('Dinleyici')).toBeInTheDocument();
  rerender(<SessionBar session={{ ...room, freeControl: true }} />);
  expect(button('Kontrolü al')).toBeEnabled();
});

it.each([false, true])('requests control in the dialog and waits for the draft (free=%s)', async freeControl => {
  const room = { ...session, freeControl, pilotId: peer.id };
  const ui = render(<SessionBar session={room} />);
  await click(button('Oturumu bitir'));
  await click(button('Kontrolü geri al'));
  expect(state().requestControl).toHaveBeenCalledOnce();
  ui.rerender(<SessionBar session={{ ...room, requestedBy: owner.id }} />);
  expect(button('Kontrolü geri al')).toBeDisabled();
  expect(button('Kaydet ve bitir')).toBeDisabled();
  update({ blocked: true });
  ui.rerender(<SessionBar session={session} />);
  expect(button('Kaydet ve bitir')).toBeDisabled();
  update({ blocked: false });
  await click(button('Kaydet ve bitir'));
  expect(state().end).toHaveBeenCalledWith(true);
});

it('reclaims an offline editor directly from the end dialog', async () => {
  useLocaleStore.setState({ locale: 'en' });
  render(<SessionBar session={{ ...session, pilotId: offline.id, members: [owner, offline] }} />);
  await click(button('End session'));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/last synced draft/)).toBeInTheDocument();
  await click(dialog.getByRole('button', { name: 'Take back control' }));
  expect(state().handoff).toHaveBeenCalledWith(owner.id);
  expect(state().requestControl).not.toHaveBeenCalled();
  expect(button('Save and end')).toBeDisabled();
});
