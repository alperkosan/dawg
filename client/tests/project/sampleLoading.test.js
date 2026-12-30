import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchSound } from '@/lib/audio/fetchSound';
import { audioBufferPool } from '@/lib/audio/AudioBufferPool';
import { getProjectBufferManager } from '@/lib/audio/ProjectBufferManager';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader';
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';

vi.mock('@/lib/audio/fetchSound', () => ({ fetchSound: vi.fn() }));
const manager = getProjectBufferManager();
const sample = (id, url = id) => ({ id, type: 'sample', url, name: id, mixerTrackId: 'drums' });
const pcm = url => ({ url, length: 2048, numberOfChannels: 1 });
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const snapshot = [useInstrumentsStore, useMixerStore].map(store => [store, store.getState()]);
let engine;
beforeEach(() => {
  engine = new NativeAudioEngineFacade();
  engine.audioContext = { decodeAudioData: vi.fn(async url => pcm(url)) };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  fetchSound.mockReset().mockImplementation(async url => ({ ok: true, arrayBuffer: async () => url }));
});
afterEach(() => {
  replaceWorkspace();
  manager.clear();
  for (const [store, state] of snapshot) store.setState(state, true);
  vi.restoreAllMocks();
});

it('decodes four at a time, including previews alongside a large kit', async () => {
  const gate = deferred();
  const urls = Array.from({ length: 100 }, (_, index) => String(index));
  let peak = 0, loading = 0;
  engine.audioContext.decodeAudioData.mockImplementation(async url => {
    peak = Math.max(peak, ++loading);
    await gate.promise;
    loading--;
    return pcm(url);
  });
  const kit = manager.preloadProjectSamples({ instruments: [{ multiSamples: urls.map(url => ({ url })) }] }, engine.audioContext);
  const preview = SampleLoader.load('preview', engine.audioContext);
  await vi.waitFor(() => expect(peak).toBe(4));
  expect(fetchSound).toHaveBeenCalledTimes(16); // the network is asked for more than are decoded
  gate.resolve();
  await Promise.all([kit, preview]);
  expect(fetchSound).toHaveBeenCalledTimes(101);
  expect(peak).toBe(4);
});

it('takes sixteen small files into memory while they wait, but only four large ones', async () => {
  const peakOf = async (length, name) => {
    const gate = deferred();
    let bodies = 0;
    fetchSound.mockImplementation(async url => ({
      ok: true, headers: new Headers(length ? { 'content-length': String(length) } : {}), arrayBuffer: async () => { bodies++; return url; },
    }));
    engine.audioContext.decodeAudioData.mockImplementation(async url => { await gate.promise; return pcm(url); });
    const kit = manager.preloadProjectSamples({ instruments: [{ multiSamples: Array.from({ length: 40 }, (_, i) => ({ url: name + i })) }] }, engine.audioContext);
    await new Promise(resolve => { setTimeout(resolve, 20); });
    const held = bodies;
    gate.resolve();
    await kit;
    expect(bodies).toBe(40);
    return held;
  };
  expect(await peakOf(60_000, 'small')).toBe(16);
  expect(await peakOf(50e6, 'large')).toBe(4);
  expect(await peakOf(null, 'unknown')).toBe(4);
});

it('hands one shared decode to the engine and multisample loader, keeping other channels alive', async () => {
  const kit = { id: 'kit', type: 'sample', multiSamples: [{ url: 'kick' }, { url: 'kick' }] };
  const instruments = [sample('a', 'kick'), sample('b', 'kick'), kit];
  await ProjectSerializer._preloadProjectSamples({ instruments });
  const multi = await SampleLoader.preloadInstrument(kit, engine.audioContext);
  expect(engine.sampleBuffers.get('a')).toBe(multi.get('kick'));
  expect(engine.sampleBuffers.get('b')).toBe(multi.get('kick'));
  expect(engine.audioContext.decodeAudioData).toHaveBeenCalledTimes(1);
  await engine.preloadSamples([sample('c', 'hat')]);
  expect(engine.sampleBuffers.size).toBe(3);
  engine.cleanUnusedBuffers(new Set(['c']));
  expect(engine.sampleCache.has('kick')).toBe(false);
  expect(multi.get('kick').url).toBe('kick');
  expect(engine.sampleCache.has('hat')).toBe(true);
});

it('discards late decodes on project replacement even with the same URL and channel ID', async () => {
  const gate = deferred();
  engine.audioContext.decodeAudioData.mockImplementationOnce(() => gate.promise);
  const project = { instruments: [sample('snare')] };
  const old = ProjectSerializer._preloadProjectSamples(project);
  await vi.waitFor(() => expect(engine.audioContext.decodeAudioData).toHaveBeenCalledOnce());
  replaceWorkspace();
  manager.clear();
  await ProjectSerializer._preloadProjectSamples(project);
  const fresh = engine.sampleBuffers.get('snare');
  gate.resolve(pcm('old'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(audioBufferPool.peek('snare')).toBe(fresh);
  expect(engine.sampleBuffers.get('snare')).toBe(fresh);
  expect(fetchSound).toHaveBeenCalledTimes(2);
});

it('aborts queued work and active fetches without starting the rest of an old kit', async () => {
  fetchSound.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const old = manager.preloadProjectSamples({ instruments: Array.from({ length: 20 }, (_, i) => sample(String(i))) }, engine.audioContext);
  manager.clear();
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchSound).toHaveBeenCalledTimes(16);
  expect(manager.getStats().count).toBe(0);
});

it('keeps successful samples if another sample fails and can retry the missing one', async () => {
  fetchSound.mockResolvedValueOnce({ ok: false, status: 404 });
  const project = { instruments: [sample('missing'), sample('hat')] };
  const { missing, buffers } = await manager.preloadProjectSamples(project, engine.audioContext);
  expect([...missing]).toEqual(['missing']);
  expect(buffers.get('hat').url).toBe('hat');
  expect((await manager.getBuffer('missing', engine.audioContext)).url).toBe('missing');
});

it('does not finish opening until the slowest creation and routing have completed', async () => {
  const gate = deferred();
  const track = { id: 'drums', name: 'Drums', sends: [], insertEffects: [] };
  useMixerStore.setState({ mixerTracks: [track] });
  useInstrumentsStore.setState({ instruments: [sample('pno'), sample('glass')] });
  engine.mixerInserts.set('drums', { effects: new Map(), sends: new Map() });
  const create = vi.spyOn(engine, 'createInstrument').mockImplementation(async ({ id }) => {
    if (id === 'glass') await gate.promise;
    const instrument = { output: {} };
    engine.instruments.set(id, instrument);
    return instrument;
  });
  const route = vi.spyOn(engine, 'routeInstrumentToInsert').mockReturnValue(true);
  let ready = false;
  const open = ProjectSerializer.deserialize({}, engine).then(() => { ready = true; });
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  const other = EngineStateSyncService.getInstance().syncInstrumentsToMixerInserts();
  expect(ready).toBe(false);
  gate.resolve();
  await Promise.all([open, other]);
  expect(create).toHaveBeenCalledTimes(2);
  expect(route).toHaveBeenCalledWith('glass', 'drums');
  expect(ready).toBe(true);
});
