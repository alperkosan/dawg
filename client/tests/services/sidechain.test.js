import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixerService } from '@/lib/core/services/MixerService';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useMixerStore } from '@/store/useMixerStore';

/** A node that remembers what it is connected to */
const node = (extra = {}) => ({
  out: new Set(),
  connect(to) { this.out.add(to); },
  disconnect(to) { if (to) this.out.delete(to); else this.out.clear(); },
  ...extra,
});
const compressor = () => ({ type: 'Compressor', node: node({ numberOfInputs: 2 }), settings: {} });

const channel = () => Object.assign(Object.create(MixerInsert.prototype), {
  output: node(), input: node(), effects: new Map(), sidechainConnections: new Map(), sends: new Map(),
  setGain() {}, setPan() {}, setMute() {}, setSoloMute() {}, setMono() {}, setEffectBypass() {}, _updateEffectiveMute() {},
});

let service;
let duck;
const kick = () => service.mixerInserts.get('kick');
const heard = (source) => source.output.out.has(duck.node);

beforeEach(() => {
  service = new MixerService({ audioContext: { createGain: node, currentTime: 0 } });
  service.masterBusInput = node();
  duck = compressor();
  for (const id of ['bass', 'kick', 'drums']) service.mixerInserts.set(id, channel());
  service.mixerInserts.get('bass').effects.set('duck', duck);
});
afterEach(() => vi.restoreAllMocks());

describe('a compressor that listens to another channel', () => {
  it('hears it again when a saved project is opened, even if it comes first', async () => {
    const engine = {
      audioContext: { currentTime: 0 }, mixerService: service, mixerInserts: service.mixerInserts, instruments: new Map(),
      createMixerInsert: (id) => { const insert = channel(); service.mixerInserts.set(id, insert); return insert; },
      addEffectToInsert: vi.fn(),
    };
    service.mixerInserts.delete('kick');
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
    const track = (id, insertEffects = []) => ({ id, name: id, type: 'track', volume: 0, pan: 0, sends: [], insertEffects });
    useMixerStore.setState({
      mixerTracks: [track('bass', [{ id: 'duck', type: 'Compressor', settings: { scEnable: 1, scSourceId: 'kick' } }]), track('kick')],
      mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(),
    });
    await new EngineStateSyncService().syncMixerTracks();
    expect(heard(kick())).toBe(true);
  });

  it('still hears it after that channel is routed to a bus and back', () => {
    service.connectSidechain('bass', 'duck', 'kick');
    service.setTrackOutput('kick', 'drums');
    expect(heard(kick())).toBe(true);
    service.setTrackOutput('kick', 'master');
    expect(heard(kick())).toBe(true);
  });

  it('gets silence, not its own signal, when that channel is gone', () => {
    service.connectSidechain('bass', 'duck', 'kick');
    const gone = kick();
    service.mixerInserts.delete('kick');
    service.connectSidechain('bass', 'duck', 'kick');
    expect(heard(gone)).toBe(false);
    expect(heard(service.silentKey)).toBe(true);
  });

  it('is left alone when it listens to nobody', () => {
    service.connectSidechain('bass', 'duck', '');
    expect(service.mixerInserts.get('bass').sidechainConnections.size).toBe(0);
  });
});

describe('an EQ whose bands listen to another channel', () => {
  it('is wired because it has a second input, and keeps hearing after that channel is routed to a bus', () => {
    const bass = service.mixerInserts.get('bass');
    const postMessage = vi.fn();
    const eq = { type: 'MultiBandEQ', node: node({ numberOfInputs: 2, port: { postMessage } }), settings: {} };
    const clipper = { type: 'Clipper', node: node({ numberOfInputs: 1 }), settings: {} };
    bass.effects.set('eq', eq);
    bass.effects.set('clip', clipper);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.audioEngine = { mixerInserts: service.mixerInserts };
    try {
      bass.updateEffectSettings('eq', { scSourceId: 'kick' });
      bass.updateEffectSettings('clip', { scSourceId: 'kick' });
    } finally {
      delete window.audioEngine;
    }
    expect(kick().output.out.has(eq.node)).toBe(true);
    expect(kick().output.out.has(clipper.node)).toBe(false);
    expect(postMessage).toHaveBeenCalledWith({ type: 'sidechain', connected: true });
    service.setTrackOutput('kick', 'drums');
    expect(kick().output.out.has(eq.node)).toBe(true);
  });
});
