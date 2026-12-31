import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadFile } from '@/lib/services/uploadService.js';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { localAudioCache } from '@/lib/audio/LocalAudioCache';
import { forgetClipSounds, soundsUnderWay, storeClipSounds } from '@/lib/project/clipSounds';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';

vi.mock('@/lib/services/uploadService.js', () => ({ uploadFile: vi.fn() }));

const MADE = 1_800_000_000_000;
const buffer = { numberOfChannels: 1, length: 2, sampleRate: 48000, duration: 2 / 48000, getChannelData: () => Float32Array.from([0, 0.5]) };
const store = () => useProjectAudioStore.getState();
const saved = () => ProjectSerializer.serializeAudioAssets(store()).map((a) => a.url);
let cache;

function made(id, { type = 'frozen', placed = true, cachedAt = MADE + 50, metadata = {}, cached = {} } = {}) {
  store().addSample({ id, assetId: id, name: id, type, createdAt: MADE, metadata });
  if (placed) useArrangementStore.setState((s) => ({ arrangementClips: [...s.arrangementClips, { id: `c-${id}`, type: 'audio', assetId: id }] }));
  if (cachedAt) cache.set(id, { arrayBuffer: new Uint8Array([1, 2, 3]).buffer, metadata: cached, updatedAt: cachedAt });
}

beforeEach(() => {
  for (const level of ['log', 'warn']) vi.spyOn(console, level).mockImplementation(() => {});
  cache = new Map();
  vi.spyOn(localAudioCache, 'loadAudioAsset').mockImplementation(async (id) => cache.get(id) || null);
  vi.spyOn(localAudioCache, 'saveAudioAsset').mockImplementation(async (id, data) => { cache.set(id, data); return true; });
  let n = 0;
  uploadFile.mockReset().mockImplementation(async () => ({ id: `f${++n}` }));
  forgetClipSounds();
  store().clearAll();
  useArrangementStore.setState({ arrangementClips: [] });
});
afterEach(() => { audioAssetManager.clearAll(); vi.restoreAllMocks(); });

describe('the sounds of clips become files of the user', () => {
  it('names the file in the project, once, and keeps it here for the next opening', async () => {
    made('loop');
    expect(await storeClipSounds()).toEqual({ told: 1, failed: [] });
    expect(saved()).toEqual([expect.stringMatching(/\/assets\/f1\/file$/)]);
    const [file] = uploadFile.mock.calls[0];
    expect([file.name, file.type, file.size]).toEqual(['loop.wav', 'audio/wav', 3]);
    expect([...cache.keys()].some((key) => key.startsWith('download:') && key.endsWith(':loop'))).toBe(true);
    expect(await storeClipSounds()).toEqual({ told: 0, failed: [] });
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });

  it('keeps a recording as it was recorded, also before it is placed', async () => {
    made('take', { type: 'recording', placed: false, metadata: { mimeType: 'audio/webm;codecs=opus' } });
    await storeClipSounds();
    expect(uploadFile.mock.calls[0][0]).toMatchObject({ name: 'take.webm', type: 'audio/webm' });
  });

  it('takes the sound from the studio when the browser did not keep it', async () => {
    made('loop', { cachedAt: null });
    await audioAssetManager.addAsset({ id: 'loop', name: 'loop', buffer, metadata: { addToInstruments: false } });
    await storeClipSounds();
    expect(uploadFile.mock.calls[0][0].size).toBe(44 + 6); // 24 bits
    expect(audioAssetManager.assets.get('loop').url).toBe(saved()[0]);
  });

  it('never stores a sound made again from the pattern of today, nor one nobody plays', async () => {
    made('marked', { cached: { rehydrated: true } });
    made('later', { cachedAt: MADE + 86_400_000 });
    made('memory', { cachedAt: null });
    await audioAssetManager.addAsset({ id: 'memory', name: 'memory', buffer, metadata: { addToInstruments: false, rehydratedAt: 1 } });
    made('unplaced', { placed: false });
    expect(await storeClipSounds()).toEqual({ told: 0, failed: [] });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(saved()).toEqual([null, null, null, null]);
  });

  it('says which could not be stored, and tries again only when asked to', async () => {
    made('loop');
    uploadFile.mockRejectedValueOnce(new Error('quota'));
    expect(await storeClipSounds()).toEqual({ told: 0, failed: ['loop'] });
    expect(await storeClipSounds()).toEqual({ told: 0, failed: [] });
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(await storeClipSounds({ again: true })).toEqual({ told: 1, failed: [] });
  });

  it('leaves a project opened meanwhile alone, and need not send the sound again', async () => {
    made('loop');
    let arrive;
    uploadFile.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    const storing = storeClipSounds();
    await vi.waitFor(() => expect(arrive).toBeTruthy());
    expect(soundsUnderWay()).toBe(true);
    replaceWorkspace();
    arrive({ id: 'late' });
    expect(await storing).toEqual({ told: 0, failed: [] });
    expect([saved(), soundsUnderWay()]).toEqual([[null], false]);
    expect((await storeClipSounds()).told).toBe(1);
    expect(saved()[0]).toMatch(/late/);
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });
});
