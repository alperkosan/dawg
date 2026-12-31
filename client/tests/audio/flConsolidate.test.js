import { beforeEach, describe, expect, it, vi } from 'vitest';

const render = vi.hoisted(() => vi.fn());
vi.mock('@/lib/audio/RenderEngine.js', () => ({ getRenderEngine: () => ({ renderClipsToAudio: render }), RenderEngine: class {} }));
vi.mock('@/lib/audio/LocalAudioCache.js', () => ({ localAudioCache: { saveAudioAsset: async () => true } }));

import { consolidationService } from '@/lib/audio/ConsolidationService';
import { keepRenderSettings, renderSettings } from '@/lib/audio/renderSettings';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';

const store = () => useArrangementStore.getState();
const track = (id, more = {}) => ({ id, name: id, volume: 1, pan: 0, muted: false, solo: false, locked: false, ...more });
const clip = (id, trackId, startTime, more = {}) => ({ id, type: 'pattern', trackId, patternId: 'p', startTime, duration: 4, name: id, muted: false, ...more });
const sound = { numberOfChannels: 1, length: 4, duration: 3, sampleRate: 44100, getChannelData: () => new Float32Array(4) };

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  render.mockReset().mockImplementation(async (clips, { rangeStartBeats, rangeEndBeats }) => {
    const start = rangeStartBeats ?? Math.min(...clips.map((c) => c.startTime));
    const beats = (rangeEndBeats ?? Math.max(...clips.map((c) => c.startTime + c.duration))) - start;
    return { audioBuffer: { ...sound }, rangeStartBeats: start, selectionDurationBeats: beats, renderedDurationBeats: beats + 1, duration: 3, sampleRate: 44100 };
  });
  useArrangementStore.setState({
    patterns: { p: { id: 'p', name: 'Beat', length: 16, settings: { length: 16 }, data: { kick: [{ id: 'n', startTime: 0, pitch: 60, length: 1 }] } } },
    arrangementTracks: [track('t1'), track('t2'), track('quiet', { volume: 0.5 }), track('free')],
    arrangementClips: [clip('a', 't1', 4), clip('b', 't1', 8), clip('c', 't2', 4)],
    selectedClipIds: [], history: { past: [], future: [], maxSize: 50 }
  });
});

describe('consolidating as FL does', () => {
  it('mutes the source clips where they are and puts the audio on the first free track below', async () => {
    const result = await consolidationService.consolidateClips(['a', 'b']);
    const clips = store().arrangementClips;
    expect(clips.filter((c) => ['a', 'b'].includes(c.id)).map((c) => [c.trackId, c.muted])).toEqual([['t1', true], ['t1', true]]);
    // Not over the clips of t2, nor on a track that would change its level
    expect(clips.find((c) => c.id === result.clipId)).toMatchObject({ type: 'audio', trackId: 'free', startTime: 4, muted: false, mixerChannelId: null });
    expect(result.trackName).toBe('free');
    expect(store().arrangementTracks).toHaveLength(4);
  });

  it('makes a track when none is free, and takes everything back with one undo', async () => {
    useArrangementStore.setState({ arrangementTracks: [track('t1'), track('t2')] });
    const { clipId } = await consolidationService.consolidateTrack('t1');
    expect(store().arrangementTracks.map((t) => t.name)).toEqual(['t1', 't2', 't1 (Audio)']);
    expect(store().arrangementClips.find((c) => c.id === clipId).trackId).toBe(store().arrangementTracks[2].id);
    store().undo();
    expect(store().arrangementTracks).toHaveLength(2);
    expect(store().arrangementClips.map((c) => [c.id, c.muted])).toEqual([['a', false], ['b', false], ['c', false]]);
  });

  it('starts at bar 1 when asked to', async () => {
    const { clipId } = await consolidationService.consolidateTrack('t1', { rangeMode: 'song_start' });
    expect(store().arrangementClips.find((c) => c.id === clipId)).toMatchObject({ startTime: 0, frozenSource: { rangeMode: 'song_start' } });
  });

  it('unmutes the clips of a track again, the ones of other tracks stay', async () => {
    await consolidationService.consolidateClips(['a', 'b', 'c']);
    expect(store().muteArrangementTrackClips('t1', false)).toBe(2);
    expect(store().arrangementClips.filter((c) => c.type === 'pattern').map((c) => c.muted)).toEqual([false, false, true]);
  });

  it('makes a lost sound again from the muted clips, from the beat it began at', async () => {
    const { clipId } = await consolidationService.consolidateTrack('t1', { rangeMode: 'song_start' });
    const made = store().arrangementClips.find((c) => c.id === clipId);
    render.mockClear();
    await consolidationService.rehydrateFrozenClip({ ...made, assetId: 'gone' });
    const [clips, options] = render.mock.calls[0];
    expect(clips.map((c) => [c.id, c.muted])).toEqual([['a', false], ['b', false]]);
    expect(options.rangeStartBeats).toBe(0);
  });
});

