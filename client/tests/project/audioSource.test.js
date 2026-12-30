import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { audioAssetManager as audio } from '@/lib/audio/AudioAssetManager';
import { localAudioCache as disk } from '@/lib/audio/LocalAudioCache';
import { fetchSound } from '@/lib/audio/fetchSound';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';

vi.mock('@/lib/audio/fetchSound', () => ({ fetchSound: vi.fn() }));
const id = 'shared';
const a = 'data:audio/wav;base64,AQ==';
const b = 'data:audio/wav;base64,Ag==';
const samples = new Map();
const pcm = n => ({ duration: 1, sampleRate: 48000, numberOfChannels: 1, value: n });
const bytes = n => new Uint8Array([n]).buffer;
const response = n => ({ ok: true, arrayBuffer: async () => bytes(n) });
const clip = { id: 'c', type: 'audio', trackId: 't', assetId: id, startTime: 0, duration: 1 };
const project = (url, extra = {}) => ({
  audio_assets: [{ id, assetId: id, name: 'Vocal', type: 'audio', url, ...extra }],
  arrangement: { tracks: [{ id: 't' }], clips: [clip, { ...clip, id: 'd', startTime: 1 }] },
});
const open = data => ProjectSerializer.openInStudio(data);
const value = () => audio.getAsset(id)?.buffer.value;
const decode = vi.fn(async buffer => pcm(new Uint8Array(buffer)[0]));

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ audioContext: { decodeAudioData: decode }, instruments: new Map(), createMixerInsert: vi.fn() });
  vi.spyOn(disk, 'loadAudioAsset').mockImplementation(async key => samples.get(key));
  vi.spyOn(disk, 'saveAudioAsset').mockImplementation(async (key, arrayBuffer, metadata) => {
    samples.set(key, { arrayBuffer, metadata });
    return true;
  });
  fetchSound.mockImplementation(async url => response([a, '/a.wav'].includes(url) ? 1 : 2));
});
afterEach(() => {
  replaceWorkspace();
  audio.clearAll();
  samples.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('uses the embedded source on first play, switching and cold reopen despite a stale bare ID', async () => {
  samples.set(id, { arrayBuffer: bytes(99) });
  await open(project(a));
  expect(value()).toBe(1);
  await open(project(a));
  expect(decode).toHaveBeenCalledTimes(1);
  await open(project(b));
  expect(value()).toBe(2);
  audio.clearAll();
  await ProjectSerializer.deserialize(project(a));
  expect(value()).toBe(1);
  expect(samples.get(id).arrayBuffer).toEqual(bytes(99));
});

it('separates remote sources on disk and keeps both available offline', async () => {
  samples.set(id, { arrayBuffer: bytes(99) });
  for (const [url, n] of [['/a.wav', 1], ['/b.wav', 2]]) {
    await open(project(url));
    expect(value()).not.toBe(99);
    await vi.waitFor(() => expect(value()).toBe(n));
  }
  fetchSound.mockRejectedValue(new Error('offline'));
  for (const [url, n] of [['/a.wav', 1], ['/b.wav', 2]]) {
    audio.clearAll();
    await open(project(url));
    expect(value()).toBe(n);
  }
  expect(fetchSound).toHaveBeenCalledTimes(2);
});

it('cannot play a previous source while a replacement is unavailable', async () => {
  await audio.addAsset({ id, buffer: pcm(1), url: a, metadata: { addToInstruments: false } });
  fetchSound.mockResolvedValue({ ok: false });
  await open(project(b));
  expect(value()).toBeUndefined();
});

it('keeps local takes on their original key even after a URL used the same ID', async () => {
  samples.set(id, { arrayBuffer: bytes(42), metadata: { recorded: true } });
  await audio.addAsset({ id, buffer: pcm(1), url: a, metadata: { addToInstruments: false } });
  await open(project(null, { type: 'recording' }));
  expect(value()).toBe(42);
});

it('discards an old decode completing after the next project opened', async () => {
  let finish;
  decode.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = open(project(a)).catch(error => error.name);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  await open(project(b));
  finish(pcm(1));
  await first;
  expect(value()).toBe(2);
});

it('resolves storage changes even when the serialized blob URL is dead', async () => {
  for (const file of ['one', 'two']) {
    await open(project('blob:expired', { storageKey: 'uploads/' + file + '.wav' }));
    await vi.waitFor(() => expect(audio.getAsset(id)?.url).toContain('/uploads/' + file + '.wav'));
  }
  expect(fetchSound).toHaveBeenCalledTimes(2);
});

it('does not confuse files whose names used to collapse to the same ID', async () => {
  const first = '/kit/a.wav';
  const other = '/kit-a.wav';
  const legacy = 'asset--kit-a-wav';
  await audio.addAsset({ id: legacy, url: first, buffer: pcm(9), metadata: { addToInstruments: false } });
  expect(audio.generateAssetId(first)).toBe(legacy);
  expect(audio.getAssetByUrl(other)).toBeUndefined();
  expect((await audio.loadAsset(other)).value).toBe(2);
  expect(audio.getAssetByUrl(first).buffer.value).toBe(9);
  expect(audio.getAssetByUrl(other).buffer.value).toBe(2);
});

it('does not reuse an in-flight file drop from a closed workspace', async () => {
  let finish;
  fetchSound.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = audio.loadAsset('/a.wav').catch(e => e.name);
  replaceWorkspace();
  expect((await audio.loadAsset('/a.wav')).value).toBe(1);
  finish(response(9));
  expect(await pending).toBe('AbortError');
  expect(audio.getAssetByUrl('/a.wav').buffer.value).toBe(1);
});

it('does not let a late frozen render replace an incoming clip or its disk entry', async () => {
  const { consolidationService } = await import('@/lib/audio/ConsolidationService.js');
  const { getRenderEngine } = await import('@/lib/audio/RenderEngine.js');
  let finish;
  vi.spyOn(getRenderEngine(), 'renderClipsToAudio').mockImplementationOnce(() =>
    new Promise(resolve => { finish = resolve; }));
  const frozen = { ...clip, isFrozen: true, frozenSource: { originalClips: [{ type: 'pattern', patternId: 'old' }] } };
  const pending = consolidationService.rehydrateFrozenClip(frozen);
  expect(finish).toBeTypeOf('function');
  await open(project(a));
  finish({ audioBuffer: pcm(42) });
  expect(await pending).toBeNull();
  expect(value()).toBe(1);
  expect(disk.saveAudioAsset).not.toHaveBeenCalled();
});
