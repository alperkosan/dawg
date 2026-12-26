import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportManager } from '@/lib/audio/AudioExportManager';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { routeLatency } from '@/lib/audio/mixerRoutes';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

const insert = (id, ...types) => ({
  label: id, gainNode: { gain: { value: 0.5 } }, panNode: { pan: { value: 0 } }, sends: new Map(),
  effects: new Map(types.map((type) => [`${id}-${type}`, { type, bypass: false, settings: {} }])),
});
const track = (id, type, more = {}) => ({ id, name: id, type, sends: [], insertEffects: [], output: 'master', ...more });

beforeEach(() => { ['log', 'warn'].forEach((k) => vi.spyOn(console, k).mockImplementation(() => {})); });
afterEach(() => vi.restoreAllMocks());

describe('an export of a track that plays through a bus', () => {
  it('takes the bus with it, and whatever that bus feeds', async () => {
    const mixerInserts = new Map(Object.entries({
      kick: insert('kick'), drums: insert('drums', 'Vinyl'), all: insert('all', 'Saturator'), room: insert('room', 'ModernReverb'), other: insert('other'),
    }));
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ mixerInserts, instruments: new Map() });
    useInstrumentsStore.setState({ instruments: [{ id: 'k', name: 'Kick', type: 'sample', mixerTrackId: 'kick' }] });
    useMixerStore.setState({ mixerTracks: [
      track('kick', 'track', { output: 'drums' }),
      track('drums', 'bus', { output: 'all', sends: [{ busId: 'room', level: 0.4 }] }),
      track('all', 'bus'), track('room', 'bus'), track('other', 'bus'),
    ] });

    const { patternData } = await exportManager._preparePatternSnapshot({ data: { k: [{ startTime: 0 }] } });
    const { mixerTracks } = patternData;
    expect(Object.keys(mixerTracks).sort()).toEqual(['all', 'drums', 'kick', 'room']);
    expect(mixerTracks.kick.output).toBe('drums');
    expect(mixerTracks.drums.output).toBe('all');
    expect(mixerTracks.drums.insertEffects.map((fx) => fx.type)).toEqual(['Vinyl']);
  });

  it('counts the delay of the buses on the way, once', () => {
    vi.spyOn(EffectFactory, 'getLatencySamples').mockImplementation((type) => ({ A: 100, B: 20, C: 3 })[type]);
    const fx = (...types) => ({ insertEffects: types.map((type) => ({ type, settings: {} })) });
    const tracks = {
      kick: { ...fx('A'), output: 'drums' }, bass: { ...fx('A'), output: 'master' }, drums: { ...fx('B'), output: 'all' }, all: fx('C'),
      loopA: { ...fx('B'), output: 'loopB' }, loopB: { ...fx('C'), output: 'loopA' }, off: { insertEffects: [{ type: 'A', bypass: true }] },
    };
    expect(['kick', 'bass', 'loopA', 'off', 'missing'].map((id) => routeLatency(id, tracks, 44100))).toEqual([123, 100, 23, 0, 0]);
  });
});

it('leaves the volume of a synth alone, in the file and in the studio', async () => {
  const live = { preset: { masterVolume: 0.3 }, presetName: 'A', masterGain: { gain: { value: 0.72 } } };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ mixerInserts: new Map([['s', insert('s')]]), instruments: new Map([['n', live]]) });
  useInstrumentsStore.setState({ instruments: [{ id: 'n', name: 'Nova', type: 'zenith', mixerTrackId: 's' }] });
  useMixerStore.setState({ mixerTracks: [track('s', 'track')] });
  const { patternData } = await exportManager._preparePatternSnapshot({ data: { n: [{ startTime: 0 }] } });
  expect(patternData.instruments.n.preset.masterVolume).toBe(0.3);
  expect(live.preset.masterVolume).toBe(0.3);
});
