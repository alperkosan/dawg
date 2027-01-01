import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixerService } from '@/lib/core/services/MixerService';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import commandManager from '@/lib/commands/CommandManager';
import { AddNoteCommand } from '@/lib/commands/AddNoteCommand';
import { RemoveChannelCommand } from '@/lib/commands/RemoveChannelCommand';
import { clearMixerHistory, mixerStep, undoMixer } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { storeManager } from '@/store/StoreManager';
import { fakeContext } from '../audio/fakeAudio.js';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', color: '#fff', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const note = (id, time) => ({ id, time, pitch: 'C4', velocity: 100, length: 1 });
const song = () => useArrangementStore.getState(), rack = () => useInstrumentsStore.getState(), mixer = () => useMixerStore.getState();
const settled = () => EngineStateSyncService.getInstance().syncMixerTracks();
const picture = () => structuredClone({
  instruments: rack().instruments, order: rack().channelOrder, patterns: song().patterns, clips: song().arrangementClips,
  tracks: mixer().mixerTracks, muted: [...mixer().mutedChannels], soloed: [...mixer().soloedChannels],
});
const remove = (id) => commandManager.execute(new RemoveChannelCommand(id));
let service, engine, before;

beforeEach(async () => {
  const audioContext = Object.assign(fakeContext(1), { createAnalyser: () => fakeContext().createGain() });
  const sound = (id) => ({ id, output: audioContext.createGain() });
  service = new MixerService({ audioContext, instruments: new Map(['kick', 'layer', 'lead'].map((id) => [id, sound(id)])) });
  service.masterBusInput = audioContext.createGain();
  service.mixerInserts.set('master', new MixerInsert(audioContext, 'master'));
  engine = service.engine;
  Object.assign(engine, {
    mixerInserts: service.mixerInserts, mixerService: service, instrumentToInsert: service.instrumentToInsert,
    removeInstrument: (id) => engine.instruments.delete(id),
    createInstrument: vi.fn(async ({ id }) => { engine.instruments.set(id, sound(id)); return engine.instruments.get(id); }),
    addEffectToInsert: (id, type, settings, fxId) => { const insert = service.mixerInserts.get(id); if (!insert.effects.has(fxId)) insert.addEffect(fxId, audioContext.createGain(), settings, false, type); return fxId; },
    removeEffectFromInsert: (id, fxId) => service.mixerInserts.get(id).removeEffect(fxId),
  });
  for (const name of ['createMixerInsert', 'removeMixerInsert', 'createSend', 'removeSend', 'updateSendLevel', 'routeInsertToMaster', 'routeInsertToBusExclusive', 'routeInstrumentToInsert']) engine[name] = (...how) => service[name](...how);
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  storeManager.registerStores({ useInstrumentsStore, useArrangementStore, useMixerStore, usePanelsStore, usePlaybackStore });
  before = { rack: rack(), song: song(), mixer: mixer() };
  useInstrumentsStore.setState({
    instruments: [{ id: 'kick', name: 'Kick', mixerTrackId: 'drums', isMuted: true }, { id: 'layer', name: 'Layer', mixerTrackId: 'drums' }, { id: 'lead', name: 'Lead', mixerTrackId: 'solo' }],
    channelOrder: ['kick', 'lead', 'layer'], selectedChannels: [],
  });
  useArrangementStore.setState({
    patterns: {
      a: { id: 'a', name: 'A', length: 64, data: { kick: [note('k1', 0)], lead: [note('l1', 0), note('l2', 60)] } },
      b: { id: 'b', name: 'B', length: 16, data: { lead: [note('l3', 4)] } },
      c: { id: 'c', name: 'C', length: 16, data: { kick: [note('k2', 4)] } },
    },
    patternOrder: ['a', 'b', 'c'], activePatternId: 'a',
    arrangementClips: [{ id: 'clip', type: 'pattern', patternId: 'a', trackId: 't', startTime: 0, duration: 16 }],
  });
  useMixerStore.setState({
    mixerTracks: [track('master', { type: 'master', output: null }), track('drums', { sends: [{ busId: 'solo', level: 0.3, preFader: false }] }), track('solo', { volume: -7, pan: 0.3, insertEffects: [{ id: 'drive', type: 'Saturator', bypass: false, settings: { wet: 0.5 } }] })],
    activeChannelId: 'drums', mutedChannels: new Set(['solo']), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map(),
  });
  clearMixerHistory(); commandManager.clear();
  await settled();
});
afterEach(() => {
  vi.restoreAllMocks(); clearMixerHistory(); commandManager.clear();
  useInstrumentsStore.setState(before.rack); useArrangementStore.setState(before.song); useMixerStore.setState(before.mixer);
});

