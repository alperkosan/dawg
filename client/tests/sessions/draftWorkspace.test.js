import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { useArrangementStore } from '@/store/useArrangementStore';
import { connectView, studioRequest } from '@/features/sessions/sessionTransport';
import { openSessionWorkspace } from '@/features/sessions/sessionWorkspace';
import { receiveSession, useSessions } from '@/features/sessions/useSessions';

vi.mock('@/features/sessions/sessionTransport', () => ({
  connectView: vi.fn(() => ({ close: vi.fn() })), studioRequest: vi.fn(),
}));
vi.mock('@/features/sessions/useRoomChat', () => ({ startRoomChat: () => vi.fn() }));
vi.mock('@/features/sessions/useRoomAudio', () => ({ startRoomAudio: () => ({ close: vi.fn() }) }));
vi.mock('@/lib/project/ProjectSerializer', () => ({
  ProjectSerializer: { serializeCurrentState: vi.fn(), isLost: () => false, openInStudio: vi.fn() },
}));
vi.mock('@/lib/project/workspaceLifetime', () => ({ replaceWorkspace: vi.fn() }));
vi.mock('@/lib/project/changeTracker', () => ({ projectFingerprint: vi.fn() }));
vi.mock('@/store/usePlaybackStore', () => ({ usePlaybackStore: { getState: () => ({ isPlaying: false }) } }));
vi.mock('@/store/useArrangementStore', () => {
  const store = { patterns: { verse: {} }, setPatternData: vi.fn() };
  return { useArrangementStore: { subscribe: () => vi.fn(), getState: () => store } };
});

