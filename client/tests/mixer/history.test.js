import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixerService } from '@/lib/core/services/MixerService';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { clearMixerHistory, mixerStep, redoMixer, rewind, undoMixer, undoMixerFrom, useMixerHistory } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { storeManager } from '@/store/StoreManager';
import { fakeContext } from '../audio/fakeAudio.js';

const fx = (id, type, settings = {}) => ({ id, type, bypass: false, settings });
const track = (id, extra = {}) => ({ id, name: id, type: 'track', color: '#fff', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const mixer = () => useMixerStore.getState();
const of = (id) => mixer().mixerTracks.find((t) => t.id === id);
const ids = () => mixer().mixerTracks.map((t) => t.id);
let service;
const insert = (id) => service.mixerInserts.get(id);
const settled = () => EngineStateSyncService.getInstance().syncMixerTracks();
const press = () => window.dispatchEvent(new Event('pointerdown'));
const volume = (id, db) => mixerStep({ what: 'volume', id, held: true }, () => mixer().handleMixerParamChange(id, 'volume', db));

beforeEach(async () => {
  const audioContext = Object.assign(fakeContext(1), { createAnalyser: () => fakeContext().createGain() });
  service = new MixerService({ audioContext, instruments: new Map([['drum', { id: 'drum', output: audioContext.createGain() }]]) });
  service.masterBusInput = audioContext.createGain();
  service.mixerInserts.set('master', new MixerInsert(audioContext, 'master'));
  const engine = service.engine;
  Object.assign(engine, {
    mixerInserts: service.mixerInserts, mixerService: service, instrumentToInsert: service.instrumentToInsert,
    setMasterVolume: (gain) => service.setMasterVolume(gain),
    addEffectToInsert: (id, type, settings, fxId) => { if (!insert(id).effects.has(fxId)) insert(id).addEffect(fxId, audioContext.createGain(), settings, false, type); return fxId; },
    removeEffectFromInsert: (id, fxId) => insert(id).removeEffect(fxId),
  });
  for (const name of ['createMixerInsert', 'removeMixerInsert', 'createSend', 'removeSend', 'updateSendLevel', 'updateSendPreFader', 'routeInsertToMaster', 'routeInsertToBusExclusive', 'routeInstrumentToInsert']) engine[name] = (...how) => service[name](...how);
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  storeManager.registerStores({ useInstrumentsStore, useArrangementStore, useMixerStore, usePanelsStore, usePlaybackStore });
  useInstrumentsStore.setState({ instruments: [{ id: 'drum', name: 'Drum', mixerTrackId: 'kick' }] });
  useMixerStore.setState({
    mixerTracks: [
      track('master', { type: 'master', output: null }),
      track('kick', { volume: -6, pan: 0.2, output: 'group', sends: [{ busId: 'hall', level: 0.4, preFader: true }], insertEffects: [fx('eq', 'MultiBandEQ', { wet: 1 }), fx('drive', 'Saturator', { wet: 0.5 }), fx('clip', 'Clipper')] }),
      track('bass'), track('group', { type: 'bus' }), track('hall', { type: 'bus' }),
    ],
    activeChannelId: 'kick', mutedChannels: new Set(['kick']), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map(),
  });
  clearMixerHistory();
  await settled();
});
afterEach(() => { window.dispatchEvent(new Event('pointerup')); vi.restoreAllMocks(); useInstrumentsStore.setState({ instruments: [] }); clearMixerHistory(); });

describe('one gesture is one step', () => {
  it('a fader that is dragged goes back to where it was taken', () => {
    press();
    for (const db of [-7, -8, -12]) volume('kick', db);
    press();
    volume('bass', -3);
    expect(useMixerHistory.getState().past).toHaveLength(2);
    undoMixer();
    expect([of('bass').volume, of('kick').volume]).toEqual([0, -12]);
    undoMixer();
    expect(of('kick').volume).toBe(-6);
    expect(insert('kick').gainNode.gain.value).toBeCloseTo(10 ** (-6 / 20), 5);
    redoMixer();
    expect(of('kick').volume).toBe(-12);
  });

  it('turns of the wheel belong together, a later one does not', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    volume('kick', -7); now.mockReturnValue(1300); volume('kick', -8);
    now.mockReturnValue(3000); volume('kick', -9);
    expect(useMixerHistory.getState().past).toHaveLength(2);
  });

  it('what changes nothing is no step, and a new one ends the way forward', () => {
    volume('kick', -6);
    expect(useMixerHistory.getState().past).toHaveLength(0);
    volume('kick', -9); undoMixer(); press(); volume('bass', -1);
    expect(redoMixer()).toBeNull();
    expect(of('kick').volume).toBe(-6);
  });
});

describe('a deleted channel comes back', () => {
  const remove = (id) => mixerStep({ what: 'remove', id }, () => mixer().removeTrack(id));

  it('at its place, with its sound, its routes and its instruments', async () => {
    const before = of('kick'), order = ids();
    remove('kick');
    await settled();
    expect(insert('kick')).toBeUndefined();
    undoMixer();
    await settled();
    expect(ids()).toEqual(order);
    expect(of('kick')).toEqual(before);
    expect([...mixer().mutedChannels]).toEqual(['kick']);
    expect(mixer().activeChannelId).toBe('kick');
    expect(useInstrumentsStore.getState().instruments[0].mixerTrackId).toBe('kick');
    const kick = insert('kick');
    expect(kick.effectOrder).toEqual(['eq', 'drive', 'clip']);
    expect(kick.userMuted).toBe(true);
    expect([...kick.output.outputs]).toEqual([insert('group').input]);
    expect([...kick.sends.get('hall').gain.outputs]).toEqual([insert('hall').input]);
    expect(kick.sends.get('hall').preFader).toBe(true);
    expect(service.instrumentToInsert.get('drum')).toBe('kick');
  });

  it('a group gets back those who played into it', async () => {
    remove('group');
    expect(of('kick').output).toBe('master');
    undoMixer();
    await settled();
    expect(of('kick').output).toBe('group');
    expect([...insert('kick').output.outputs]).toEqual([insert('group').input]);
    redoMixer();
    await settled();
    expect([...insert('kick').output.outputs]).toEqual([service.masterBusInput]);
  });

  it('a new channel goes again, and what played into it plays into the master', async () => {
    const id = mixerStep({ what: 'add' }, () => mixer().addTrack('track'));
    useInstrumentsStore.getState().routeInstrumentToTrack('drum', id);
    undoMixer();
    await settled();
    expect(of(id)).toBeUndefined();
    expect(insert(id)).toBeUndefined();
    expect(useInstrumentsStore.getState().instruments[0].mixerTrackId).toBe('master');
  });
});

describe('effects', () => {
  it('a removed one comes back where it stood, with its settings', async () => {
    mixerStep({ what: 'fxRemove', id: 'kick' }, () => mixer().handleMixerEffectRemove('kick', 'drive'));
    expect(insert('kick').effectOrder).toEqual(['eq', 'clip']);
    undoMixer();
    await settled();
    expect(of('kick').insertEffects.map((e) => e.id)).toEqual(['eq', 'drive', 'clip']);
    expect(of('kick').insertEffects[1].settings.wet).toBe(0.5);
    expect(insert('kick').effectOrder).toEqual(['eq', 'drive', 'clip']);
  });

  it('an added one goes, and comes back as it was turned since', async () => {
    mixerStep({ what: 'fxAdd', id: 'bass' }, () => mixer().handleMixerEffectAdd('bass', 'Saturator', { wet: 0.2 }));
    await settled();
    const { id } = of('bass').insertEffects[0];
    expect([...insert('bass').effects.keys()]).toEqual([id]); // one id, in the project and in the engine
    mixer().handleMixerEffectChange('bass', id, 'wet', 0.9); // in its own window, which has a history of its own
    undoMixer();
    await settled();
    expect([of('bass').insertEffects.length, insert('bass').effects.size]).toEqual([0, 0]);
    redoMixer();
    await settled();
    expect(of('bass').insertEffects[0]).toMatchObject({ id, settings: { wet: 0.9 } });
  });

  it('order, power and mix go back one by one, the other settings stay', async () => {
    mixerStep({ what: 'fxOrder', id: 'kick', held: true }, () => mixer().reorderEffect('kick', 0, 2));
    mixerStep({ what: 'fxPower', id: 'kick' }, () => mixer().handleMixerEffectToggle('kick', 'drive'));
    mixerStep({ what: 'fxMix', id: 'kick', held: true, of: 'drive' }, () => mixer().handleMixerEffectChange('kick', 'drive', 'wet', 0.1));
    mixer().handleMixerEffectChange('kick', 'drive', 'tone', 0.7);
    const drive = () => of('kick').insertEffects.find((e) => e.id === 'drive');
    undoMixer();
    expect([drive().settings.wet, drive().settings.tone, drive().bypass]).toEqual([0.5, 0.7, true]);
    undoMixer();
    expect([drive().bypass, insert('kick').effects.get('drive').bypass]).toEqual([false, false]);
    undoMixer();
    await settled();
    expect(insert('kick').effectOrder).toEqual(['eq', 'drive', 'clip']);
  });
});

describe('routes', () => {
  it('sends and outputs go back, in the project and in the sound', async () => {
    mixerStep({ what: 'sendRemove', id: 'kick' }, () => mixer().removeSend('kick', 'hall'));
    mixerStep({ what: 'output', id: 'kick' }, () => mixer().routeToTrack('kick', 'master'));
    mixerStep({ what: 'sendAdd', id: 'bass' }, () => mixer().addSend('bass', 'hall', 0.7));
    undoMixer(); await settled();
    expect([of('bass').sends, insert('bass').sends.size]).toEqual([[], 0]);
    undoMixer(); await settled();
    expect([...insert('kick').output.outputs]).toEqual([insert('group').input]);
    undoMixer(); await settled();
    expect(of('kick').sends).toEqual([{ busId: 'hall', level: 0.4, preFader: true }]);
    expect(insert('kick').sends.get('hall').preFader).toBe(true);
    mixerStep({ what: 'sendTap', id: 'kick' }, () => mixer().toggleSendPreFader('kick', 'hall'));
    undoMixer(); await settled();
    expect([of('kick').sends[0].preFader, insert('kick').sends.get('hall').preFader]).toEqual([true, true]);
  });
});

describe('a step takes back only what it changed', () => {
  it('not what was done to the same channel in another place since', () => {
    volume('kick', -20);
    mixer().handleMixerParamChange('kick', 'pan', -1);
    mixer().setTrackName('kick', 'Boom');
    mixer().addTrack('track');
    const count = ids().length;
    undoMixer();
    expect(of('kick')).toMatchObject({ volume: -6, pan: -1, name: 'Boom' });
    expect(ids()).toHaveLength(count);
  });

  it('and passes over a channel that is gone', () => {
    volume('bass', -20);
    mixer().removeTrack('bass');
    expect(() => undoMixer()).not.toThrow();
    expect(of('bass')).toBeUndefined();
  });

  it('a solo is for listening: it stays as it is', () => {
    volume('kick', -20);
    mixer().toggleSolo('kick');
    undoMixer();
    expect([...mixer().soloedChannels]).toEqual(['kick']);
  });

  it('leaves untouched lists and channels the same objects', () => {
    const now = { mixerTracks: mixer().mixerTracks, mutedChannels: new Set(), monoChannels: new Set(), soloedChannels: new Set(), routes: new Map() };
    expect(rewind(now, now, now).mixerTracks).toBe(now.mixerTracks);
  });
});

it('in another window only the last move made there is taken back, if nothing else came after it', () => {
  usePanelsStore.getState().openPanel('channel-rack');
  const at = Date.now();
  volume('kick', -9);
  expect(undoMixerFrom('arrangement-v2', 0)).toBeNull();
  expect(undoMixerFrom('channel-rack', at + 60000)).toBeNull(); // a note was written after it
  expect(undoMixerFrom('channel-rack', at - 60000)).not.toBeNull();
  expect(of('kick').volume).toBe(-6);
});