describe('a channel deleted from the rack', () => {
  it('comes back whole: its place, its notes in every pattern, its mixer channel with effects, sends and mute', async () => {
    const whole = picture();
    remove('lead');
    expect(rack().instruments.map((i) => i.id)).toEqual(['kick', 'layer']);
    expect(mixer().mixerTracks.map((t) => t.id)).toEqual(['master', 'drums']);
    expect(song().patterns.a.data.lead).toBeUndefined();
    commandManager.undo();
    expect(picture()).toEqual(whole);
    await settled();
    expect(engine.createInstrument).toHaveBeenCalledWith(expect.objectContaining({ id: 'lead' }));
    expect(service.instrumentToInsert.get('lead')).toBe('solo');
    expect([...service.mixerInserts.get('solo').effects.keys()]).toEqual(['drive']);
    expect(service.mixerInserts.get('solo').isMuted).toBe(true);
  });

  it('goes and comes again as often as asked', () => {
    const whole = picture();
    remove('lead'); commandManager.undo(); commandManager.redo();
    expect(rack().instruments).toHaveLength(2);
    expect(song().patterns.b.data.lead).toBeUndefined();
    commandManager.undo();
    expect(picture()).toEqual(whole);
  });

  it('leaves a mixer channel that another one plays through, and its own mute comes back', () => {
    const whole = picture();
    remove('kick');
    expect(mixer().mixerTracks).toHaveLength(3);
    commandManager.undo();
    expect(picture()).toEqual(whole);
    expect(rack().instruments[0].isMuted).toBe(true);
  });

  it('what was done since stays', () => {
    remove('lead');
    song().updatePatternNotes('a', 'kick', [note('k1', 0), note('k9', 8)]);
    mixer().handleMixerParamChange('drums', 'volume', -3);
    commandManager.undo();
    expect(song().patterns.a.data.kick.map((n) => n.id)).toEqual(['k1', 'k9']);
    expect(song().patterns.a.data.lead.map((n) => n.id)).toEqual(['l1', 'l2']);
    expect(song().patterns.b.data.lead).toHaveLength(1);
    expect(mixer().mixerTracks.find((t) => t.id === 'drums').volume).toBe(-3);
  });

  it('two of them come back in turn, each to its place, and a fader moved before can still go back', () => {
    mixerStep({ what: 'volume', id: 'solo' }, () => mixer().handleMixerParamChange('solo', 'volume', -20));
    const whole = picture();
    remove('kick'); remove('lead');
    commandManager.undo(); commandManager.undo();
    expect(picture()).toEqual(whole);
    undoMixer();
    expect(mixer().mixerTracks.find((t) => t.id === 'solo').volume).toBe(-7);
  });

  it('a pattern deleted meanwhile does not come back with it', () => {
    remove('lead');
    const { b, ...rest } = song().patterns;
    useArrangementStore.setState({ patterns: rest });
    commandManager.undo();
    expect(b.data.lead).toBeUndefined();
    expect(Object.keys(song().patterns)).toEqual(['a', 'c']);
    expect(song().patterns.a.data.lead).toHaveLength(2);
  });

  it('plays into the master if its mixer channel was deleted meanwhile, and keeps its row', () => {
    remove('kick');
    mixer().removeTrack('drums');
    commandManager.undo();
    expect(rack().instruments.map((i) => [i.id, i.mixerTrackId])).toEqual([['kick', 'master'], ['layer', 'master'], ['lead', 'solo']]);
  });

  it('a cut clip stays cut and a whole one whole, also when another edit was made and taken back', () => {
    const long = { ...song().patterns.a, settings: { length: 64 } };
    const clip = (id, startTime, duration) => ({ id, type: 'pattern', patternId: 'a', trackId: 't', startTime, duration });
    useArrangementStore.setState({ patterns: { ...song().patterns, a: long }, arrangementClips: [clip('whole', 0, 16), clip('cut', 20, 4)] });
    const whole = picture(), lengths = () => song().arrangementClips.map((c) => c.duration);
    remove('lead');
    expect(lengths()).toEqual([4, 4]);
    commandManager.execute(new AddNoteCommand('kick', 8)); commandManager.undo(); commandManager.undo();
    expect(lengths()).toEqual([16, 4]);
    expect(picture()).toEqual(whole);
    remove('lead');
    commandManager.execute(new AddNoteCommand('kick', 8));
    useArrangementStore.setState({ arrangementClips: [...song().arrangementClips.map((c) => (c.id === 'cut' ? { ...c, startTime: 40 } : c)), clip('new', 60, 4)] });
    commandManager.history.pop(); commandManager.undo(); // the hit stays
    expect(lengths()).toEqual([16, 4, 16]);
    expect(song().patterns.a.data.kick).toHaveLength(2);
  });

  it('a pattern with silence at its end keeps it, whatever was moved since', () => {
    const quiet = { ...song().patterns.a, settings: { length: 128, keepSilence: true } };
    useArrangementStore.setState({ patterns: { ...song().patterns, a: quiet }, arrangementClips: [{ id: 'clip', type: 'pattern', patternId: 'a', trackId: 't', startTime: 0, duration: 32 }] });
    for (const since of [() => {}, () => song().updatePatternNotes('a', 'kick', [note('k1', 0), note('k9', 8)])]) {
      remove('lead'); since();
      useArrangementStore.setState({ arrangementClips: song().arrangementClips.map((c) => ({ ...c, startTime: c.startTime + 4 })) });
      commandManager.undo();
      expect(song().patterns.a.settings).toEqual({ length: 128, keepSilence: true });
      expect(song().arrangementClips[0].duration).toBe(32);
    }
  });
});
