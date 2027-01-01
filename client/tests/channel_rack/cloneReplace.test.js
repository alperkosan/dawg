import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import commandManager from '@/lib/commands/CommandManager';
import { CloneChannelsCommand } from '@/lib/commands/CloneChannelsCommand';
import { ReplaceSoundCommand } from '@/lib/commands/ReplaceSoundCommand';
import { FillPatternCommand } from '@/lib/commands/FillPatternCommand';
import { stepKey } from '@/config/instrumentNames';
import { nextName } from '@/lib/audio/newInstrument';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { replaceSound } from '@/services/drumKits';
import { clearMixerHistory } from '@/store/mixerHistory';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const note = (id, time) => ({ id, time, pitch: 'C4', velocity: 70, length: 1 });
const rack = () => useInstrumentsStore.getState(), song = () => useArrangementStore.getState(), mixer = () => useMixerStore.getState();
const find = (id) => rack().instruments.find((each) => each.id === id);
const picture = () => structuredClone({ instruments: rack().instruments, order: rack().channelOrder, patterns: song().patterns, clips: song().arrangementClips, tracks: mixer().mixerTracks, selected: rack().selectedChannels });
const clone = (ids, how) => { const command = new CloneChannelsCommand(ids, how); commandManager.execute(command); return command.ids; };
let before, engine;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  engine = {
    instruments: new Map(), sampleBuffers: new Map(), mixerInserts: new Map(), instrumentToInsert: new Map(),
    removeInstrument: vi.fn((id) => engine.instruments.delete(id)),
    createInstrument: vi.fn(async (data) => { engine.instruments.set(data.id, { data }); }),
    createMixerInsert: () => null, updateInstrumentParameters: () => {},
  };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  before = { rack: rack(), song: song(), mixer: mixer() };
  useInstrumentsStore.setState({
    instruments: [
      { id: 'kick', name: 'Kick', type: 'sample', url: '/kick.wav', gain: 0.8, mixerTrackId: 'drums', rackVolume: -6, rackPan: 0.2, isMuted: false, pianoRoll: true },
      { id: 'lead', name: 'Lead', type: 'zenith', presetName: 'Glass', filter: { cutoff: 900 }, mixerTrackId: 'solo', swing: 30 }],
    channelOrder: ['lead', 'kick'], selectedChannels: ['kick'],
  });
  useArrangementStore.setState({
    patterns: { a: { id: 'a', name: 'A', settings: { length: 16 }, data: { kick: [note('k1', 0), note('k2', 8)], lead: [note('l1', 4)] } }, b: { id: 'b', name: 'B', settings: { length: 16 }, data: { kick: [note('k3', 2)] } } },
    patternOrder: ['a', 'b'], activePatternId: 'a', arrangementClips: [{ id: 'clip', type: 'pattern', patternId: 'a', trackId: 't', startTime: 0, duration: 16 }],
  });
  useMixerStore.setState({ mixerTracks: [track('master', { type: 'master' }), track('drums'), track('solo', { name: 'Lead' })], mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map() });
  commandManager.clear(); clearMixerHistory();
});
afterEach(() => {
  commandManager.clear(); clearMixerHistory(); getAutomationManager().clearAllLanes();
  useInstrumentsStore.setState(before.rack); useArrangementStore.setState(before.song); useMixerStore.setState(before.mixer);
  vi.restoreAllMocks();
});

