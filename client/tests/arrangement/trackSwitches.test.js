import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { silentTracks } from '@/lib/utils/clipPlace';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { fakeContext } from '../audio/fakeAudio.js';

const song = () => useArrangementStore.getState(), mixer = () => useMixerStore.getState();
const lane = (id, extra = {}) => ({ id, name: id, color: '#fff', muted: false, solo: false, volume: 1, pan: 0, ...extra });
const channel = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
let before, inserts;
const silent = () => [...inserts].filter(([id, insert]) => id.startsWith('arr-') && insert.isMuted).map(([id]) => id.slice(4)).join();
beforeEach(() => {
  before = { song: song(), mixer: mixer() };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const context = fakeContext(1);
  inserts = new Map(['master', 'kick', 'arr-a', 'arr-b', 'arr-c'].map((id) => [id, new MixerInsert(context, id)]));
  const engine = { mixerInserts: inserts, instruments: new Map() };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  useMixerStore.setState({ mixerTracks: [channel('master', { type: 'master', output: null }), channel('kick')], mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set() });
  useArrangementStore.setState({
    _audioEngine: engine, _trackChannelMap: new Map(['a', 'b', 'c'].map((id) => [id, `arr-${id}`])),
    arrangementTracks: [lane('a'), lane('b', { muted: true }), lane('c')], history: { ...song().history, past: [], future: [] },
  });
  song().updateArrangementTrack('a', { muted: false });
});
afterEach(() => { useArrangementStore.setState(before.song); useMixerStore.setState(before.mixer); vi.restoreAllMocks(); });

it('the solo of the mixer and the switches of the tracks do not end each other', () => {
  mixer().toggleSolo('kick');
  expect(silent()).toBe('a,b,c'); // recordings outside the mixer channels are left out of its solo
  song().hearAllTracks(); song().undo();
  expect(silent()).toBe('a,b,c');
  mixer().clearSolo();
  expect(silent()).toBe('b');
  song().soloTrackAlone('c');
  mixer().toggleSolo('kick'); mixer().clearSolo();
  expect(silent()).toBe('a,b');
});

it('"only this" on a muted track lets it be heard, its recordings like its patterns, and leaves the mute', () => {
  song().soloTrackAlone('b');
  expect([silent(), [...silentTracks(song().arrangementTracks)].join()]).toEqual(['a,c', 'a,c']);
  song().soloTrackAlone('b');
  expect([silent(), song().arrangementTracks[1].muted]).toEqual(['b', true]);
});

it('another project starts without the steps of the last one', async () => {
  song().hearAllTracks();
  expect(song().history.past).toHaveLength(1);
  await ProjectSerializer.clearAll();
  useArrangementStore.setState({ arrangementTracks: [lane('new')] });
  song().undo(); song().redo();
  expect(song().arrangementTracks.map((t) => t.id)).toEqual(['new']);
});
