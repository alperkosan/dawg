import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSessions } from '@/features/sessions/useSessions';
import { SessionBar } from '@/features/sessions/SessionsUI';
import { ROOM_MESSAGE_LIMIT, useRoomChat } from '@/features/sessions/useRoomChat';
import { useRoomAudio } from '@/features/sessions/useRoomAudio';

const owner = { id: 'a', displayName: 'Ada', online: true };
const peer = { id: 'b', username: 'efe', online: true };
const room = { id: 'r1', ownerId: 'a', pilotId: 'a', title: 'Gece', members: [owner, peer], freeControl: true };
const saved = [useAuthStore, useSessions, useRoomChat, useRoomAudio].map(store => [store, store.getState()]);
const button = name => screen.getByRole('button', { name });
const input = () => screen.getByRole('textbox');
const message = { userId: 'b', text: 'Bir daha?', clientId: 'c1', id: 1, createdAt: '2026-12-30T12:13:14Z' };
const chat = () => useRoomChat.getState();

beforeEach(() => {
  useAuthStore.setState({ user: peer });
  useLocaleStore.setState({ locale: 'tr' });
  useSessions.setState({ session: room, ready: true, connected: true, requestControl: vi.fn() });
  useRoomChat.setState({
    messages: [], open: false, unread: 0, error: null, send: vi.fn(() => true), retry: vi.fn(),
    setOpen: open => useRoomChat.setState({ open, unread: 0 }),
  });
  useRoomAudio.setState({ listening: true, status: 'idle', setListening: vi.fn() });
});
afterEach(() => {
  cleanup();
  saved.forEach(([store, state]) => store.setState(state, true));
  vi.restoreAllMocks();
});

