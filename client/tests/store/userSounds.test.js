import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { apiClient, setToastHandler } from '@/services/api.js';
import * as uploads from '@/lib/services/uploadService.js';
import * as soundFile from '@/lib/audio/soundFile.js';
import { uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSampleDrop } from '@/features/channel_rack/hooks/useSampleDrop';

const FOLDER = '11111111-1111-4111-8111-111111111111';
const store = () => useFileBrowserStore.getState();
const file = (name, type = 'audio/wav') => new File(['x'], name, { type });
const toasts = [];
let assets;

beforeEach(() => {
  assets = [];
  toasts.length = 0;
  setToastHandler((message, type) => toasts.push([type, message]));
  useLocaleStore.setState({ locale: 'en' });
  useAuthStore.setState({ isAuthenticated: true, isGuest: false, accessToken: 't' });
  useFileBrowserStore.setState({ uploads: [], userAssets: [], selectedNode: null, quota: { used_bytes: 0, quota_bytes: 1000 } });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ directories: [{ path: 'drums', name: 'drums', files: [] }] }) })));
  vi.spyOn(apiClient, 'listAssets').mockImplementation(async () => ({ assets: [...assets] }));
  vi.spyOn(apiClient, 'getStorageQuota').mockResolvedValue({ used_bytes: 1, quota_bytes: 1000 });
  vi.spyOn(soundFile, 'refusal').mockImplementation(async (f) => (f.name.startsWith('bad') ? 'broken' : null));
  vi.spyOn(uploads, 'uploadFile').mockImplementation(async (f, { parentFolderId }) => {
    const asset = { id: `id-${f.name}`, filename: f.name, mime_type: 'audio/wav', parent_folder_id: parentFolderId };
    assets.push(asset);
    return asset;
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setToastHandler(null); });

describe('uploading sounds', () => {
  it('sends every file to the server and shows the last one in the library', async () => {
    assets = [{ id: FOLDER, filename: 'Vocals', mime_type: 'folder' }];
    const added = await store().uploadFiles([file('a.wav'), file('b.wav')], FOLDER);
    expect(uploads.uploadFile.mock.calls.map(([f, o]) => [f.name, o.parentFolderId])).toEqual([['a.wav', FOLDER], ['b.wav', FOLDER]]);
    expect(added.map((n) => n.name)).toEqual(['a.wav', 'b.wav']);
    expect(added[0].url).toMatch(/\/assets\/id-a\.wav\/file$/);
    expect(store().selectedNode.id).toBe('id-b.wav');
    expect(apiClient.listAssets).toHaveBeenCalledTimes(1); // once, however many files
    expect(toasts).toEqual([['success', '2 sounds uploaded']]);
  });

  it('says which file was refused and why, and goes on with the others', async () => {
    const added = await store().uploadFiles([file('bad.wav'), file('good.wav')]);
    expect(added.map((n) => n.name)).toEqual(['good.wav']);
    expect(uploads.uploadFile).toHaveBeenCalledTimes(1);
    expect(toasts.filter(([type]) => type === 'error')).toEqual([['error', expect.stringMatching(/bad\.wav.*cannot be played/)]]);
    expect(store().uploads.find((u) => u.name === 'bad.wav').status).toBe('error');
  });

  it('does not start what no longer fits', async () => {
    useFileBrowserStore.setState({ quota: { used_bytes: 1000, quota_bytes: 1000 } });
    expect(await store().uploadFiles([file('a.wav')])).toEqual([]);
    expect(uploads.uploadFile).not.toHaveBeenCalled();
    expect(toasts[0][1]).toMatch(/storage/i);
  });

  it('asks a guest to sign in instead of keeping the file only in the page', async () => {
    useAuthStore.setState({ isAuthenticated: false, isGuest: true });
    expect(await store().uploadFiles([file('a.wav')])).toEqual([]);
    expect(uploads.uploadFile).not.toHaveBeenCalled();
    expect(toasts).toEqual([['info', expect.stringMatching(/sign in/i)]]);
  });

  it('goes into the chosen folder only when it is the member\'s own', () => {
    expect(uploadTarget({ type: 'folder', id: FOLDER })).toBe(FOLDER);
    for (const node of [null, { type: 'folder', id: 'folder-dawg-library' }, { type: 'folder', id: FOLDER, readOnly: true }, { type: 'file', id: FOLDER }]) {
      expect(uploadTarget(node)).toBe(null);
    }
  });
});

describe('the library', () => {
  it('puts the member\'s sounds above the factory library', async () => {
    assets = [{ id: 'x', filename: 'mine.wav', mime_type: 'audio/wav' }, { id: FOLDER, filename: 'Vocals', mime_type: 'folder' }];
    await store().loadUserAssets();
    expect(store().fileTree.children.map((n) => n.id)).toEqual([FOLDER, 'folder-user-samples', 'folder-dawg-library']);
  });

  it('saves a new name on the server', async () => {
    assets = [{ id: 'x', filename: 'old.wav', mime_type: 'audio/wav' }];
    await store().loadUserAssets();
    vi.spyOn(apiClient, 'renameAsset').mockImplementation(async (id, name) => { assets[0].filename = name; });
    await store().renameNode('x', ' new.wav ');
    expect(apiClient.renameAsset).toHaveBeenCalledWith('x', 'new.wav');
    expect(store().fileTree.children[0].children[0].name).toBe('new.wav');
  });
});

describe('dropping a file from the computer on the channel rack', () => {
  const drop = (files, text = '') => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, getData: () => text } });

  it('uploads it and makes a channel that plays the uploaded sound', async () => {
    const add = vi.fn();
    useInstrumentsStore.setState({ handleAddNewInstrument: add });
    const { result } = renderHook(() => useSampleDrop());
    await act(() => result.current.handleNativeDrop(drop([file('kick.wav'), file('bad.wav')])));
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ name: 'kick.wav', url: expect.stringContaining('/assets/id-kick.wav/file') }));
  });

  it('on a channel the first one takes the place of its sound, the others get a channel each', async () => {
    const add = vi.fn(), replace = vi.fn();
    useInstrumentsStore.setState({ handleAddNewInstrument: add });
    const { result } = renderHook(() => useSampleDrop(replace));
    const row = document.createElement('div'), name = row.appendChild(document.createElement('span'));
    row.dataset.instrumentId = 'kick';
    act(() => result.current.handleNativeDragOver({ ...drop([]), target: name }));
    expect(result.current.overChannel).toBe('kick');
    await act(() => result.current.handleNativeDrop({ ...drop([file('kick.wav'), file('snare.wav')]), target: name }));
    expect(result.current.overChannel).toBe(null);
    expect(replace).toHaveBeenCalledWith('kick', expect.objectContaining({ name: 'kick.wav', type: 'sample' }));
    expect(add.mock.calls.map(([{ name: n }]) => n)).toEqual(['snare.wav']);
  });
});
