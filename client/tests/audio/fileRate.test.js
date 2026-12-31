import { beforeEach, describe, expect, it, vi } from 'vitest';

const render = vi.hoisted(() => vi.fn());
vi.mock('@/lib/audio/RenderEngine.js', () => ({ getRenderEngine: () => ({ renderClipsToAudio: render }), RenderEngine: class {} }));

import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { consolidationService, sameSound } from '@/lib/audio/ConsolidationService';
import { useArrangementStore } from '@/store/useArrangementStore';

const sound = (sampleRate, level = 0.5, length = 1000) => { const data = new Float32Array(length).fill(level); return { sampleRate, length, numberOfChannels: 1, getChannelData: () => data }; };
const pattern = { id: 'a', type: 'pattern', trackId: 't', patternId: 'p', startTime: 4, duration: 4, muted: true };
const source = { counted: true, mode: 'mute', mutedClipIds: ['a'], originalClips: [], rangeMode: 'clips', tailMode: 'leave', includeTrackEffects: true, includeMasterEffects: false, bpm: 134, sampleRate: 44100, tracks: [] };
const made = { id: 'x', type: 'audio', trackId: 'u', assetId: 'kept', startTime: 4, duration: 5, gain: -3, frozenSource: source };

let plays; // what the sources sound like now
beforeEach(() => {
  plays = 0.5;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(audioAssetManager, 'getAsset').mockImplementation((id) => (id === 'kept' ? { buffer: sound(44100) } : null));
  render.mockReset().mockImplementation(async (clips, { sampleRate }) => ({ audioBuffer: sound(sampleRate, plays) }));
  useArrangementStore.setState({ patterns: { p: { id: 'p', data: {} } }, arrangementTracks: [{ id: 't' }, { id: 'u' }], arrangementClips: [pattern, made] });
});
const rates = () => render.mock.calls.map(([, { sampleRate }]) => sampleRate);

describe('audio made in the studio, in a file with another rate', () => {
  it('is made again at the rate of the file, once for all clips that play it', async () => {
    const [one, two] = await consolidationService.clipsAtRate([made, { ...made, id: 'y', startTime: 12 }], 48000);
    expect(rates()).toEqual([44100, 48000]);
    expect(one).toMatchObject({ assetId: null, startTime: 4, gain: -3 });
    expect(one.audioBuffer.sampleRate).toBe(48000);
    expect(two.audioBuffer).toBe(one.audioBuffer);
    expect(render.mock.calls[1][0].map((c) => [c.id, c.muted])).toEqual([['a', false]]);
    expect(render.mock.calls[1][1].counted.map((c) => c.id)).toEqual(['a']);
  });

  it('stays the kept sound when its sources have changed since', async () => {
    plays = 0.51;
    expect(await consolidationService.clipsAtRate([made], 48000)).toEqual([made]);
    expect(rates()).toEqual([44100]);
  });

  it('stays the kept sound when a source is gone, or cannot be made', async () => {
    useArrangementStore.setState({ arrangementClips: [made] });
    expect(await consolidationService.clipsAtRate([made], 48000)).toEqual([made]);
    expect(render).not.toHaveBeenCalled();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useArrangementStore.setState({ arrangementClips: [pattern, made] });
    render.mockRejectedValue(new Error('no'));
    expect(await consolidationService.clipsAtRate([made], 48000)).toEqual([made]);
  });

  it('is left alone at its own rate, and in songs from before', async () => {
    await consolidationService.clipsAtRate([made], 44100);
    const old = { ...made, frozenSource: { ...source, counted: undefined } }, recording = { id: 'r', type: 'audio', assetId: 'kept' };
    expect(await consolidationService.clipsAtRate([old, recording, pattern], 48000)).toEqual([old, recording, pattern]);
    expect(render).not.toHaveBeenCalled();
  });

  it('makes what took the place of a clip as it was made: by itself, from its own beginning', async () => {
    const { muted, ...was } = pattern; // eslint-disable-line no-unused-vars
    const clip = { ...made, frozenSource: { ...source, mode: 'replace', mutedClipIds: [], originalClips: [was] } };
    const [one] = await consolidationService.clipsAtRate([clip], 48000);
    expect(one.audioBuffer.sampleRate).toBe(48000);
    expect(render.mock.calls[1][0][0].startTime).toBe(0);
    expect(render.mock.calls[1][1]).toMatchObject({ rangeStartBeats: 0, rangeEndBeats: 4 });
    expect(render.mock.calls[1][1].counted).toBeUndefined();
  });
});

it('tells a sound from one that is almost the same', () => {
  expect(sameSound(sound(44100), sound(44100, 0.5001))).toBe(true);
  expect(sameSound(sound(44100), sound(44100, 0.505))).toBe(false);
  expect(sameSound(sound(44100), sound(48000))).toBe(false);
  expect(sameSound(sound(44100), sound(44100, 0.5, 900))).toBe(false);
});
