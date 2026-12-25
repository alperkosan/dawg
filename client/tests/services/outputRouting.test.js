import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixerService } from '@/lib/core/services/MixerService';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useMixerStore } from '@/store/useMixerStore';

/** A node that remembers what it is connected to */
const node = () => ({
  out: new Set(),
  connect(to) { this.out.add(to); },
  disconnect(to) { if (to) this.out.delete(to); else this.out.clear(); },
});
const channel = () => Object.assign(Object.create(MixerInsert.prototype), {
  output: node(), input: node(), effects: new Map(), sidechainConnections: new Map(), sends: new Map(),
  setGain() {}, setPan() {}, setMute() {}, setSoloMute() {}, setMono() {}, setEffectBypass() {}, _updateEffectiveMute() {},
});
const track = (id, output = 'master', type = 'track') => ({ id, name: id, type, volume: 0, pan: 0, output, sends: [], insertEffects: [] });

let service;
const open = async (...mixerTracks) => {
  useMixerStore.setState({ mixerTracks, mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set() });
  await new EngineStateSyncService().syncMixerTracks();
};
const playsInto = (id) => [...service.mixerInserts.get(id).output.out];
const inputOf = (id) => service.mixerInserts.get(id).input;

beforeEach(() => {
  service = new MixerService({ audioContext: { createGain: node, currentTime: 0 } });
  service.masterBusInput = node();
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({
    audioContext: { currentTime: 0 }, mixerService: service, mixerInserts: service.mixerInserts, instruments: new Map(),
    createMixerInsert: (id) => {
      const insert = channel();
      insert.output.connect(service.masterBusInput);
      service.mixerInserts.set(id, insert);
      return insert;
    },
    addEffectToInsert: vi.fn(),
  });
});
afterEach(() => vi.restoreAllMocks());

describe('the group a channel plays through', () => {
  it('is there as soon as a saved project is opened, even if the group comes last', async () => {
    await open(track('kick', 'drums'), track('bass'), track('drums', 'master', 'bus'));
    expect(playsInto('kick')).toEqual([inputOf('drums')]);
    expect(playsInto('bass')).toEqual([service.masterBusInput]);
    expect(playsInto('drums')).toEqual([service.masterBusInput]);
  });

  it('does not stay behind for the next project', async () => {
    await open(track('kick', 'drums'), track('drums', 'master', 'bus'));
    await open(track('kick'), track('drums', 'master', 'bus'));
    expect(playsInto('kick')).toEqual([service.masterBusInput]);
  });

  it('is found again when the next project has its own under the same name', async () => {
    await open(track('kick', 'drums'), track('drums', 'master', 'bus'));
    service.mixerInserts.delete('drums');
    await open(track('kick', 'drums'), track('drums', 'master', 'bus'));
    expect(playsInto('kick')).toEqual([inputOf('drums')]);
  });

  it('leaves the channel on the master when it does not exist', async () => {
    await open(track('kick', 'gone'), track('loop', 'loop'));
    expect(playsInto('kick')).toEqual([service.masterBusInput]);
    expect(playsInto('loop')).toEqual([service.masterBusInput]);
  });
});