describe('a channel duplicated in the rack', () => {
  it('sounds the same through the same mixer channel, right below it, without notes', () => {
    const notes = song().patterns;
    const [id] = clone(['kick']);
    expect(find(id)).toEqual({ ...find('kick'), id, name: 'Kick 2' });
    expect(rack().channelOrder).toEqual(['lead', 'kick', id]);
    expect(rack().selectedChannels).toEqual([id]);
    expect(song().patterns).toBe(notes);
    expect(mixer().mixerTracks.map(({ name }) => name)).toEqual(['master', 'drums', 'Lead']);
  });

  it('with its notes plays them in every pattern, as notes of its own, and its lanes', () => {
    getAutomationManager().setPoints('b', 'kick', 74, [{ time: 0, value: 30 }]);
    const [id] = clone(['kick'], { notes: true });
    const { a, b } = song().patterns;
    expect(a.data[id].map(({ time, velocity }) => [time, velocity])).toEqual([[0, 70], [8, 70]]);
    expect(b.data[id]).toHaveLength(1);
    expect([...a.data[id], ...b.data[id]].some((n) => ['k1', 'k2', 'k3'].includes(n.id))).toBe(false);
    expect(getAutomationManager().getLanes('b', id)[0].ccNumber).toBe(74);
    commandManager.undo();
    expect(getAutomationManager().getLanes('b', id)).toEqual([]);
    expect(getAutomationManager().getLanes('b', 'kick')).toHaveLength(1);
  });

  it('several go below their own, and one undo takes them all away; the mixer channel stays even if the first one is gone', () => {
    const whole = picture();
    const ids = clone(['lead', 'kick'], { notes: true });
    expect(rack().channelOrder).toEqual(['lead', ids[0], 'kick', ids[1]]);
    commandManager.undo();
    expect(picture()).toEqual(whole);
    commandManager.redo();
    expect(rack().channelOrder).toEqual(['lead', ids[0], 'kick', ids[1]]);
    useInstrumentsStore.setState({ instruments: rack().instruments.filter(({ id }) => id !== 'lead') });
    commandManager.undo();
    expect(mixer().mixerTracks).toHaveLength(3);
  });

  it('has a sound of its own', () => {
    const [id] = clone(['lead']);
    expect(find(id).filter).toEqual({ cutoff: 900 });
    expect(find(id).filter).not.toBe(find('lead').filter);
  });

  it('gets the next free name', () => {
    expect(nextName('Kick', ['Kick'])).toBe('Kick 2');
    expect(nextName('Kick 2', ['Kick', 'Kick 2'])).toBe('Kick 3');
    expect(nextName('808', ['808'])).toBe('808 2');
  });
});

