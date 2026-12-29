import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';
import { connectView, studioRequest } from './sessionTransport';
import { bindWorkspace, receiveFrame, receiveSession, sessionError, checkMembership, useSessions } from './useSessions';
import { prepareStudioWrite, readStudioDraft } from './draftChanges';
import { watchTransfer } from './autoPass';
import { canEditSession, isSessionPilot } from './sessionRoles';
import { receivePointer } from './sessionPointer';
import { startRoomChat } from './useRoomChat';
import { startRoomAudio } from './useRoomAudio';

const state = () => useSessions.getState();
const patch = fields => useSessions.setState(fields);

// For note-only edits leave the running engine, playhead and panel geometry alone.
// Compare two snapshots from the same server, never UI-only state or timestamps.
function justNotes(data) {
  const { patterns, workspace: _ui, active_pattern_id: _open, metadata, ...rest } = data;
  const { updated_at: _update, created_at: _create, ...settings } = metadata || {};
  return JSON.stringify([rest, settings, patterns?.map(item => { const { data: _notes, ...pattern } = item; return pattern; })]);
}

export async function applyRoomProject(previous, next) {
  if (previous && Array.isArray(next.patterns) && Array.isArray(previous.patterns)
      && justNotes(previous) === justNotes(next)) {
    const store = useArrangementStore.getState();
    if (next.patterns.every(p => store.patterns[p.id])) {
      const changes = next.patterns.filter((p, i) => JSON.stringify(p.data) !== JSON.stringify(previous.patterns[i].data));
      // The store may later mutate live notes. Keep the acknowledged source independent.
      if (changes.length) store.setPatternData(Object.fromEntries(changes.map(p => [p.id, structuredClone(p.data || {})])));
      return;
    }
  }
  // Never open another user's personal windows or device preferences.
  const copy = structuredClone(next);
  delete copy.workspace;
  // Active pattern travels with the view, not the draft. A handoff may arrive
  // with this revision, before the previous pilot can send another frame.
  if (previous) copy.active_pattern_id = useArrangementStore.getState().activePatternId;
  await ProjectSerializer.openInStudio(copy, { keepView: Boolean(previous) });
}

