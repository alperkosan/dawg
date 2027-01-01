import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioExportManager } from '@/lib/audio/AudioExportManager';
import { buildLiveConsolidationSnapshot } from '@/lib/audio/ConsolidationService';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { fakeContext } from './fakeAudio.js';

// A pattern, a stem and the song are written by two paths. What the channel does to the sound has to be the same in both.
let insert; let engine;
const pattern = async () => (await AudioExportManager.prototype._preparePatternSnapshot.call(
  Object.assign(Object.create(AudioExportManager.prototype), {}), { data: { n: [{ startTime: 0 }] } })).patternData.mixerTracks.bass;
const song = () => buildLiveConsolidationSnapshot().mixerTracks.bass;
const chain = (track) => track.insertEffects.map((fx) => `${fx.id}${fx.bypass ? ' off' : ''}`);

beforeEach(() => {
  insert = new MixerInsert(fakeContext(1), 'bass');
  const fx = (id, type, bypass = false) => ({ id, type, bypass, settings: {} });
  const list = [fx('drive', 'Saturator'), fx('eq', 'MultiBandEQ'), fx('room', 'ModernReverb', true)];
  list.forEach(({ id, type, bypass }) => insert.addEffect(id, fakeContext().createGain(), {}, bypass, type));
  engine = { mixerInserts: new Map([['bass', insert]]), instruments: new Map(), _qualityBypassedEffects: new Set(), reorderEffects() {} };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  useInstrumentsStore.setState({ instruments: [{ id: 'n', name: 'n', type: 'zenith', mixerTrackId: 'bass' }] });
  useMixerStore.setState({
    mixerTracks: [{ id: 'master', name: 'Master', type: 'master', volume: 0, pan: 0, insertEffects: [], sends: [] }, { id: 'bass', name: 'bass', type: 'track', volume: -6, pan: 0.5, output: 'master', sends: [], insertEffects: list }],
    mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(),
  });
});
afterEach(() => { vi.restoreAllMocks(); useInstrumentsStore.setState({ instruments: [] }); });

it('the effects are in the order that is heard, also after they were moved', async () => {
  insert.reorderEffects(0, 1);
  expect(chain(song())).toEqual(['eq', 'drive', 'room off']);
  expect(chain(await pattern())).toEqual(['eq', 'drive', 'room off']);
});

it('Low Load spares the studio, not the file', async () => {
  for (const id of ['drive', 'eq']) { insert.setEffectBypass(id, true); engine._qualityBypassedEffects.add(`bass:${id}`); }
  expect(chain(song())).toEqual(['drive', 'eq', 'room off']);
  expect(chain(await pattern())).toEqual(['drive', 'eq', 'room off']);
});

it('the fader and the pan are where they were put, while the sleeping studio has not moved them yet', async () => {
  const { gain, pan } = song();
  expect(await pattern()).toMatchObject({ gain, pan });
});

it('a master switched to mono is mono in the file', async () => {
  const { RenderEngine } = await import('@/lib/audio/RenderEngine');
  const context = fakeContext();
  for (const mono of [false, true]) {
    context.made.length = 0;
    await RenderEngine.prototype._createOfflineMixerChannel.call({}, context, context.createGain(), { id: 'master', gain: 1, pan: 0.2, mono, insertEffects: [] });
    expect(context.made.find((node) => node.kind === 'StereoPanner').channelCount).toBe(mono ? 1 : undefined);
  }
});