describe('another sound in a channel', () => {
  const piano = { type: 'sample', name: '808 Piano', color: '#123456', presetId: 'piano', multiSamples: [{ url: '/c4.wav', note: 60 }] };
  const settled = () => vi.waitFor(() => expect(engine.instruments.size).toBe(2));

  it('leaves the notes, name, place, level, swing and mixer channel; the settings of the old sound go', () => {
    const notes = song().patterns;
    commandManager.execute(new ReplaceSoundCommand('kick', piano));
    expect(find('kick')).toMatchObject({ name: 'Kick', mixerTrackId: 'drums', rackVolume: -6, rackPan: 0.2, presetId: 'piano', color: '#123456' });
    expect(find('kick').gain).toBeUndefined();
    expect(find('kick').url).toBeUndefined();
    expect(song().patterns).toBe(notes);
    expect(rack().channelOrder).toEqual(['lead', 'kick']);
    commandManager.execute(new ReplaceSoundCommand('lead', piano));
    expect(find('lead').swing).toBe(30);
  });

  it('undo brings the old sound back and keeps what the channel was given since; redo brings the new one as it was left', () => {
    const old = find('kick');
    commandManager.execute(new ReplaceSoundCommand('kick', piano));
    rack().updateInstrument('kick', { rackVolume: -2, gain: 0.3 });
    commandManager.undo();
    expect(find('kick')).toEqual({ ...old, rackVolume: -2 });
    commandManager.redo();
    expect(find('kick')).toMatchObject({ presetId: 'piano', gain: 0.3, rackVolume: -2 });
  });

  it('another name goes to its mixer channel too, and comes back', () => {
    commandManager.execute(new ReplaceSoundCommand('lead', piano, { name: 'Keys' }));
    expect([find('lead').name, mixer().mixerTracks[2].name]).toEqual(['Keys', 'Keys']);
    commandManager.undo();
    expect([find('lead').name, mixer().mixerTracks[2].name]).toEqual(['Lead', 'Lead']);
  });

  it('the steps go to the drum of a kit the channel is named after and back; a melody and a second drum stay', () => {
    const kit = { type: 'sample', name: 'Kit', pads: [{ note: 36, name: 'Kick' }, { note: 38, name: 'Snare' }, { note: 42, name: 'Hat' }] };
    const keys = (id) => ['a', 'b'].map((p) => (song().patterns[p].data[id] || []).map(({ pitch }) => pitch));
    useInstrumentsStore.setState({ instruments: rack().instruments.map((each) => (each.id === 'kick' ? { ...each, name: 'Snare' } : each)) });
    commandManager.execute(new ReplaceSoundCommand('kick', kit));
    expect(keys('kick')).toEqual([[38, 38], [38]]);
    expect(song().patterns.a.data.kick.map(({ id, time, velocity }) => [id, time, velocity])).toEqual([['k1', 0, 70], ['k2', 8, 70]]);
    commandManager.undo();
    expect(keys('kick')).toEqual([['C4', 'C4'], ['C4']]);
    commandManager.redo();
    commandManager.execute(new ReplaceSoundCommand('kick', piano));
    expect(keys('kick')).toEqual([['C4', 'C4'], ['C4']]);

    song().updatePatternNotes('a', 'kick', [note('k1', 0), { ...note('k2', 8), pitch: 'E4' }]);
    commandManager.execute(new ReplaceSoundCommand('kick', kit));
    expect(keys('kick')).toEqual([['C4', 'E4'], ['C4']]);
  });

  it('filling a pattern plays the drum the channel of the kit is named after', () => {
    const pads = [{ note: 36, name: 'Kick' }, { note: 38, name: 'Snare' }, { note: 42, name: 'Hat' }];
    expect(stepKey({ name: 'Dusty Boom Bap', pads })).toBe(36);
    expect(stepKey({ name: 'Hi-Hat', pads })).toBe(42);
    expect(stepKey({ name: 'Clap', pads })).toBe(38);
    expect(stepKey({ name: 'Kick' })).toBe('C4');
    useInstrumentsStore.setState({ instruments: [{ id: 'kit', name: 'Snare', type: 'sample', pads }] });
    commandManager.execute(new FillPatternCommand('kit', 4, true));
    expect(song().patterns.a.data.kit[0].pitch).toBe(38);
  });

  it('the engine plays the sound that is in the channel last, even if the one before is still loading', async () => {
    await EngineStateSyncService.getInstance().syncInstrumentsToMixerInserts(true);
    await settled();
    const slow = [];
    engine.createInstrument.mockImplementation((data) => new Promise((done) => { slow.push(() => { engine.instruments.set(data.id, { data }); done(); }); }));
    commandManager.execute(new ReplaceSoundCommand('kick', piano));
    await vi.waitFor(() => expect(slow).toHaveLength(1));
    commandManager.undo();
    slow[0]();
    await vi.waitFor(() => expect(slow).toHaveLength(2));
    slow[1]();
    await vi.waitFor(() => expect(engine.instruments.get('kick')?.data.url).toBe('/kick.wav'));
  });

  it('a kit brings its effects to an empty mixer channel, and one undo takes both away', async () => {
    const kit = { id: 'k', name: 'Kit', color: '#fff', pads: [], effects: [['Saturator', {}]] };
    const add = vi.fn((id) => useMixerStore.setState({ mixerTracks: mixer().mixerTracks.map((t) => (t.id === id ? { ...t, insertEffects: [{ id: 'fx', type: 'Saturator', settings: {} }] } : t)) }));
    useMixerStore.setState({ handleMixerEffectAdd: add });
    expect(await replaceSound('lead', { kit, name: 'Kit' }, 'Lead')).toBe(true);
    expect(mixer().mixerTracks[2].insertEffects).toHaveLength(1);
    expect(find('lead')).toMatchObject({ name: 'Lead', presetId: 'factory:k' });
    commandManager.undo();
    expect(mixer().mixerTracks[2].insertEffects).toHaveLength(0);
    expect(find('lead').type).toBe('zenith');
    commandManager.redo();
    expect(mixer().mixerTracks[2].insertEffects).toHaveLength(1);

    clone(['kick']); // now two play through it
    add.mockClear();
    expect(await replaceSound('kick', { kit, name: 'Kit' }, 'Kick')).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
});