describe('render and replace', () => {
  it('gives cut and stretched clips the part they play', async () => {
    useArrangementStore.setState({ arrangementClips: [
      clip('whole', 't1', 0), clip('half', 't1', 4, { duration: 2, patternOffset: 8 }), clip('long', 't2', 0, { duration: 12 }), clip('again', 't2', 16), clip('faded', 'quiet', 0)
    ] });
    const { replacedCount } = await consolidationService.quickRenderPattern('p', { replaceInstances: true, tailMode: 'wrap' });
    expect(replacedCount).toBe(5);
    expect(render.mock.calls.map(([[c]]) => [c.patternOffset, c.duration])).toEqual([[0, 4], [8, 2], [0, 12]]);
    const at = Object.fromEntries(store().arrangementClips.map((c) => [`${c.trackId}@${c.startTime}`, c]));
    expect(at['t1@0'].assetId).toBe(at['t2@16'].assetId);
    expect(new Set([at['t1@0'], at['t1@4'], at['t2@0']].map((c) => c.assetId)).size).toBe(3);
    expect([at['t1@4'].duration, at['t2@0'].duration]).toEqual([2, 12]);
    // The fader of a track does not reach patterns, so it must not reach what replaces them
    expect([at['t1@0'].mixerChannelId, at['quiet@0'].mixerChannelId]).toEqual([null, 'master']);
    expect(store().history.past).toHaveLength(1);
  });

  it('gives every clip the sound it has at its place in the song, one for those that sound alike', async () => {
    // Every other time the drum plays its other take
    render.mockImplementation(async ([{ startTime, duration }]) => ({ audioBuffer: { ...sound, getChannelData: () => new Float32Array(4).fill(startTime % 8 ? 0.2 : 0.5) }, rangeStartBeats: startTime, selectionDurationBeats: duration, renderedDurationBeats: duration + 1, duration: 3, sampleRate: 44100 }));
    useArrangementStore.setState({ arrangementClips: [0, 4, 8, 12].map((at) => clip(`c${at}`, 't1', at)) });
    await consolidationService.quickRenderPattern('p', { replaceInstances: true });
    expect(render.mock.calls.slice(1).map(([[c], { counted }]) => [c.startTime, counted.length])).toEqual([[0, 4], [4, 4], [8, 4], [12, 4]]);
    const clips = store().arrangementClips, ids = clips.map((c) => c.assetId);
    expect([ids[0] === ids[2], ids[1] === ids[3], ids[0] === ids[1]]).toEqual([true, true, false]);
    expect(clips.every((c) => c.duration === 5 && c.frozenSource.inSong && c.frozenSource.originalClips[0].startTime === c.startTime)).toBe(true);
    // The list keeps one sound of the pattern
    expect(useProjectAudioStore.getState().samples.filter((s) => !s.metadata.partOf && ids.includes(s.assetId))).toHaveLength(1);
    store().undo();
    expect(store().arrangementClips.map((c) => c.type)).toEqual(Array(4).fill('pattern'));
  });

  it('leaves a clip that was moved meanwhile', async () => {
    let calls = 0;
    const plain = render.getMockImplementation();
    render.mockImplementation(async (...args) => {
      if (++calls === 2) useArrangementStore.setState({ arrangementClips: store().arrangementClips.map((c) => (c.id === 'b' ? { ...c, startTime: 20 } : c)) });
      return plain(...args);
    });
    expect((await consolidationService.quickRenderPattern('p', { replaceInstances: true })).replacedCount).toBe(2);
    expect(store().arrangementClips.find((c) => c.id === 'b').type).toBe('pattern');
  });
});

it('keeps the answers of the render dialog', () => {
  expect(renderSettings()).toEqual({ tailMode: 'leave', includeTrackEffects: true, includeMasterEffects: false });
  keepRenderSettings({ tailMode: 'cut', includeTrackEffects: false, includeMasterEffects: true });
  expect(renderSettings()).toEqual({ tailMode: 'cut', includeTrackEffects: false, includeMasterEffects: true });
  localStorage.setItem('dawg.renderSettings', '{"tailMode":"?"}');
  expect(renderSettings().tailMode).toBe('leave');
});

describe('a channel that others play into too', () => {
  const setUp = (insertEffects) => {
    useInstrumentsStore.setState({ instruments: [{ id: 'kick', type: 'sample', mixerTrackId: 'drums' }] });
    useMixerStore.setState({ mixerTracks: [{ id: 'master', volume: 0 }, { id: 'drums', name: 'Drums', volume: 0, insertEffects }] });
    render.mockImplementation(async (clips, { take, rangeStartBeats }) => (take
      ? { parts: new Map(take.map((id) => [id, id ? { ...sound } : null])) }
      : { audioBuffer: { ...sound }, rangeStartBeats: rangeStartBeats ?? 4, selectionDurationBeats: 4, renderedDurationBeats: 5, duration: 3, sampleRate: 44100 }));
  };
  const made = async (options) => {
    const { clipId, assetId } = await consolidationService.consolidateClips(['a'], options);
    return { assetId, clip: store().arrangementClips.find((c) => c.id === clipId) };
  };

  it('keeps its effects, and the clip has the sound that goes into it', async () => {
    setUp([{ id: 'fx', type: 'Compressor', settings: {} }]);
    const { assetId, clip: one } = await made();
    expect(one).toMatchObject({ assetId, mixerChannelId: null, frozenSource: { sound: assetId, open: ['drums'], parts: [{ into: 'drums' }] } });
    const samples = useProjectAudioStore.getState().samples, part = samples.find((s) => s.assetId === one.frozenSource.parts[0].assetId);
    expect(part.metadata.partOf).toBe(assetId);
    expect(store().arrangementClips.filter((c) => c.type === 'audio')).toHaveLength(1);
  });

  it('is not needed without effects, nor for a sound with a level or an end of its own', async () => {
    setUp([]);
    expect((await made()).clip.frozenSource.parts).toBeUndefined();
    setUp([{ id: 'fx', type: 'Compressor', settings: {} }]);
    store().undo();
    expect((await made({ tailMode: 'cut' })).clip.frozenSource.parts).toBeUndefined();
  });
});