export function openSessionWorkspace(roomId, userId, onUnavailable) {
  const controller = new AbortController();
  const signal = controller.signal;
  const path = '/sessions/' + roomId;
  let baseline, source, seq = -1, epoch = -1;
  let pending, saving, loading, retry;
  let supportsDelta = false;
  const here = () => !signal.aborted && state().session?.id === roomId;
  const isPilot = () => here() && isSessionPilot(state().session, userId);
  const hasRevision = room => room.id === roomId && room.seq === seq && room.epoch === epoch;
  const transport = connectView(roomId, {
    isPilot,
    canPoint: () => here() && canEditSession(state().session, userId) && !isPilot(),
    onFrame: frame => { if (here()) receiveFrame(frame); },
    onSession: session => !signal.aborted && session.id === roomId && receiveSession(session),
    onPlayback: (packet, ageMs) => audio.receive(packet, ageMs),
    onPointer: point => { if (here() && point.epoch === state().session.epoch) receivePointer(point); },
    onClose: () => { if (here()) checkMembership(); },
  });

  function report(error) {
    if (signal.aborted) return;
    patch({ saveState: 'error', error: sessionError(error) });
  }

  async function save() {
    if (!state().ready || !isPilot() || !hasRevision(state().session)) throw new Error('Not in control');
    const contents = projectFingerprint();
    if (baseline === contents) {
      patch({ saveState: 'saved' });
      return;
    }
    const serialized = ProjectSerializer.serializeCurrentState();
    if (ProjectSerializer.isLost(serialized)) throw new Error('Incomplete studio');
    delete serialized.workspace;
    delete serialized.active_pattern_id;
    const { projectData, payload } = prepareStudioWrite(source, serialized, supportsDelta);
    patch({ saveState: 'saving' });
    const { session } = await studioRequest(path + '/snapshot', { ...payload, epoch, seq }, signal);
    if (!here() || session.epoch !== epoch) return;
    seq = session.seq;
    baseline = contents;
    source = projectData;
    receiveSession(session);
    patch({ saveState: 'saved', error: null });
  }

  async function flush() {
    clearTimeout(pending);
    while (saving) await saving;
    if (!isPilot()) return;
    const write = save();
    saving = write;
    try { await write; }
    catch (error) { report(error); throw error; }
    finally {
      if (saving === write) {
        saving = null;
        reconcile();
      }
    }
  }

  function edited(event) {
    if (!isPilot() || !state().ready || state().blocked || event?.target?.closest?.('[data-session-ui]')) return;
    clearTimeout(pending);
    pending = setTimeout(() => flush().catch(() => {}), 420);
  }
  function beforeUnload(e) {
    if (isPilot() && state().ready && (saving || baseline !== projectFingerprint())) {
      e.preventDefault();
      e.returnValue = '';
    }
  }

  async function load() {
    const { session, projectData, snapshotDelta } = await readStudioDraft(
      query => studioRequest(path + query, undefined, signal), () => state().session, source, epoch, seq, supportsDelta,
    );
    if (signal.aborted) return;
    receiveSession(session);
    if (!here() || state().session.seq > session.seq || state().session.epoch > session.epoch) return;
    if (!source || seq !== session.seq) {
      // Keep the last local edit intact if a second tab obtains a newer revision.
      if (source && isPilot() && session.epoch === epoch && baseline !== projectFingerprint()) {
        throw Object.assign(new Error('Concurrent workspace'), { status: 409 });
      }
      await applyRoomProject(source, projectData);
      if (!here()) return;
      source = projectData;
    }
    supportsDelta = snapshotDelta === 1;
    baseline = projectFingerprint();
    seq = session.seq;
    epoch = session.epoch;
    if (hasRevision(state().session)) patch({ ready: true, blocked: false, saveState: 'saved', error: null });
  }
  function reconcile() {
    if (signal.aborted || loading || saving || retry) return;
    // A transfer on the exact same draft needs no project download.
    if (here() && source && seq === state().session.seq) epoch = state().session.epoch;
    if (here() && hasRevision(state().session)) {
      if (!state().busy && state().blocked) patch({ blocked: false });
      return;
    }
    loading = true;
    patch({ blocked: true });
    load().catch(error => {
      if (signal.aborted) return;
      report(error);
      if (error.status === 404 || error.status === 403) {
        close();
        checkMembership();
        return onUnavailable();
      }
      retry = setTimeout(() => { retry = null; reconcile(); }, 3000);
    }).finally(() => {
      loading = false;
      if (here() && !hasRevision(state().session)) reconcile();
    });
  }

  patch({ blocked: true, ready: false });
  const stopChat = startRoomChat({ roomId, userId });
  const audio = startRoomAudio({ roomId, userId, send: transport.playback });
  const unbind = bindWorkspace({ userId, hasRevision, flush, send: transport.send, point: transport.point });
  const stopPass = watchTransfer(useSessions, userId, roomId, () => state().passControl());
  const stop = useSessions.subscribe((next, prev) => {
    if (prev.session?.id === roomId && next.session?.id !== roomId) close();
    else if (next.session && next.session !== prev.session && next.session.id === roomId) reconcile();
  });
  const changes = ['pointerup', 'keyup', 'drop', 'change', 'wheel', 'input'];
  for (const key of changes) window.addEventListener(key, edited, { capture: true, passive: true });
  // History operations, MIDI and other edits that don't produce an input event.
  const stopNotes = useArrangementStore.subscribe((s, prev) => {
    if (s.patterns !== prev.patterns || s.arrangementClips !== prev.arrangementClips) edited();
  });
  window.addEventListener('beforeunload', beforeUnload);
  reconcile();
  return close;

  // Membership can end before React unmounts the workspace. Drop outstanding
  // reads and the old socket immediately so neither can reopen a departed room.
  function close() {
    if (signal.aborted) return;
    clearTimeout(pending);
    clearTimeout(retry);
    controller.abort();
    audio.close();
    stopChat();
    transport.close();
    stop();
    stopNotes();
    stopPass();
    unbind();
    window.removeEventListener('beforeunload', beforeUnload);
    for (const key of changes) window.removeEventListener(key, edited, true);
    replaceWorkspace();
    if (usePlaybackStore.getState().isPlaying) usePlaybackStore.getState().handleStop();
    patch({ ready: false, blocked: false });
  }
}
