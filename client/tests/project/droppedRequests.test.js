import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api.js';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';

// Chrome drops what is on its way when it sets up an extension, in a new profile about five seconds after the start.
// That is when the studio loads its sounds (measured 2027-01-01: net::ERR_ABORTED, "TypeError: Failed to fetch").
const dropped = () => new TypeError('Failed to fetch');
const answer = (body) => ({ ok: true, json: async () => body, arrayBuffer: async () => body });
beforeEach(() => {
  vi.useFakeTimers();
  ['error', 'warn', 'log'].forEach((kind) => vi.spyOn(console, kind).mockImplementation(() => {}));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const folders = () => JSON.stringify(useFileBrowserStore.getState().fileTree);

it('still lists the sounds', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ totalFiles: 1, directories: [{ path: 'cowbells', name: 'cowbells', files: [{ name: 'a.wav', url: '/a.wav' }] }] })));
  fetch.mockRejectedValueOnce(dropped());
  const done = useFileBrowserStore.getState().loadAudioManifest();
  await vi.runAllTimersAsync();
  await done;
  expect(folders()).toContain('Cowbells');
});

it('still lists the sounds of the library', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ directories: [] })));
  vi.spyOn(apiClient, 'listSystemAssets').mockRejectedValueOnce(dropped()).mockResolvedValue({ assets: [{ id: 's1', name: 'Shaker', storageUrl: '/s.wav' }] });
  vi.spyOn(apiClient, 'listSystemPacks').mockRejectedValueOnce(dropped()).mockResolvedValue({ packs: [] });
  const done = useFileBrowserStore.getState().loadSystemAssets();
  await vi.runAllTimersAsync();
  expect((await done).assets).toHaveLength(1);
});

it('still loads a sound for the arrangement', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer(new ArrayBuffer(8))));
  fetch.mockRejectedValueOnce(dropped());
  const context = audioAssetManager.audioContext;
  audioAssetManager.audioContext = { decodeAudioData: async () => ({ duration: 1, sampleRate: 44100, numberOfChannels: 1, length: 44100 }) };
  const sound = audioAssetManager.loadAsset('/dropped-once.wav');
  sound.catch(() => {});
  await vi.runAllTimersAsync();
  try {
    expect((await sound).duration).toBe(1);
  } finally {
    audioAssetManager.audioContext = context;
  }
});
