import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { apiClient, setToastHandler } from '@/services/api.js';
import * as uploads from '@/lib/services/uploadService.js';
import * as soundFile from '@/lib/audio/soundFile.js';
import { fromFolder } from '@/lib/audio/soundSources.js';
import { uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSampleDrop } from '@/features/channel_rack/hooks/useSampleDrop';

const FOLDER = '11111111-1111-4111-8111-111111111111';
const store = () => useFileBrowserStore.getState();
const file = (name, size = 1) => new File(['x'.repeat(size)], name, { type: 'audio/wav' });
/** What the folder button of a browser hands over */
const packed = (path, size) => Object.defineProperty(file(path.split('/').at(-1), size), 'webkitRelativePath', { value: path });
const failure = (status, code, message = 'In English') => Object.assign(new Error(message), { status, code });
const toasts = [];
const room = (used, quota = 1000) => apiClient.getStorageQuota.mockResolvedValue({ used_bytes: used, quota_bytes: quota });
let assets;
/** Until the upload waits for somebody */
const until = (stage) => vi.waitFor(() => { const u = store().uploads.find((x) => x.stage === stage); expect(u).toBeTruthy(); return u; });

beforeEach(() => {
  assets = [];
  toasts.length = 0;
  setToastHandler((message, type) => toasts.push([type, message]));
  useLocaleStore.setState({ locale: 'en' });
  useAuthStore.setState({ isAuthenticated: true, isGuest: false, accessToken: 't' });
  useFileBrowserStore.setState({ uploads: [], userAssets: [], userAssetsLoaded: true, userAssetsError: null, selectedNode: null, picked: new Set(), closed: new Set(), quota: null, isBrowserVisible: true });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ directories: [{ path: 'drums', name: 'drums', files: [] }] }) })));
  vi.spyOn(apiClient, 'listAssets').mockImplementation(async () => ({ assets: [...assets] }));
  vi.spyOn(apiClient, 'getStorageQuota').mockResolvedValue({ used_bytes: 1, quota_bytes: 1000 });
  vi.spyOn(apiClient, 'ensureFolders').mockImplementation(async (paths, parent) => ({ ids: paths.map((path) => [parent ?? 'root', ...path].join('/')) }));
  vi.spyOn(soundFile, 'fingerprint').mockImplementation(async (f) => `hash of ${f.name}`);
  vi.spyOn(soundFile, 'refusal').mockImplementation(async (f) => (f.name.startsWith('bad') ? 'broken' : null));
  vi.spyOn(uploads, 'uploadFile').mockImplementation(async (f, { parentFolderId, sha256 }) => {
    const asset = { id: `id-${f.name}`, filename: f.name, file_size: f.size, mime_type: 'audio/wav', parent_folder_id: parentFolderId, metadata: { sha256 } };
    assets.push(asset);
    return asset;
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setToastHandler(null); });