const session = { id: 'studio', seq: 0, epoch: 1, pilotId: 'owner' };
const note = ['patterns', 0, 'data', 'kit', 0, 'velocity'];
const state = () => useSessions.getState();
let stop;
let draft;
async function open(user, version) {
  useSessions.setState({ session });
  studioRequest.mockResolvedValueOnce({ session, projectData: structuredClone(draft), snapshotDelta: version });
  stop = openSessionWorkspace(session.id, user, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  expect(state().ready).toBe(true);
}

beforeEach(() => {
  vi.useFakeTimers();
  draft = {
    instruments: [{ id: 'kit' }], patterns: [{ id: 'verse', data: { kit: [{ velocity: 80 }] } }],
    mixer: { tracks: [] }, arrangement: { clips: [], tracks: [] }, metadata: { bpm: 110 },
  };
  ProjectSerializer.serializeCurrentState.mockImplementation(() => ({ ...draft }));
  projectFingerprint.mockImplementation(() => JSON.stringify(draft));
});

afterEach(() => {
  stop?.();
  useSessions.setState(useSessions.getInitialState(), true);
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('serializes concurrent flushes and computes the next update from the acknowledged wire values', async () => {
  await open('owner', 1);
  const pending = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ session: { ...session, seq: 2 } });
  const hit = draft.patterns[0].data.kit[0];
  hit.velocity = 90;
  const saving = state().saveDraft();
  hit.velocity = 100;
  const second = state().saveDraft();
  const third = state().saveDraft();
  expect(studioRequest).toHaveBeenCalledTimes(2);
  pending.resolve({ session: { ...session, seq: 1 } });
  await Promise.all([saving, second, third]);
  expect(studioRequest.mock.calls.slice(1).map(([, body]) => body)).toEqual([
    { epoch: 1, seq: 0, changes: [{ op: 'set', path: note, value: 90 }] },
    { epoch: 1, seq: 1, changes: [{ op: 'set', path: note, value: 100 }] },
  ]);
  expect(state().session.seq).toBe(2);
});

it('applies a listener update without reopening audio and uses that exact base after handoff', async () => {
  await open('guest', 1);
  const next = { ...session, seq: 1 };
  studioRequest.mockResolvedValueOnce({ session: next, snapshotDelta: 1, changes: [{ op: 'set', path: note, value: 92 }] });
  receiveSession(next);
  await vi.advanceTimersByTimeAsync(0);
  expect(studioRequest.mock.calls[1][0]).toBe('/sessions/studio?fromSeq=0&fromEpoch=1');
  expect(ProjectSerializer.openInStudio).toHaveBeenCalledTimes(1);
  const [updates] = useArrangementStore.getState().setPatternData.mock.calls[0];
  expect(updates.verse.kit[0].velocity).toBe(92);
  draft.patterns[0].data = updates.verse;
  const handoff = { ...next, epoch: 2, pilotId: 'guest' };
  receiveSession(handoff);
  draft.patterns[0].data.kit[0].velocity = 120;
  studioRequest.mockResolvedValueOnce({ session: { ...handoff, seq: 2 } });
  await state().saveDraft();
  expect(studioRequest.mock.calls[2][1]).toEqual({ epoch: 2, seq: 1, changes: [{ op: 'set', path: note, value: 120 }] });
});

it('keeps legacy saves complete and never retries a rejected revision as a full overwrite', async () => {
  await open('owner', undefined);
  draft.metadata.bpm = 115;
  studioRequest.mockRejectedValueOnce(Object.assign(new Error('Stale revision'), { status: 409 }));
  await state().saveDraft();
  expect(studioRequest.mock.calls[1][1]).toEqual({ epoch: 1, seq: 0, projectData: draft });
  expect(studioRequest).toHaveBeenCalledTimes(2);
  expect(state().session.seq).toBe(0);
  expect(state().saveState).toBe('error');
});

it('cancels the pending project read on removal and never restores a departed workspace', async () => {
  const read = Promise.withResolvers();
  studioRequest.mockReturnValueOnce(read.promise);
  useSessions.setState({ session });
  stop = openSessionWorkspace(session.id, 'guest', vi.fn());
  useSessions.setState({ session: null });
  expect(studioRequest.mock.calls[0][2].aborted).toBe(true);
  read.resolve({ session, projectData: structuredClone(draft) });
  await vi.advanceTimersByTimeAsync(0);
  expect(state().session).toBeNull();
  expect(ProjectSerializer.openInStudio).not.toHaveBeenCalled();
});

it('rechecks queued points and drops stale greetings after demotion, handoff and exit', async () => {
  await open('guest', 1);
  const { canPoint, onSession, isPilot } = connectView.mock.calls[0][1];
  const guest = role => [{ id: 'owner', role: 'owner' }, { id: 'guest', role }];
  const editor = { ...session, members: guest('editor'), rosterVersion: 2 };
  expect(onSession(editor)).toBe(true);
  expect(canPoint()).toBe(true);
  expect(onSession({ ...session, members: guest('listener'), rosterVersion: 3 })).toBe(true);
  expect(onSession(editor)).toBe(false);
  expect(canPoint()).toBe(false);
  expect(isPilot()).toBe(false);
  expect(onSession({ ...editor, pilotId: 'guest', epoch: 2, rosterVersion: 4 })).toBe(true);
  expect(isPilot()).toBe(true);
  expect(canPoint()).toBe(false);
  stop();
  expect(onSession({ ...editor, epoch: 3, rosterVersion: 5 })).toBe(false);
  expect(canPoint()).toBe(false);
});

it('closes on authorization loss without repeatedly reloading the draft', async () => {
  const unavailable = vi.fn();
  studioRequest.mockRejectedValueOnce(Object.assign(new Error('Removed'), { status: 403 }));
  useSessions.setState({ session });
  stop = openSessionWorkspace(session.id, 'guest', unavailable);
  await vi.advanceTimersByTimeAsync(5000);
  expect(unavailable).toHaveBeenCalledOnce();
  expect(studioRequest).toHaveBeenCalledOnce();
  expect(connectView.mock.results[0].value.close).toHaveBeenCalledOnce();
});

it('keeps the active pattern and view when a handoff includes a new clip', async () => {
  await open('guest', 1);
  useArrangementStore.getState().activePatternId = 'verse';
  const next = { ...session, seq: 1, epoch: 2, pilotId: 'guest' };
  draft.arrangement.clips.push({ id: 'intro' });
  studioRequest.mockResolvedValueOnce({ session: next, projectData: draft });
  receiveSession(next);
  expect(state().blocked).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(ProjectSerializer.openInStudio).toHaveBeenLastCalledWith(
    expect.objectContaining({ active_pattern_id: 'verse' }), { keepView: true });
  expect(state().blocked).toBe(false);
});