it('keeps guest chat local, clears unread, restores focus and retains a draft only in the same room', () => {
  useRoomChat.setState({ unread: 7 });
  const editor = vi.fn();
  const { rerender } = render(<div onKeyDown={editor}><SessionBar session={room} /></div>);
  const trigger = button(/Oda sohbeti · 7 okunmamış/);
  expect(trigger).toHaveTextContent('7');
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(trigger).not.toHaveTextContent('7');
  expect(screen.getByRole('dialog')).toHaveAttribute('data-session-ui');
  expect(screen.getByRole('dialog')).toHaveAttribute('data-session-chat');
  expect(screen.getByText(/yalnızca bu oturum boyunca/)).toBeInTheDocument();
  expect(input()).toHaveFocus();
  fireEvent.change(input(), { target: { value: 'Davullar' } });
  fireEvent.keyDown(input(), { key: ' ' });
  fireEvent.keyDown(input(), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  expect(editor).not.toHaveBeenCalled();
  expect(useSessions.getState().requestControl).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  expect(input()).toHaveValue('Davullar');
  rerender(<div onKeyDown={editor}><SessionBar session={{ ...room, id: 'r2' }} /></div>);
  expect(input()).toHaveValue('');
});

it('supports Enter, multiline text and IME, retaining the draft on a rejected send', () => {
  useRoomChat.setState({ open: true });
  render(<SessionBar session={room} />);
  const field = input();
  expect(field).toHaveAttribute('maxlength', String(ROOM_MESSAGE_LIMIT));
  expect(button('Gönder')).toBeDisabled();
  fireEvent.change(field, { target: { value: '  ' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.change(field, { target: { value: 'Bir\niki' } });
  expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(true);
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  expect(chat().send).not.toHaveBeenCalled();
  chat().send.mockReturnValueOnce(false);
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(chat().send).toHaveBeenCalledWith('Bir\niki');
  expect(field).toHaveValue('Bir\niki');
  fireEvent.click(button('Gönder'));
  expect(chat().send).toHaveBeenCalledTimes(2);
  expect(field).toHaveValue('');
  expect(field).toHaveFocus();
});

it('shows the sender, clock, delivery and retry, then keeps only history when the guest leaves', () => {
  useAuthStore.setState({ user: owner });
  useRoomChat.setState({ open: true, messages: [message, { ...message, id: null, clientId: 'c2',
    userId: 'a', text: 'Olur', status: 'pending' }] });
  const { rerender } = render(<SessionBar session={room} />);
  const log = within(screen.getByRole('log'));
  expect(log.getByText('efe')).toBeInTheDocument();
  expect(log.getByText('Ada')).toBeInTheDocument();
  expect(log.getAllByText(/^\d\d:\d\d$/)).toHaveLength(2);
  expect(log.getByText(/Gönderiliyor/)).toBeInTheDocument();
  act(() => useRoomChat.setState({ error: 'Bağlantı kesildi', messages: [message, { ...chat().messages[1], status: 'failed' }] }));
  expect(screen.getByRole('alert')).toHaveTextContent('Bağlantı kesildi');
  fireEvent.click(button('Tekrar dene'));
  expect(chat().retry).toHaveBeenCalledWith('c2');
  rerender(<SessionBar session={{ ...room, members: [owner] }} />);
  expect(log.getByText('Bir daha?')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Tekrar dene')).toBeNull();
  expect(screen.getByText(/Yalnızca geçmişi/)).toBeInTheDocument();
});

it('enables blocked audio through a user gesture, mutes locally and follows the pilot role', () => {
  useRoomAudio.setState({ status: 'blocked' });
  const { setListening } = useRoomAudio.getState();
  const { rerender } = render(<SessionBar session={room} />);
  fireEvent.click(button('Dinlemeyi aç'));
  expect(setListening).toHaveBeenCalledWith(true);
  act(() => useRoomAudio.setState({ status: 'playing' }));
  fireEvent.click(button('Dinlemeyi kapat'));
  expect(setListening).toHaveBeenLastCalledWith(false);
  act(() => useRoomAudio.setState({ listening: false, status: 'idle' }));
  expect(button('Dinlemeyi aç')).toHaveAttribute('aria-pressed', 'false');
  rerender(<SessionBar session={{ ...room, pilotId: 'b' }} />);
  expect(screen.queryByRole('button', { name: /Dinlemeyi/ })).toBeNull();
  expect(screen.getByRole('group', { name: 'Ortak dinleme' })).toBeInTheDocument();
  expect(useSessions.getState().requestControl).not.toHaveBeenCalled();
});

it('keeps listener chat writable and identifies multiple authors after one editor leaves', () => {
  const guest = { id: 'c', displayName: 'Can', role: 'listener', online: true };
  const group = { ...room, members: [owner, peer, guest] };
  useAuthStore.setState({ user: guest });
  useSessions.setState({ session: group });
  useRoomChat.setState({ open: true, messages: [message, { ...message, id: 2, userId: owner.id, text: 'Tamam' }] });
  const { rerender } = render(<SessionBar session={group} />);
  const log = within(screen.getByRole('log'));
  expect(log.getByText('efe')).toBeInTheDocument();
  expect(log.getByText('Ada')).toBeInTheDocument();
  rerender(<SessionBar session={{ ...group, members: [owner, guest] }} />);
  fireEvent.change(input(), { target: { value: 'Dinliyorum' } });
  fireEvent.click(button('Gönder'));
  expect(chat().send).toHaveBeenCalledWith('Dinliyorum');
  expect(useSessions.getState().requestControl).not.toHaveBeenCalled();
});

it('preserves drafts across role changes but clears them on rejoining the same room', () => {
  useRoomChat.setState({ open: true });
  const sameRoom = (joinedAt, role) => ({ ...room, members: [owner, { ...peer, joinedAt, role }] });
  const { rerender } = render(<SessionBar session={sameRoom('2026-12-29T12:00:00Z', 'editor')} />);
  fireEvent.change(input(), { target: { value: 'Özel not' } });
  rerender(<SessionBar session={sameRoom('2026-12-29T12:00:00Z', 'listener')} />);
  expect(input()).toHaveValue('Özel not');
  rerender(<SessionBar session={sameRoom('2026-12-29T13:00:00Z', 'listener')} />);
  expect(input()).toHaveValue('');
});
