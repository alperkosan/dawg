import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { silentChannels, useMixerStore } from '@/store/useMixerStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, insertEffects: [], sends: [], ...extra });
const mixer = (sets = {}) =>
  useMixerStore.setState({
    mixerTracks: [track('master', { type: 'master' }), track('kick'), track('lead'), track('hall', { type: 'bus' })],
    mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(), ...sets,
  });
const ids = (set) => [...set].sort();
/** What the database gives back */
const saved = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));

beforeEach(() => mixer());
afterEach(() => { mixer(); vi.restoreAllMocks(); });

describe('mute, solo and mono', () => {
  it('come back when a saved project is opened again', async () => {
    mixer({ mutedChannels: new Set(['lead', 'master']), soloedChannels: new Set(['kick']), monoChannels: new Set(['hall']) });
    const project = saved();
    mixer();
    await ProjectSerializer.deserializeMixer(project.mixer);
    const state = useMixerStore.getState();
    expect(ids(state.mutedChannels)).toEqual(['lead', 'master']);
    expect(ids(state.soloedChannels)).toEqual(['kick']);
    expect(ids(state.monoChannels)).toEqual(['hall']);
  });

  it('do not leak from the project that was open before', async () => {
    const project = saved();
    mixer({ mutedChannels: new Set(['lead', 'master']), soloedChannels: new Set(['kick']), monoChannels: new Set(['hall']) });
    await ProjectSerializer.deserializeMixer(project.mixer);
    const state = useMixerStore.getState();
    expect([state.mutedChannels.size, state.soloedChannels.size, state.monoChannels.size]).toEqual([0, 0, 0]);
  });

  it('reach the audio engine once its channels exist', async () => {
    const channel = () => ({ setMute: vi.fn(), setSoloMute: vi.fn(), setMono: vi.fn(), _updateEffectiveMute() {}, sends: new Map(), effects: new Map() });
    const inserts = new Map(['master', 'kick', 'lead', 'hall'].map((id) => [id, channel()]));
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ mixerInserts: inserts, instruments: new Map(), audioContext: { currentTime: 0 } });
    mixer({ mutedChannels: new Set(['lead', 'master']), soloedChannels: new Set(['kick']), monoChannels: new Set(['hall']) });
    await new EngineStateSyncService().syncMixerTracks();
    expect(inserts.get('lead').userMuted).toBe(true);
    expect(inserts.get('kick')).toMatchObject({ userMuted: false, soloMuted: false });
    expect(inserts.get('hall').soloMuted).toBe(true);
    expect(inserts.get('master').setMute).toHaveBeenLastCalledWith(true);
    expect(inserts.get('hall').setMono).toHaveBeenLastCalledWith(true);
    expect(inserts.get('kick').setMono).toHaveBeenLastCalledWith(false);
  });
});

describe('channels an export leaves out', () => {
  // The rule was "all but the soloed ones". A solo now also keeps what its channel is routed to and from, as in FL Studio:
  // a channel in a group was silent with its own solo. tests/mixer/solo.test.js has the routes
  it('are the muted ones, and with a solo everything that is not routed to or from the soloed ones', () => {
    mixer({ mutedChannels: new Set(['lead']) });
    expect(ids(silentChannels())).toEqual(['lead']);
    mixer({ mutedChannels: new Set(['lead']), soloedChannels: new Set(['kick', 'lead']) });
    expect(ids(silentChannels())).toEqual(['hall', 'lead']);
    useMixerStore.getState().routeToTrack('kick', 'hall');
    expect(ids(silentChannels())).toEqual(['lead']);
    mixer({ mutedChannels: new Set(['master']) });
    expect(ids(silentChannels())).toEqual(['master']);
  });
});

describe('song markers and loop regions', () => {
  it('come back when a saved project is opened again', () => {
    const markers = [{ id: 'm1', time: 16, label: 'Drop', color: '#fff' }];
    const regions = [{ id: 'r1', startTime: 0, endTime: 8, label: 'Intro' }];
    useArrangementStore.setState({ arrangementMarkers: markers, arrangementLoopRegions: regions });
    const project = saved();
    useArrangementStore.setState({ arrangementMarkers: [], arrangementLoopRegions: [] });
    const heard = vi.fn();
    const stop = useArrangementStore.subscribe(heard);
    ProjectSerializer.deserializeArrangement(project.arrangement);
    stop?.();
    expect(useArrangementStore.getState().arrangementMarkers).toEqual(markers);
    expect(useArrangementStore.getState().arrangementLoopRegions).toEqual(regions);
    expect(heard).toHaveBeenCalled(); // the open panel redraws
  });
});
