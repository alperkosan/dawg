import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixerService } from '@/lib/core/services/MixerService';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { silentChannels, useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { storeManager } from '@/store/StoreManager';
import { fakeContext } from '../audio/fakeAudio.js';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const mixer = () => useMixerStore.getState();
let service; let engine;
const insert = (id) => service.mixerInserts.get(id);

beforeEach(() => {
  const audioContext = Object.assign(fakeContext(1), { createAnalyser: () => fakeContext().createGain() });
  service = new MixerService({ audioContext });
  service.masterBusInput = audioContext.createGain();
  service.mixerInserts.set('master', new MixerInsert(audioContext, 'master'));
  engine = {
    audioContext, mixerInserts: service.mixerInserts, instruments: new Map(), mixerService: service,
    createMixerInsert: (id, name) => service.createMixerInsert(id, name), removeMixerInsert: (id) => service.removeMixerInsert(id),
    createSend: (...send) => service.createSend(...send), removeSend: (...send) => service.removeSend(...send),
    routeInsertToMaster: (id) => service.routeInsertToMaster(id), routeInsertToBusExclusive: (...way) => service.routeInsertToBusExclusive(...way),
    routeInstrumentToInsert: vi.fn(() => true),
  };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  storeManager.registerStores({ useInstrumentsStore, useArrangementStore, useMixerStore, usePanelsStore, usePlaybackStore });
  const tracks = [track('master', { type: 'master' }), track('kick'), track('lead')];
  useMixerStore.setState({ mixerTracks: tracks, mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set() });
  tracks.forEach(({ id }) => service.createMixerInsert(id));
  useInstrumentsStore.setState({ instruments: [{ id: 'drum', name: 'Drum', mixerTrackId: 'kick' }, { id: 'keys', name: 'Keys', mixerTrackId: 'lead' }] });
});
afterEach(() => { vi.restoreAllMocks(); useInstrumentsStore.setState({ instruments: [] }); useMixerStore.setState({ soloedChannels: new Set(), mutedChannels: new Set(), monoChannels: new Set() }); });

describe('a channel that is removed', () => {
  it('takes its solo along: the others sound again, in the studio and in the file', () => {
    mixer().toggleSolo('kick');
    expect(insert('lead').isMuted).toBe(true);
    mixer().removeTrack('kick');
    expect([...mixer().soloedChannels]).toEqual([]);
    expect(insert('lead').isMuted).toBe(false);
    expect([...silentChannels()]).toEqual([]);
  });

  it('leaves no mute or mono behind, and another solo as it is', () => {
    mixer().toggleMute('kick'); mixer().toggleMono('kick'); mixer().toggleSolo('kick'); mixer().toggleSolo('lead');
    mixer().removeTrack('kick');
    expect([[...mixer().mutedChannels], [...mixer().monoChannels], [...mixer().soloedChannels]]).toEqual([[], [], ['lead']]);
    expect(insert('lead').isMuted).toBe(false);
  });

  it('hands its instruments to the master, so that they stay in the rack', () => {
    mixer().removeTrack('kick');
    expect(useInstrumentsStore.getState().instruments.map((i) => i.mixerTrackId)).toEqual(['master', 'lead']);
    expect(engine.routeInstrumentToInsert).toHaveBeenCalledWith('drum', 'master');
  });

  it('ends every send and every output that went to it', () => {
    const hall = mixer().addTrack('bus');
    mixer().addSend('kick', hall, 0.7, false);
    mixer().routeToTrack('lead', hall);
    mixer().removeTrack(hall);
    expect(insert('kick').sends.size).toBe(0);
    expect([...insert('lead').output.outputs]).toEqual([service.masterBusInput]);
  });
});

describe('a new bus', () => {
  it('never has the id of another one, nor of one that was removed', () => {
    const ids = [mixer().addTrack('bus'), mixer().addTrack('bus')];
    mixer().removeTrack(ids[0]);
    ids.push(mixer().addTrack('bus'));
    expect(new Set(ids).size).toBe(3);
    ids.forEach((id) => expect(id).toMatch(/^bus-/));
    const names = mixer().mixerTracks.filter((t) => t.type === 'bus').map((t) => t.name);
    expect(new Set(names).size).toBe(2);
  });

  it('gets the sound that is sent to it, also in place of a removed one', () => {
    const old = mixer().addTrack('bus');
    mixer().addSend('kick', old, 0.7, false);
    mixer().removeTrack(old);
    const hall = mixer().addTrack('bus');
    mixer().addSend('kick', hall, 0.7, false);
    expect([...insert('kick').sends.get(hall).gain.outputs]).toEqual([insert(hall).input]);
  });
});
