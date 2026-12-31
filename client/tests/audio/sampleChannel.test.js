import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { channelFromAsset, channelFromSound, withTheirSounds } from '@/lib/audio/sampleChannel';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { localAudioCache } from '@/lib/audio/LocalAudioCache';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePanelsStore } from '@/store/usePanelsStore';

const sound = (...samples) => ({ numberOfChannels: 1, length: samples.length, sampleRate: 48000, duration: samples.length / 48000, getChannelData: () => Float32Array.from(samples) });
const bytesOf = (url) => Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
const wav = (url) => { const v = new DataView(bytesOf(url).buffer); return { format: v.getUint16(20, true), bits: v.getUint16(34, true), v }; };
const channels = () => useInstrumentsStore.getState().instruments;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
});
afterEach(() => { audioAssetManager.clearAll(); vi.restoreAllMocks(); });

describe('a rendered sound as a Sampler channel', () => {
  it('carries its sound into the saved project, and opens its window', async () => {
    const added = await channelFromSound({ name: 'Pattern 1 (Audio)', buffer: sound(0, 0.5, -0.5) });
    expect(added).toMatchObject({ type: 'sample', name: 'Pattern 1 (Audio)', cutItself: false });
    expect(usePanelsStore.getState().instrumentEditorId).toBe(added.id);
    const [saved] = JSON.parse(JSON.stringify(ProjectSerializer.serializeInstruments(useInstrumentsStore.getState(), { samples: [] })));
    const { format, bits, v } = wav(saved.url);
    expect([format, bits, v.getUint32(40, true)]).toEqual([1, 24, 9]);
  });

  it('keeps what is louder than full scale', async () => {
    const { url } = await channelFromSound({ name: 'Loud', buffer: sound(0, 1.5) });
    const { format, bits, v } = wav(url);
    expect([format, bits, v.getFloat32(48, true)]).toEqual([3, 32, 1.5]);
  });

  it('does not land in a project opened meanwhile', async () => {
    const adding = channelFromSound({ name: 'Late', buffer: sound(0.1) });
    replaceWorkspace();
    expect(await adding).toBeNull();
    expect(channels()).toEqual([]);
  });

  it('uses the address of a sound that has one, and says when there is no sound', async () => {
    await audioAssetManager.addAsset({ id: 'vox', name: 'Vox', buffer: sound(0.1), url: '/a/vox.wav', metadata: { addToInstruments: false } });
    expect((await channelFromAsset('vox', { slices: [0.5] })).url).toBe('/a/vox.wav');
    expect(await channelFromAsset('gone')).toBeNull();
    expect(channels()).toHaveLength(1);
  });

  it('brings back channels that were saved with only the id of their sound', async () => {
    vi.spyOn(localAudioCache, 'loadAudioAsset').mockImplementation(async (id) => (id === 'frozen_1' ? { arrayBuffer: new Uint8Array([1, 2]).buffer } : null));
    const [found, lost, other] = await withTheirSounds([
      { type: 'sample', url: 'frozen_1', assetId: 'frozen_1' }, { type: 'sample', url: 'frozen_2', assetId: 'frozen_2' }, { type: 'sample', url: '/k.wav', assetId: 'k' },
    ]);
    expect([...bytesOf(found.url)]).toEqual([1, 2]);
    expect([lost.url, other.url]).toEqual(['frozen_2', '/k.wav']);
  });
});