describe('uploading sounds', () => {
  it('sends every file to the server and shows the last one in the library', async () => {
    assets = [{ id: FOLDER, filename: 'Vocals', mime_type: 'folder' }];
    useFileBrowserStore.setState({ userAssets: [...assets] });
    const added = await store().uploadFiles([file('a.wav'), file('b.wav')], FOLDER);
    expect(uploads.uploadFile.mock.calls.map(([f, o]) => [f.name, o.parentFolderId])).toEqual([['a.wav', FOLDER], ['b.wav', FOLDER]]);
    expect(added.map((n) => n.name)).toEqual(['a.wav', 'b.wav']);
    expect(added[0].url).toMatch(/\/assets\/id-a\.wav\/file$/);
    expect(store().selectedNode.id).toBe('id-b.wav');
    expect(apiClient.listAssets).toHaveBeenCalledTimes(1); // once, however many files
    expect(toasts).toEqual([['success', '2 sounds uploaded']]);
  });

  it('goes on without a file that cannot be used, and says at the end which one and why', async () => {
    const added = await store().uploadFiles([file('bad.wav'), file('good.wav'), file('notes.txt')]);
    expect(added.map((n) => n.name)).toEqual(['good.wav']);
    expect(uploads.uploadFile).toHaveBeenCalledTimes(1);
    expect(store().uploads).toEqual([expect.objectContaining({ stage: 'failed', uploaded: 1, canRetry: false })]);
    expect(store().uploads[0].failed.map((f) => `${f.name}: ${f.why}`)).toEqual([
      expect.stringMatching(/^notes\.txt: .*not supported/), expect.stringMatching(/^bad\.wav: .*cannot be played/)]);
    expect(toasts).toEqual([]); // the library is open and says it itself
    store().stopUpload(store().uploads[0].id);
    expect(store().uploads).toEqual([]);
  });

  it('one message for a pack full of failures, also when the library is closed', async () => {
    useFileBrowserStore.setState({ isBrowserVisible: false });
    uploads.uploadFile.mockRejectedValue(failure(500));
    await store().uploadFiles(Array.from({ length: 40 }, (_, i) => file(`${i}.wav`)));
    expect(toasts).toEqual([['warning', 'Not uploaded: 40']]);
    expect(uploads.uploadFile.mock.calls.length).toBeLessThan(15); // the server is down: the others are not tried one by one
    expect(new Set(store().uploads[0].failed.map((f) => f.why)).size).toBe(1);
  });

  it('sends a few at once, never more, and keeps the order they came in', async () => {
    let now = 0, most = 0;
    const real = uploads.uploadFile.getMockImplementation();
    uploads.uploadFile.mockImplementation(async (f, o) => {
      most = Math.max(most, ++now);
      await new Promise((go) => setTimeout(go, 15 - f.name.length)); // later ones overtake
      now--;
      return real(f, o);
    });
    const names = Array.from({ length: 12 }, (_, i) => `${'x'.repeat(i)}.wav`);
    expect((await store().uploadFiles(names.map((n) => file(n)))).map((n) => n.name)).toEqual(names);
    expect(most).toBe(4);
  });

  describe('that do not all fit', () => {
    it('says so before anything is sent, and then sends those that do', async () => {
      room(900);
      const done = store().uploadFiles([file('big.wav', 90), file('a.wav', 30), file('b.wav', 40)]);
      const asked = await until('room');
      expect(asked).toMatchObject({ needed: 160, free: 100, fitting: 2 });
      expect(uploads.uploadFile).not.toHaveBeenCalled();
      store().uploadFitting(asked.id);
      expect((await done).map((n) => n.name)).toEqual(['a.wav', 'b.wav']);
      expect(store().uploads[0].failed).toEqual([{ name: 'big.wav', why: 'your storage is full' }]);
      expect(store().uploads[0].canRetry).toBe(true); // once there is room
    });

    it('sends nothing when the answer is no', async () => {
      room(1000);
      const done = store().uploadFiles([file('a.wav')]);
      const asked = await until('room');
      expect(asked.fitting).toBe(0);
      store().stopUpload(asked.id);
      expect(await done).toEqual([]);
      expect([uploads.uploadFile.mock.calls, store().uploads, toasts]).toEqual([[], [], []]);
    });

    it('believes the server when it is full after all, and does not ask again for larger ones', async () => {
      uploads.uploadFile.mockImplementation(async (f) => { throw failure(400, 'STORAGE_FULL', f.name); });
      await store().uploadFiles([1, 2, 3, 4, 5, 6, 7, 8].map((n) => file(`${n}.wav`, n)));
      expect(uploads.uploadFile.mock.calls.length).toBe(4); // those under way at the time
      expect(store().uploads[0].failed.map((f) => f.why)).toEqual(Array(8).fill('your storage is full'));
    });
  });

  it('tells a file above the limit apart before it is read', async () => {
    const huge = Object.defineProperty(file('huge.wav'), 'size', { value: soundFile.MAX_SOUND_SIZE + 1 });
    await store().uploadFiles([huge]);
    expect(soundFile.refusal).not.toHaveBeenCalled();
    expect(store().uploads[0].failed[0].why).toMatch(/200 MB/);
  });

  it('only what failed is sent again', async () => {
    const real = uploads.uploadFile.getMockImplementation();
    uploads.uploadFile.mockImplementation(async (f, o) => { if (f.name === 'b.wav') throw failure(undefined); return real(f, o); });
    await store().uploadFiles([file('a.wav'), file('b.wav')]);
    uploads.uploadFile.mockImplementation(real);
    uploads.uploadFile.mockClear();
    expect((await store().retryUpload(store().uploads[0].id)).map((n) => n.name)).toEqual(['b.wav']);
    expect(uploads.uploadFile).toHaveBeenCalledTimes(1);
    expect(store().uploads).toEqual([]);
  });

  it('stops when told to: what is on its way is taken back, what arrived stays', async () => {
    const real = uploads.uploadFile.getMockImplementation();
    uploads.uploadFile.mockImplementation((f, o) => (f.name === '0.wav' ? real(f, o)
      : new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(o.signal.reason)))));
    const done = store().uploadFiles(Array.from({ length: 9 }, (_, i) => file(`${i}.wav`)));
    await vi.waitFor(() => expect(uploads.uploadFile).toHaveBeenCalledTimes(5));
    store().stopUpload(store().uploads[0].id);
    expect(await done).toEqual([]); // nothing is put on the rack any more
    expect(uploads.uploadFile).toHaveBeenCalledTimes(5);
    expect(store().uploads).toEqual([]);
    expect(store().userAssets.map((a) => a.filename)).toEqual(['0.wav']);
    expect(toasts).toEqual([['info', expect.stringContaining('1')]]);
  });

  it('warns before the page is closed while sounds are on their way, and not after', async () => {
    const leaving = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    const done = store().uploadFiles([file('a.wav')]);
    expect(leaving()).toBe(true);
    await done;
    expect(leaving()).toBe(false);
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

describe('a pack', () => {
  const pack = () => ['Trap/Kicks/1.wav', 'Trap/Kicks/2.wav', 'Trap/Loops/l.wav', 'Trap/readme.txt', 'Trap/.DS_Store', 'Trap/Kicks/._1.wav'].map((p) => packed(p));
  const send = (files, parent) => store().uploadSounds(() => fromFolder(files), parent);

  it('keeps its folders, which are asked for once and not for every file', async () => {
    await send(pack(), FOLDER);
    expect(apiClient.ensureFolders.mock.calls).toEqual([[[['Trap', 'Kicks'], ['Trap', 'Loops']], FOLDER]]);
    expect(uploads.uploadFile.mock.calls.map(([f, o]) => [f.name, o.parentFolderId]).sort()).toEqual([
      ['1.wav', `${FOLDER}/Trap/Kicks`], ['2.wav', `${FOLDER}/Trap/Kicks`], ['l.wav', `${FOLDER}/Trap/Loops`]]);
    expect(toasts).toEqual([['success', '3 sounds uploaded. Skipped files: 1 .txt']]); // what the system left behind is not worth a word
  });

  it('that broke off is completed when it is dropped again, but a new take of the same length is a new sound', async () => {
    const folders = [{ id: 't', filename: 'Trap' }, { id: 'k', filename: 'kicks', parent_folder_id: 't' }].map((f) => ({ ...f, mime_type: 'folder' }));
    const sent = (name, sha256) => ({ id: `old-${name}`, filename: name, file_size: 1, mime_type: 'audio/wav', parent_folder_id: 'k', metadata: { sha256 } });
    assets = [...folders, sent('1.wav', 'hash of 1.wav'), sent('2.wav', 'hash of an older take')];
    useFileBrowserStore.setState({ userAssets: [...assets] });
    const nodes = await send(pack());
    expect(uploads.uploadFile.mock.calls.map(([f]) => f.name).sort()).toEqual(['2.wav', 'l.wav']);
    expect(nodes.map((n) => n.id)).toEqual(['old-1.wav', 'id-2.wav', 'id-l.wav']);
    expect(toasts[0][1]).toContain('1 were there already');
  });

  it('without a sound in it says so', async () => {
    expect(await send([packed('Docs/a.txt'), packed('Docs/b.aif')])).toEqual([]);
    expect(toasts).toEqual([['info', expect.stringMatching(/no sounds.*1 \.txt, 1 \.aif/)]]);
    expect(apiClient.ensureFolders).not.toHaveBeenCalled();
  });

  it('whose folders cannot be made is not sent', async () => {
    apiClient.ensureFolders.mockRejectedValue(failure(404, 'FOLDER_GONE'));
    await send(pack(), FOLDER);
    expect(uploads.uploadFile).not.toHaveBeenCalled();
    expect(store().uploads[0].failed.map((f) => f.why)).toEqual(Array(3).fill('the folder is not there any more'));
  });
});

describe('the library', () => {
  it('puts the member\'s sounds above the factory library', async () => {
    assets = [{ id: 'x', filename: 'mine.wav', mime_type: 'audio/wav' }, { id: FOLDER, filename: 'Vocals', mime_type: 'folder' }];
    await store().loadUserAssets();
    expect(store().fileTree.children.map((n) => n.id)).toEqual([FOLDER, 'folder-user-samples', 'folder-dawg-library']);
  });

  it('shows all sounds, however many pages that takes', async () => {
    const all = Array.from({ length: 2300 }, (_, i) => ({ id: `s${i}`, filename: `${i}.wav`, mime_type: 'audio/wav' }));
    apiClient.listAssets.mockImplementation(async ({ limit, offset }) => ({ assets: all.slice(offset, offset + limit), total: all.length }));
    await store().loadUserAssets();
    expect(store().userAssets).toHaveLength(2300);
    expect(store().fileTree.children[0].children.slice(0, 3).map((n) => n.name)).toEqual(['0.wav', '1.wav', '2.wav']); // in order
    expect(apiClient.listAssets).toHaveBeenCalledTimes(3);
  });

  it('keeps what it has when it cannot be loaded, and says why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    assets = [{ id: 'x', filename: 'mine.wav', mime_type: 'audio/wav' }];
    await store().loadUserAssets();
    apiClient.listAssets.mockRejectedValueOnce(failure(500));
    await store().loadUserAssets();
    expect(store().userAssets).toHaveLength(1);
    expect(store().fileTree.children[0].children[0].name).toBe('mine.wav');
    expect(store().userAssetsError).toMatch(/server had a problem/);
    await store().loadUserAssets();
    expect(store().userAssetsError).toBe(null);
  });

  it('an old answer does not replace a newer one', async () => {
    let answerOld;
    apiClient.listAssets.mockImplementationOnce(() => new Promise((go) => { answerOld = go; }));
    const old = store().loadUserAssets();
    await vi.waitFor(() => expect(answerOld).toBeTruthy());
    assets = [{ id: 'new', filename: 'new.wav', mime_type: 'audio/wav' }];
    await store().loadUserAssets();
    answerOld({ assets: [], total: 0 });
    expect((await old).map((a) => a.id)).toEqual(['new']);
    expect(store().userAssets).toHaveLength(1);
  });

  it('nothing of a member is left for the next one', async () => {
    assets = [{ id: 'x', filename: 'mine.wav', mime_type: 'audio/wav' }];
    await store().loadUserAssets();
    store().setSelectedNode(store().fileTree.children[0].children[0]);
    store().changeMember(null);
    expect(JSON.stringify(store().fileTree)).not.toContain('mine.wav');
    expect([store().selectedNode, store().picked.size, store().quota]).toEqual([null, 0, null]);
  });

  it('saves a new name on the server', async () => {
    assets = [{ id: 'x', filename: 'old.wav', mime_type: 'audio/wav' }];
    await store().loadUserAssets();
    vi.spyOn(apiClient, 'renameAsset').mockImplementation(async (id, name) => { assets[0].filename = name; });
    await store().renameNode('x', ' new.wav ');
    expect(apiClient.renameAsset).toHaveBeenCalledWith('x', 'new.wav');
    expect(store().fileTree.children[0].children[0].name).toBe('new.wav');
  });

  describe('with folders', () => {
    const OTHER = '22222222-2222-4222-8222-222222222222';
    beforeEach(async () => {
      assets = [
        { id: FOLDER, filename: 'Drums', mime_type: 'folder' }, { id: OTHER, filename: 'Loops', mime_type: 'folder' },
        { id: 'a', filename: 'a.wav', mime_type: 'audio/wav' }, { id: 'b', filename: 'b.wav', mime_type: 'audio/wav', parent_folder_id: FOLDER },
      ];
      await store().loadUserAssets();
    });

    it('moves many in one request, and not those that are there already', async () => {
      const move = vi.spyOn(apiClient, 'moveAssets').mockImplementation(async (ids) => ({ done: ids, failed: [] }));
      await store().moveNodes(['a', 'b', OTHER, FOLDER, 'folder-dawg-library'], FOLDER);
      expect(move.mock.calls).toEqual([[['a', OTHER], FOLDER]]);
      expect([toasts, store().busy.size]).toEqual([[], 0]);
    });

    it('says in the language of the user what could not be moved', async () => {
      vi.spyOn(apiClient, 'moveAssets').mockResolvedValue({ done: ['a'], failed: [{ id: OTHER, code: 'NAME_TAKEN' }] });
      await store().moveNodes(['a', OTHER], FOLDER);
      apiClient.moveAssets.mockRejectedValue(failure(404, 'FOLDER_GONE'));
      await store().moveNodes(['a'], FOLDER);
      expect(toasts.map(([, text]) => text)).toEqual([
        '1 items were not moved: a folder with that name is already there', 'It was not moved: the folder is not there any more']);
    });

    it('a new folder gets a name that is free where it goes, and its id comes back', async () => {
      assets.push({ id: 'n', filename: 'new folder', mime_type: 'folder', parent_folder_id: FOLDER });
      await store().loadUserAssets();
      const create = vi.spyOn(apiClient, 'createFolder').mockImplementation(async (name, parent) => ({ id: `${parent}-${name}` }));
      expect(await store().createFolder(FOLDER)).toBe(`${FOLDER}-New Folder (2)`);
      expect(await store().createFolder()).toBe('null-New Folder');
      create.mockRejectedValue(failure(409, 'NAME_TAKEN'));
      expect(await store().createFolder()).toBe(null);
      expect(toasts).toEqual([['error', 'The folder was not created: a folder with that name is already there']]);
    });

    it('a large choice is deleted in portions, and the list is right even after a failure', async () => {
      const ids = Array.from({ length: 1500 }, (_, i) => `s${i}`);
      const remove = vi.spyOn(apiClient, 'deleteAssets')
        .mockResolvedValueOnce({ done: ids.slice(0, 1000), failed: [], quota: { used_bytes: 5, quota_bytes: 10 } })
        .mockImplementationOnce(async () => { assets = []; throw failure(undefined, 'TIMEOUT'); });
      await expect(store().deleteNodes(ids)).rejects.toMatchObject({ code: 'TIMEOUT' });
      expect(remove.mock.calls.map(([some]) => some.length)).toEqual([1000, 500]);
      expect(store().userAssets).toEqual([]);
    });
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
