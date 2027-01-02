import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heardWithSolo, keySources, wouldLoop } from '@/lib/audio/mixerRoutes';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { MixerService } from '@/lib/services/MixerService';
import { silentChannels, useMixerStore } from '@/store/useMixerStore';

const track = (id, output = 'master', ...sends) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output, insertEffects: [], sends: sends.map((busId) => ({ busId, level: 0.5, preFader: false })) });
// kick and snare play into drums, drums into mix; the lead and the snare send to the hall
const TRACKS = [{ ...track('master'), type: 'master', output: null }, track('kick', 'drums'), track('snare', 'drums', 'hall'), track('drums', 'mix'), track('mix'), track('lead', 'master', 'hall'), track('hall'), track('pad')];
const open = (...soloed) => [...heardWithSolo(TRACKS, new Set(soloed))].sort();

describe('solo, by the rule of FL Studio: the channel and all that are routed to and from it', () => {
  it('lets a channel out through its group', () => expect(open('kick')).toEqual(['drums', 'kick', 'master', 'mix']));
  it('lets its reverb be heard, not the others that send there', () => expect(open('lead')).toEqual(['hall', 'lead', 'master']));
  it('of a group keeps those who play into it', () => expect(open('drums')).toEqual(['drums', 'kick', 'master', 'mix', 'snare']));
  it('of a reverb keeps those who send to it, on the way they take there', () => expect(open('hall')).toEqual(['hall', 'lead', 'master', 'snare']));
  it('of two channels hears both', () => expect(open('pad', 'kick')).toEqual(['drums', 'kick', 'master', 'mix', 'pad']));
  it('survives channels that are routed in a circle', () => {
    expect([...heardWithSolo([track('a', 'b'), track('b', 'a')], new Set(['a']))].sort()).toEqual(['a', 'b', 'master']);
  });
});

describe('in the studio and in the file', () => {
  let inserts;
  const silent = () => [...inserts].filter(([, insert]) => insert.soloMuted).map(([id]) => id).sort();
  beforeEach(() => {
    inserts = new Map([...TRACKS.map(({ id }) => id), 'arr-1'].map((id) => [id, { setMute() {}, setSoloMute() {}, _updateEffectiveMute() {}, soloMuted: false }]));
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ mixerInserts: inserts, audioContext: { currentTime: 0 } });
    useMixerStore.setState({ mixerTracks: TRACKS, mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set() });
  });
  afterEach(() => { vi.restoreAllMocks(); useMixerStore.setState({ soloedChannels: new Set() }); });

  it.each(['kick', 'drums', 'lead', 'hall'])('the same channels are silent with %s alone', (id) => {
    useMixerStore.getState().toggleSolo(id);
    expect(silent()).toEqual([...silentChannels(), 'arr-1'].sort()); // recordings outside the mixer are left out by the export itself
    useMixerStore.getState().toggleSolo(id);
    expect(silent()).toEqual([]);
  });

  it('follow when the channel is sent somewhere else', () => {
    useMixerStore.getState().toggleSolo('pad');
    useMixerStore.getState().routeToTrack('pad', 'drums');
    expect(silent()).not.toContain('drums');
    useMixerStore.getState().addSend('pad', 'hall', 0.5);
    expect(silent()).not.toContain('hall');
    useMixerStore.getState().removeSend('pad', 'hall');
    expect(silent()).toContain('hall');
  });

  it('keep what was muted by hand silent', () => {
    useMixerStore.setState({ mutedChannels: new Set(['drums']) });
    useMixerStore.getState().toggleSolo('kick');
    expect(inserts.get('drums').userMuted).toBe(true);
    expect([...silentChannels()]).toContain('drums');
  });
});

describe('a way back to where the sound comes from', () => {
  const store = () => useMixerStore.getState();
  const of = (id) => store().mixerTracks.find((t) => t.id === id);
  beforeEach(() => {
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
    useMixerStore.setState({ mixerTracks: TRACKS, soloedChannels: new Set(), mutedChannels: new Set() });
  });
  afterEach(() => vi.restoreAllMocks());

  it('is refused for outputs: both channels would fall silent', () => {
    store().routeToTrack('mix', 'kick'); // kick → drums → mix
    store().setTrackOutput('drums', 'kick');
    expect([of('mix').output, of('drums').output]).toEqual(['master', 'mix']);
  });

  it('is refused for sends, also when it leads through an output: it would feed back', () => {
    store().addSend('mix', 'kick', 0.5);
    store().addSend('hall', 'lead', 0.5);
    store().routeToTrack('hall', 'snare');
    expect([of('mix').sends, of('hall').sends, of('hall').output]).toEqual([[], [], 'master']);
  });

  it('is not seen where there is none', () => {
    store().routeToTrack('pad', 'drums');
    store().addSend('mix', 'hall', 0.5);
    expect([of('pad').output, of('mix').sends.length]).toEqual(['drums', 1]);
  });
});

describe('a sidechain is a way for sound too', () => {
  const keyed = (id, to, output = 'master') => ({ id, name: id, type: 'track', output, sends: [], insertEffects: to ? [{ id: `${id}-fx`, type: 'Compressor', settings: { scSourceId: to } }] : [] });
  it('does not let two channels listen to each other, over a group either', () => {
    const tracks = [keyed('kick'), keyed('bass', 'kick'), keyed('pad')];
    expect(wouldLoop(tracks, 'bass', 'kick')).toBe(true);
    expect(keySources(tracks, 'kick').map((t) => t.id)).toEqual(['pad']);
    expect(keySources(tracks, 'pad').map((t) => t.id)).toEqual(['kick', 'bass']);
    const grouped = [keyed('kick', null, 'drums'), { ...keyed('drums'), type: 'bus' }, keyed('bass', 'drums')];
    expect(keySources(grouped, 'kick').map((t) => t.id)).toEqual([]);
  });
  it('still offers what is chosen already', () => expect(keySources([keyed('a', 'b'), keyed('b', 'a')], 'a', 'b').map((t) => t.id)).toEqual(['b']));
});
