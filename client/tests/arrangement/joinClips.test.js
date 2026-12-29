import { afterAll, beforeEach, expect, it } from 'vitest';
import { useArrangementStore as store, syncClipReferences } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { applyRoomProject } from '@/features/sessions/sessionWorkspace';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';
import { applyStudioChanges, prepareStudioWrite } from '@/features/sessions/draftChanges';
import { laneAt, automationPlan } from '@/lib/automation/songAutomation';
import { tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';
import { clippedSteps, noteSteps } from '@/lib/utils/clipNotes';

const state = store.getState;
const note = { id: 'n', time: 2, pitch: 60, length: 7, velocity: 71, slideEnabled: true, slideTargetPitch: 62, pan: 0.1, pitchBend: [0, 1] };
const pattern = { id: 'p', name: 'Test', settings: { length: 16 }, data: { x: [note, { ...note, id: 'b', time: 12, isMuted: true }], y: [{ ...note, time: 0 }] } };
const clip = (id, startTime, patch = {}) => ({ id, type: 'pattern', patternId: 'p', name: 'Test', color: '#ffaa00', trackId: 't', duration: 1, startTime, ...patch });
const put = (...clips) => {
  syncClipReferences(state().arrangementClips, clips);
  store.setState({ arrangementClips: clips, selectedClipIds: clips.map(c => c.id) });
};
const join = ids => state().joinArrangementClips(ids);
const result = () => state().arrangementClips.find(c => c.id === state().selectedClipIds[0]);
const data = () => state().patterns[result().patternId].data;

beforeEach(() => {
  put();
  store.setState({ patterns: { p: structuredClone(pattern) }, patternOrder: ['p'], activePatternId: 'p', nextPatternNumber: 1,
    arrangementTracks: [{ id: 't' }, { id: 'u' }, { id: 'v', locked: true }], history: { past: [], future: [], maxSize: 20 } });
});
afterAll(() => { put(); uiUpdateManager.stop(); });

it('uses only starts inside each trimmed repetition, preserving overlaps, expressions and the old note-off', () => {
  put(clip('b', 6, { color: 'red' }), clip('a', 1, { duration: 5, patternOffset: 18 }), clip('c', 6, { duration: 1.25 }));
  join();
  expect(result()).toMatchObject({ color: '#ffaa00', startTime: 1, duration: 6.25, patternOffset: 0, name: 'Test #2' });
  const { x, y } = data();
  expect(x.map(n => n.time)).toEqual([0, 10, 16, 22, 22]);
  expect(y.map(n => n.time)).toEqual([14, 20, 20]);
  expect(x[1].isMuted).toBe(true);
  expect(x[2]).toMatchObject({ ...note, time: 16, id: expect.any(String), length: 4 });
  expect(clippedSteps(x[2], 9)).toBe(4);
  expect(x[2].pitchBend).not.toBe(state().patterns.p.data.x[0].pitchBend);
  expect(new Set([...x, ...y].map(n => n.id)).size).toBe(8);
  expect(state().patterns.p).toEqual(pattern);
});

it('writes one editable length for legacy durations, including a cut just after the attack', () => {
  const notes = [
    { time: 1, duration: '2*4n', visualLength: 8 },
    { time: 2, duration: 8 },
    { time: 3, length: 0.5, duration: '4n' },
    { time: 3.99, length: 1 }
  ];
  store.setState({ patterns: { p: { ...pattern, data: { x: notes } } } });
  put(clip('a', 0), clip('b', 4));
  join();
  const { x } = data();
  expect(x.slice(0, 4).map(n => n.length)).toEqual([3, 2, 0.5, 0.1]);
  expect(x.slice(0, 3).map(n => n.duration)).toEqual([3, 2, 0.5]);
  expect(x[0].visualLength).toBe(3);
  for (const length of [3, 7]) {
    const edited = { ...x[0], length };
    expect(noteSteps(edited)).toBe(length);
    expect(clippedSteps(edited, 19)).toBe(length);
  }
});

it('keeps gaps silent, including an empty last clip, and mutes only the appropriate notes', () => {
  put(clip('a', 0, { muted: true }), clip('b', 9, { patternOffset: 4 }));
  join();
  expect(result().muted).toBe(false);
  expect(data().x.map(n => [n.time, n.isMuted])).toEqual([[2, true]]);
  const joined = state().patterns[result().patternId];
  expect(joined.settings.length).toBe(48);
  expect(calculatePatternLoopLength(joined)).toBe(48);
  put(clip('a', 0, { muted: true }), clip('b', 3, { muted: true }));
  join();
  expect(result().muted).toBe(true);
  expect(data().x.every(n => !n.isMuted)).toBe(true);
});

it('forgets the piano roll source on pattern change, deletion and join, even if undone', () => {
  const opened = () => usePanelsStore.getState().pianoRollClipId;
  const open = () => usePanelsStore.getState().openPianoRollForInstrument({ id: 'x' }, 'a');
  put(clip('a', 0), clip('b', 2));
  const save = () => JSON.stringify(ProjectSerializer.serializeCurrentState().arrangement);
  const before = save();
  open();
  expect(opened()).toBe('a');
  expect(save()).toEqual(before);
  store.setState({ activePatternId: 'other' });
  store.setState({ activePatternId: 'p' });
  expect(opened()).toBeNull();
  open();
  put(clip('b', 2));
  expect(opened()).toBeNull();
  put(clip('a', 0), clip('b', 2));
  open();
  join();
  expect(opened()).toBeNull();
  state().undo();
  expect(opened()).toBeNull();
});

it('joins rows independently in one step, skips locks and takes its patterns away on undo', () => {
  const rows = ['t', 'u', 'v'].flatMap(trackId => [0, 3].map(t => clip(trackId + t, t, { trackId })));
  put(...rows, clip('locked', 9, { locked: true }));
  const { ids } = join();
  expect(ids).toHaveLength(2);
  expect(state().arrangementClips).toHaveLength(5);
  expect(state().history.past).toHaveLength(1);
  expect(state().arrangementClips.filter(c => ids.includes(c.id)).map(c => c.name)).toEqual(['Test #2', 'Test #3']);
  const id = result().patternId;
  state().setActivePatternId(id);
  state().undo();
  expect(state().arrangementClips.slice(0, 6)).toEqual(rows);
  // nothing left behind, however often it is tried
  expect(state().patternOrder).toEqual(['p']);
  expect(Object.keys(state().patterns)).toEqual(['p']);
  expect(state().activePatternId).toBe('p');
  state().redo();
  expect(state().patternOrder).toHaveLength(3);
  expect(state().selectedClipIds).toEqual(ids);
  expect(data().x.map(n => n.time)).toEqual([2, 14]);
});

it('keeps a joined pattern that was edited before the undo', () => {
  put(clip('a', 0), clip('b', 3));
  join();
  const id = result().patternId;
  state().renamePattern(id, 'Verse');
  state().undo();
  expect(state().patterns[id].name).toBe('Verse');
  state().redo();
  expect(state().patterns[id].name).toBe('Verse');
  expect(state().patternOrder.filter(p => p === id)).toHaveLength(1);
});

it('skips a blocked row, a lock in the gap and mixed types without recording an edit', () => {
  put(clip('a', 0), clip('b', 3), clip('c', 1));
  expect(join(['a', 'b']).reasons).toEqual(['blocked']);
  put(clip('a', 0), clip('b', 3), clip('c', 1, { locked: true }));
  expect(join().reasons).toEqual(['blocked']);
  put(clip('a', 0), clip('b', 3, { type: 'audio' }));
  expect(join().reasons).toEqual(['mixed']);
  expect(state().history.past).toHaveLength(0);
});

const target = tempoTarget(120);
const curve = (id, startTime, patch = {}) => clip(id, startTime, {
  type: 'automation', trackId: 'u', target, duration: 3, points: [{ time: 0, value: 0.2, bend: -0.7 }, { time: 4, value: 0.9 }], ...patch
});
const audio = { type: 'audio', assetId: 'take', gain: -2, playbackRate: 1.5, mixerChannelId: 'aux', sampleOffset: 0.3 };
it('reverses a split at moving tempo and rate, with the same fades, routing and reference counts', () => {
  usePlaybackStore.setState({ bpm: 120 });
  const song = [clip('s', 0, { ...audio, duration: 4, fadeIn: 0.1, fadeOut: 0.3 }), curve('tempo', 0)];
  put(...song);
  const ids = state().splitArrangementClip('s', 1.75);
  const seconds = tempoMapOf(automationPlan(song), 120).secondsAt(1.75);
  expect(result().sampleOffset).toBeCloseTo(0.3 + seconds * 1.5, 10);
  expect(audioAssetManager.getAssetRefCount('take')).toBe(2);
  join(ids);
  expect(result()).toMatchObject({ ...audio, duration: 4, fadeIn: 0.1, fadeOut: 0.3 });
  expect(audioAssetManager.getAssetRefCount('take')).toBe(1);
  state().undo();
  expect(audioAssetManager.getAssetRefCount('take')).toBe(2);
  state().redo();
  expect(audioAssetManager.getAssetRefCount('take')).toBe(1);
  const clips = JSON.parse(JSON.stringify(ProjectSerializer.serializeArrangementClips(state())));
  put();
  ProjectSerializer.deserializeArrangement({ clips });
  expect(state().arrangementClips.find(c => c.assetId)).toMatchObject(audio);
  expect(audioAssetManager.getAssetRefCount('take')).toBe(1);
});

it('checks source and timeline within half a sample and refuses changes to the audio', () => {
  const a = clip('a', 0, { ...audio, audioBuffer: { sampleRate: 48000 } }), b = clip('b', 1, { ...audio, sampleOffset: 1.05 });
  for (const patch of [{ gain: 0 }, { muted: true }, { playbackRate: 1 }, { mixerChannelId: 'other' }, { assetId: 'other' },
    { startTime: 1.1 }, { sampleOffset: 1.05 + 0.51 / 48000 }, { fadeIn: 0.1 }]) {
    put(a, { ...b, ...patch });
    expect(join().reasons).toEqual(['audio']);
    expect(state().arrangementClips).toHaveLength(2);
  }
  put(a, { ...b, sampleOffset: 1.05 + 0.49 / 48000 });
  expect(join().ids).toHaveLength(1);
});

it('preserves bends, offsets, held values, gaps and jumps, including an overlap', () => {
  const a = curve('a', 1, { offset: 0.5 });
  const b = curve('b', 5, { points: [{ time: 0, value: 0.7, hold: true }, { time: 1, value: 0.1 }, { time: 3, value: 0.8 }] });
  for (const clips of [[{ ...a, muted: true }, b], [a, b], [a, { ...b, startTime: 4 }], [a, { ...b, startTime: 2, duration: 1 }]]) {
    put(...clips);
    join();
    expect(state().arrangementClips).toHaveLength(1);
    const lane = automationPlan(clips).get('song:bpm');
    for (let i = 0; i <= 900; i++) {
      const beat = i / 100;
      const before = laneAt(lane, beat), after = laneAt({ clips: [result()] }, beat);
      if (before === null) expect(after).toBeNull();
      else expect(after).toBeCloseTo(before, 9);
    }
  }
  put(a, { ...b, target: { ...target, key: 'other' } });
  expect(join().reasons).toEqual(['target']);
});

it('sends the new pattern and clips in the same Sessions revision, and opens the saved project', async () => {
  put(clip('a', 0), clip('b', 5), curve('c', 0), curve('d', 5));
  const save = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
  const before = save();
  join();
  const after = save();
  const { payload } = prepareStudioWrite(before, after, true);
  expect(payload.changes).toBeDefined();
  const received = applyStudioChanges(before, JSON.parse(JSON.stringify(payload.changes)));
  expect(received).toEqual(after);
  const joined = result(), notes = data();
  await applyRoomProject(before, received);
  expect(state().patterns[joined.patternId].data).toEqual(notes);
  expect(state().arrangementClips.map(c => c.id)).toEqual(after.arrangement.clips.map(c => c.id));
  expect(state().arrangementClips[1].points).toEqual(after.arrangement.clips[1].points);
});
