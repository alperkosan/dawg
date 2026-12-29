import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { studioRequest } from '@/features/sessions/sessionTransport';
import { availableEditors, canEditSession, memberRole } from '@/features/sessions/sessionRoles';
import {
  bindWorkspace, protectCurrentProject, receiveSession, startSessions, useSessions,
} from '@/features/sessions/useSessions';

vi.mock('@/features/sessions/sessionTransport', () => ({ studioRequest: vi.fn() }));
vi.mock('@/lib/project/pendingSaves', () => ({ savesDone: vi.fn() }));

const owner = { id: 'host', role: 'owner', online: true };
const first = { id: 'one', role: 'editor', online: true };
const second = { id: 'two', role: 'editor', online: true };
const listener = { id: 'fan', role: 'listener', online: true };
const room = {
  id: 'r', projectId: 'song', ownerId: owner.id, pilotId: owner.id, requestedBy: null, freeControl: true,
  epoch: 2, seq: 9, rosterVersion: 4, capacity: 8, members: [owner, first, second, listener],
};
const state = () => useSessions.getState();
const navigate = vi.fn();
const workspace = { send: vi.fn(), point: vi.fn(), flush: vi.fn(), hasRevision: () => true };
let signOut, unbind;

function start(user = owner.id, session = room) {
  signOut = startSessions(user, navigate);
  useSessions.setState({ session, ready: true, connected: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  unbind = bindWorkspace(workspace);
});
afterEach(() => {
  signOut?.();
  unbind();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('preserves legacy editor roles while denying absent members and excluding offline editors', () => {
  const old = { ownerId: 'host', members: [{ id: 'host' }, { id: 'one' }] };
  expect(memberRole(old, 'host')).toBe('owner');
  expect(memberRole(old, 'one')).toBe('editor');
  expect(canEditSession(old, 'two')).toBe(false);
  expect(availableEditors({ ...room, members: [owner, first, { ...second, online: false }, listener] }, 'host')).toEqual([first]);
});

it('invites into the active room without opening or saving a project and cancels only that invitation', async () => {
  start();
  const guard = vi.fn(() => false);
  const release = protectCurrentProject(guard);
  const existing = { id: 'previous', sessionId: room.id };
  const invite = { id: 'next', sessionId: room.id, role: 'listener' };
  useSessions.setState({ outgoing: [existing] });
  studioRequest.mockResolvedValueOnce({ invite }).mockResolvedValueOnce({ ok: true });
  try {
    expect(await state().invite('late', undefined, 'listener', 'r')).toBe(true);
    expect(studioRequest).toHaveBeenCalledWith('/invites',
      { toUserId: 'late', projectId: 'song', role: 'listener', sessionId: 'r' }, expect.anything());
    expect(state().outgoing).toEqual([invite, existing]);
    expect(await state().cancel('next')).toBe(true);
    expect(state().outgoing).toEqual([existing]);
    expect(await state().invite('late', 'new')).toBe(false);
    expect(await state().invite('late', 'elsewhere')).toBe(false);
    expect(await state().invite('late', undefined, 'editor', 'stale')).toBe(false);
    expect(await state().invite('fan')).toBe(false);
    expect(await state().accept('elsewhere')).toBe(false);
    receiveSession({ ...room, capacity: 4 });
    expect(await state().invite('late')).toBe(false);
    expect(studioRequest).toHaveBeenCalledTimes(2);
    expect(guard).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  } finally { release(); }
});

it('accepts a listener invitation and rejoins the same room without gaining control', async () => {
  start('fan', null);
  studioRequest.mockResolvedValueOnce({ session: room });
  expect(await state().accept('invitation')).toBe(true);
  expect(await state().rejoin()).toBe(true);
  expect(navigate.mock.calls).toEqual([['/daw?project=song&session=r'], ['/daw?project=song&session=r']]);
  expect(await state().requestControl()).toBe(false);
  expect(studioRequest).toHaveBeenCalledOnce();
});

it('blocks every listener write, including a stale pilot label and direct store calls, but allows leaving', async () => {
  start(listener.id, { ...room, pilotId: listener.id });
  state().sendPointer({ epoch: 2 });
  state().sendView({ epoch: 2 });
  await state().saveDraft();
  expect(await state().handoff('one')).toBe(false);
  expect(await state().requestControl()).toBe(false);
  expect(await state().passControl()).toBe(false);
  expect(await state().setFreeControl(true)).toBe(false);
  expect(await state().invite('other')).toBe(false);
  expect(await state().setMemberRole('two', 'listener')).toBe(false);
  expect(await state().removeMember('one')).toBe(false);
  expect(await state().end(true)).toBe(false);
  expect(studioRequest).not.toHaveBeenCalled();
  expect(workspace.send).not.toHaveBeenCalled();
  expect(workspace.point).not.toHaveBeenCalled();
  expect(workspace.flush).not.toHaveBeenCalled();
  studioRequest.mockResolvedValueOnce({ ok: true });
  expect(await state().leave()).toBe(true);
  expect(state().session).toBeNull();
});

it('promotes and removes members, ignoring an older roster on the exact same draft', async () => {
  start();
  const promoted = { ...room, members: [owner, first, second, { ...listener, role: 'editor' }], rosterVersion: 5 };
  const remaining = { ...room, members: [owner, first, second], requestedBy: 'two', rosterVersion: 6 };
  studioRequest.mockResolvedValueOnce({ session: promoted }).mockResolvedValueOnce({ session: remaining });
  expect(await state().setMemberRole('fan', 'editor')).toBe(true);
  expect(canEditSession(state().session, 'fan')).toBe(true);
  expect(await state().removeMember('fan')).toBe(true);
  receiveSession(promoted);
  expect(state().session).toEqual(remaining);
  expect(await state().removeMember('host')).toBe(false);
  expect(await state().setMemberRole('two', 'owner')).toBe(false);
  expect(studioRequest.mock.calls.map(([path, body]) => [path, body])).toEqual([
    ['/sessions/r/members/fan/role', { epoch: 2, role: 'editor' }],
    ['/sessions/r/members/fan/remove', { epoch: 2 }],
  ]);
});

it('applies a role change immediately, rejects stale requests and exits when membership ends', async () => {
  start(first.id);
  state().sendPointer({ epoch: 2 });
  receiveSession({ ...room, rosterVersion: 5, members: [owner, { ...first, role: 'listener' }, second, listener] });
  receiveSession(room);
  state().sendPointer({ epoch: 2 });
  expect(workspace.point).toHaveBeenCalledOnce();
  expect(await state().requestControl()).toBe(false);
  receiveSession({ ...room, rosterVersion: 6, requestedBy: second.id });
  expect(await state().requestControl()).toBe(false);
  receiveSession({ ...room, rosterVersion: 7, members: [owner, second, listener] });
  expect(state()).toMatchObject({ session: null, ready: false });
  expect(studioRequest).not.toHaveBeenCalled();
});

it('requires an explicit recipient in a group and sends only the selected editor after flush', async () => {
  start();
  expect(await state().handoff()).toBe(false);
  expect(await state().handoff('fan')).toBe(false);
  expect(workspace.flush).not.toHaveBeenCalled();
  workspace.flush.mockImplementationOnce(() => receiveSession({ ...room, seq: 10 }));
  studioRequest.mockResolvedValueOnce({ session: { ...room, pilotId: 'two', epoch: 3, seq: 10 } });
  expect(await state().handoff('two')).toBe(true);
  expect(studioRequest).toHaveBeenCalledWith('/sessions/r/handoff', { epoch: 2, seq: 10, toUserId: 'two' }, expect.anything());
  expect(state().session.pilotId).toBe('two');
  expect(await state().setMemberRole('two', 'listener')).toBe(false);
  expect(await state().removeMember('two')).toBe(false);
});

it('pins automatic transfer to the same request across the final save', async () => {
  start(owner.id, { ...room, requestedBy: 'one' });
  workspace.flush.mockImplementationOnce(() => receiveSession({ ...room, requestedBy: 'two', rosterVersion: 5 }));
  expect(await state().passControl()).toBe(false);
  expect(studioRequest).not.toHaveBeenCalled();
  studioRequest.mockResolvedValueOnce({ session: { ...room, rosterVersion: 6, pilotId: 'two', epoch: 3 } });
  expect(await state().passControl()).toBe(true);
  expect(studioRequest).toHaveBeenCalledWith('/sessions/r/pass', { epoch: 2, seq: 9, toUserId: 'two' }, expect.anything());
});

it('lets the owner reclaim a disconnected pilot without choosing another editor', async () => {
  start('host', { ...room, pilotId: 'one', members: [owner, { ...first, online: false }, second, listener] });
  expect(await state().handoff('two')).toBe(false);
  studioRequest.mockResolvedValueOnce({ session: { ...room, epoch: 3 } });
  expect(await state().handoff()).toBe(true);
  expect(studioRequest).toHaveBeenCalledWith('/sessions/r/handoff', { epoch: 2, seq: 9, toUserId: 'host' }, expect.anything());
});

it('allows a new request when the previous editor went offline', async () => {
  start('one', { ...room, requestedBy: 'two', members: [owner, first, { ...second, online: false }, listener] });
  studioRequest.mockResolvedValueOnce({ session: { ...room, requestedBy: 'one', rosterVersion: 5 } });
  expect(await state().requestControl()).toBe(true);
  expect(studioRequest).toHaveBeenCalledWith('/sessions/r/request', { epoch: 2 }, expect.anything());
});

it('does not navigate again after adding a listener to a running room', async () => {
  start();
  const invite = { id: 'next', sessionId: 'r', projectId: 'song', role: 'listener' };
  studioRequest.mockResolvedValueOnce({ invite }).mockResolvedValueOnce({ session: {
    ...room, rosterVersion: 5, members: [...room.members, { id: 'late', role: 'listener' }],
  }, outgoing: [] });
  expect(await state().invite('late', undefined, 'listener')).toBe(true);
  await vi.advanceTimersByTimeAsync(2500);
  expect(state().session.members.at(-1).id).toBe('late');
  expect(state().outgoing).toEqual([]);
  expect(navigate).not.toHaveBeenCalled();
});

it('ignores an old directory response that predates the current membership', async () => {
  const sync = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(sync.promise);
  start('one');
  await vi.advanceTimersByTimeAsync(0);
  const renewed = { ...room, rosterVersion: 7, members: [owner, { ...first, joinedAt: 'again' }] };
  expect(receiveSession(renewed)).toBe(true);
  expect(receiveSession(room)).toBe(false);
  sync.resolve({ session: null, incoming: [], outgoing: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(state().session).toEqual(renewed);
});

it('explains an unexpected return to Media when membership ends', async () => {
  history.replaceState(null, '', '/daw?session=r');
  try {
    start(first.id);
    studioRequest.mockResolvedValueOnce({ session: null });
    await vi.advanceTimersByTimeAsync(1);
    expect(navigate).toHaveBeenCalledWith('/media', { replace: true });
    expect(state().error).toMatch(/Medya|Media/);
    state().clearError();
    expect(state().error).toBeNull();
  } finally {
    history.replaceState(null, '', '/');
  }
});
