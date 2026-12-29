import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startRoomChat, useRoomChat } from '@/features/sessions/useRoomChat';
import { studioRequest } from '@/features/sessions/sessionTransport';
import { useSessions } from '@/features/sessions/useSessions';

vi.mock('@/features/sessions/sessionTransport', () => ({ studioRequest: vi.fn() }));
const room = { id: 'first', members: [{ id: 'me' }, { id: 'them' }], messageId: 0 };
const other = { id: 1, userId: 'them', clientId: 'from-another-tab', text: 'Dinle' };
const state = () => useRoomChat.getState();
const update = messageId => useSessions.setState({ session: { ...room, messageId } });
let close;
beforeEach(() => {
  vi.useFakeTimers();
  studioRequest.mockReset();
  update(0);
  close = startRoomChat({ roomId: 'first', userId: 'me' });
});
afterEach(() => {
  close();
  useSessions.setState({ session: null });
  vi.useRealTimers();
});

it('merges out-of-order acknowledgements without skipping the previous message', async () => {
  const ack = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(ack.promise);
  expect(state().send('  Merhaba  ')).toBe(true);
  const mine = { id: 2, userId: 'me', ...studioRequest.mock.calls[0][1] };
  expect(mine.text).toBe('Merhaba');
  expect(state().messages[0].status).toBe('pending');
  ack.resolve({ message: mine });
  await vi.advanceTimersByTimeAsync(0);
  studioRequest.mockResolvedValueOnce({ messages: [other, mine] });
  update(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(studioRequest.mock.calls[1][0]).toBe('/sessions/first/messages?afterId=0');
  expect(state().messages).toEqual([other, mine]);
  expect(state().unread).toBe(1);
  update(1);
  expect(studioRequest).toHaveBeenCalledTimes(2);
  state().setOpen(true);
  expect(state().unread).toBe(0);
});

it('recovers missed messages after disconnection and ignores duplicate notifications', async () => {
  studioRequest.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ messages: [other] });
  update(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(state().error).toBeTruthy();
  await vi.advanceTimersByTimeAsync(3000);
  update(1);
  expect(state().messages).toEqual([other]);
  expect(state().error).toBeNull();
  expect(studioRequest).toHaveBeenCalledTimes(2);
});

it('uses the original author-scoped UUID when retrying an uncertain delivery', async () => {
  studioRequest.mockRejectedValueOnce(new Error('lost'));
  state().send('Aynı mesaj');
  await vi.advanceTimersByTimeAsync(0);
  const [failed] = state().messages;
  expect(failed.status).toBe('failed');
  studioRequest.mockResolvedValueOnce({ message: { ...failed, id: 1, status: undefined } });
  expect(state().retry(failed.clientId)).toBe(true);
  expect(state().retry(failed.clientId)).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(studioRequest.mock.calls[1][1]).toEqual(studioRequest.mock.calls[0][1]);
  expect(state().messages).toHaveLength(1);
  expect(state().messages[0].id).toBe(1);
});

it('does not leak old history into another room or retain chat after closing', async () => {
  const read = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(read.promise);
  update(1);
  state().setOpen(true);
  close();
  useSessions.setState({ session: { ...room, id: 'next' } });
  close = startRoomChat({ roomId: 'next', userId: 'me' });
  read.resolve({ messages: [other] });
  await vi.advanceTimersByTimeAsync(0);
  expect(state()).toMatchObject({ messages: [], unread: 0, open: false });
  expect(studioRequest.mock.calls[0][2].aborted).toBe(true);
});

it('prevents empty, oversized and read-only submissions without a round trip', () => {
  expect(state().send('  ')).toBe(false);
  expect(state().send('k'.repeat(1001))).toBe(false);
  useSessions.setState({ session: { ...room, members: [room.members[0]] } });
  expect(state().send('too late')).toBe(false);
  expect(studioRequest).not.toHaveBeenCalled();
});

it('preserves the first visible message when a new listener joins behind a private history boundary', async () => {
  const read = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(read.promise).mockResolvedValueOnce({ messages: [{ ...other, id: 8 }] });
  const members = [{ id: 'me', role: 'listener' }, { id: 'them', role: 'owner' }, { id: 'third', role: 'editor' }];
  useSessions.setState({ session: { ...room, members, messageId: 7 } });
  useSessions.setState({ session: { ...room, members, messageId: 8 } });
  read.resolve({ messages: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(studioRequest.mock.calls[1][0]).toBe('/sessions/first/messages?afterId=7');
  expect(state().messages).toEqual([{ ...other, id: 8 }]);
  studioRequest.mockResolvedValueOnce({ message: { ...other, userId: 'me', id: 9 } });
  expect(state().send('Merhaba')).toBe(true);
  useSessions.setState({ session: { ...room, members: members.slice(1) } });
  expect(state().send('Ayrıldım')).toBe(false);
});

it('clears an earlier membership and ignores stale replies even when the same user rejoins the same room', async () => {
  const read = Promise.withResolvers();
  const join = (joinedAt, messageId, role) => useSessions.setState({ session: {
    ...room, members: [{ id: 'me', joinedAt, role }, { id: 'them', role: 'owner' }], messageId,
  } });
  studioRequest.mockResolvedValueOnce({ messages: [other] }).mockReturnValueOnce(read.promise)
    .mockResolvedValueOnce({ messages: [] });
  join('old', 1, 'editor');
  await vi.advanceTimersByTimeAsync(0);
  join('old', 2, 'listener');
  expect(state().messages).toEqual([other]);
  join('new', 2, 'listener');
  expect(studioRequest.mock.calls[1][2].aborted).toBe(true);
  expect(state()).toMatchObject({ messages: [], unread: 0 });
  read.resolve({ messages: [{ ...other, id: 2 }] });
  await vi.advanceTimersByTimeAsync(0);
  expect(state()).toMatchObject({ messages: [], unread: 0 });
});
