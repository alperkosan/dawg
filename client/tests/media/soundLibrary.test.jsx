import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FileBrowserPanel from '@/features/file_browser/FileBrowserPanel';
import { apiClient, setToastHandler } from '@/services/api.js';
import * as uploads from '@/lib/services/uploadService.js';
import * as soundFile from '@/lib/audio/soundFile.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSoundPreviewStore } from '@/store/useSoundPreviewStore';

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [DRUMS, KICKS, LOOPS] = [id(1), id(2), id(3)];
const folder = (key, filename, parent = null) => ({ id: key, filename, mime_type: 'folder', parent_folder_id: parent });
const sound = (key, filename, parent = null) => ({ id: key, filename, mime_type: 'audio/wav', file_size: 1, parent_folder_id: parent });
const store = () => useFileBrowserStore.getState();
const toasts = [];
let assets;

const row = (name) => screen.getByText(name, { selector: '.file-node__name' }).closest('.file-node');
const names = () => [...document.querySelectorAll('.file-node__name')].map((n) => n.textContent);
const lit = () => [...document.querySelectorAll('.file-node--selected .file-node__name')].map((n) => n.textContent);
const press = (name, keys = {}) => { fireEvent.mouseDown(row(name), keys); fireEvent.click(row(name), keys); };
const openMenu = (name) => { fireEvent.contextMenu(row(name)); return screen.getAllByRole('listitem').map((li) => li.textContent); };
const button = (name) => screen.getByRole('button', { name });
const pending = () => { let settle; const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; }); return Object.assign(promise, settle); };
const flush = () => act(async () => { await new Promise((go) => setTimeout(go, 20)); });
const show = async () => { render(<FileBrowserPanel />); await flush(); };

beforeEach(() => {
  assets = [
    folder(DRUMS, 'Drums'), folder(KICKS, 'Kicks', DRUMS), folder(LOOPS, 'Loops'),
    sound('k1', 'Kick 1.wav', KICKS), sound('k2', 'Kick 2.wav', KICKS), sound('k10', 'Kick 10.wav', KICKS), sound('v', 'Vocal.wav'),
  ];
  toasts.length = 0;
  setToastHandler((message, type) => toasts.push([type, message]));
  useLocaleStore.setState({ locale: 'en' });
  useAuthStore.setState({ isAuthenticated: true, isGuest: false, accessToken: 't', user: { id: 'me' } });
  useInstrumentsStore.setState({ instruments: [] });
  useSoundPreviewStore.setState({ play: vi.fn(), stop: vi.fn() });
  useFileBrowserStore.setState({ member: undefined, uploads: [], closed: new Set(), picked: new Set(), selectedNode: null, arrived: null, manifest: null, isBrowserVisible: true });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ directories: [{ path: 'house', name: 'house', files: [{ name: 'Shaker.wav', url: '/shaker.wav' }] }] }), arrayBuffer: async () => new ArrayBuffer(0) })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(apiClient, 'listAssets').mockImplementation(async () => ({ assets: [...assets], total: assets.length }));
  vi.spyOn(apiClient, 'getStorageQuota').mockResolvedValue({ used_bytes: 900, quota_bytes: 1000 });
  vi.spyOn(apiClient, 'listSystemAssets').mockResolvedValue({ assets: [] });
  vi.spyOn(apiClient, 'listSystemPacks').mockResolvedValue({ packs: [] });
  vi.spyOn(apiClient, 'getAssetsUsage').mockResolvedValue({ sounds: 3, bytes: 3 * 1024 * 1024, projects: [] });
  vi.spyOn(apiClient, 'ensureFolders').mockImplementation(async (paths) => ({ ids: paths.map(() => DRUMS) }));
  vi.spyOn(apiClient, 'deleteAssets').mockImplementation(async (ids) => {
    assets = assets.filter((a) => !ids.includes(a.id));
    return { done: ids, failed: [], quota: { used_bytes: 1, quota_bytes: 1000 } };
  });
  vi.spyOn(soundFile, 'refusal').mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setToastHandler(null); });

describe('loading', () => {
  it('says that the sounds are on their way, then shows them in order, with the room that is left', async () => {
    const answer = pending();
    apiClient.listAssets.mockReturnValueOnce(answer);
    await show();
    expect(screen.getByText('Getting your sounds…')).toBeInTheDocument();
    await act(async () => answer.resolve({ assets, total: assets.length }));
    await flush();
    expect(names().slice(0, 8)).toEqual(['Drums', 'Kicks', 'Kick 1', 'Kick 2', 'Kick 10', 'Loops', 'My Sounds', 'Vocal']);
    expect(screen.queryByText('Getting your sounds…')).toBeNull();
    expect(screen.getByRole('meter')).toHaveTextContent('900 B / 1,000 B');
  });

  it('a failure is not an empty library, and can be tried again', async () => {
    apiClient.listAssets.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500 }));
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent('They are not deleted. The server had a problem');
    fireEvent.click(button('Try again'));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(names()).toContain('Vocal');
  });

  it('the sounds of one member are gone when another one comes', async () => {
    await show();
    assets = [sound('o', 'Other.wav')];
    await act(async () => useAuthStore.setState({ user: { id: 'somebody else' } }));
    await flush();
    expect(names()).toEqual(['My Sounds', 'Other', 'DAWG Library', 'House', 'Shaker']);
  });
});

describe('choosing many', () => {
  it('with Ctrl one by one and with Shift up to there, silently', async () => {
    await show();
    press('Kick 1');
    useSoundPreviewStore.getState().play.mockClear();
    press('Kick 10', { shiftKey: true });
    expect(lit()).toEqual(['Kick 1', 'Kick 2', 'Kick 10']);
    press('Vocal', { ctrlKey: true });
    press('Kick 2', { ctrlKey: true });
    expect(lit()).toEqual(['Kick 1', 'Kick 10', 'Vocal']);
    expect(useSoundPreviewStore.getState().play).not.toHaveBeenCalled();
    press('Kick 2');
    expect(lit()).toEqual(['Kick 2']);
  });

  it('takes only the member\'s own; a sound of DAWG is played whole with Ctrl as before', async () => {
    await show();
    press('Vocal');
    press('Shaker', { ctrlKey: true });
    expect(lit()).toEqual(['Shaker']);
    expect(useSoundPreviewStore.getState().play).toHaveBeenLastCalledWith('/shaker.wav', { whole: true });
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('what a search or a closed folder hides is not chosen any more', async () => {
    await show();
    press('Kick 1');
    press('Kick 10', { shiftKey: true });
    press('Vocal', { ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'kick 1' } });
    expect(lit()).toEqual(['Kick 1', 'Kick 10']);
    fireEvent.click(button('Clear search'));
    expect(lit()).toEqual(['Kick 1', 'Kick 10']); // and does not come back
    press('Kicks', { ctrlKey: true });
    act(() => store().toggleFolder(DRUMS));
    expect(lit()).toEqual([]);

    act(() => store().toggleFolder(DRUMS));
    press('Kick 1');
    press('Vocal', { ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'kick' } });
    openMenu('Kick 1');
    fireEvent.click(button('Delete'));
    await flush();
    await act(async () => fireEvent.click(within(screen.getByRole('alertdialog')).getByText('Delete')));
    expect(apiClient.deleteAssets.mock.calls).toEqual([[['k1']]]);
  });

  it('a search looks into closed folders and leaves them as they were', async () => {
    await show();
    act(() => store().toggleFolder(DRUMS));
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'kick 2' } });
    expect(names()).toEqual(['Drums', 'Kicks', 'Kick 2']);
    fireEvent.click(button('Clear search'));
    expect(names()).not.toContain('Kicks');
  });
});

describe('deleting', () => {
  const dialog = () => screen.getByRole('alertdialog');
  const inDialog = (name) => within(dialog()).getByRole('button', { name });

  it('a folder says what goes with it and where it is used, waits, and is gone', async () => {
    const usage = pending(), gone = pending();
    apiClient.getAssetsUsage.mockReturnValue(usage);
    apiClient.deleteAssets.mockImplementation(async () => { await gone; assets = [sound('v', 'Vocal.wav')]; return { done: [DRUMS], failed: [] }; });
    await show();
    openMenu('Drums');
    fireEvent.click(button('Delete'));
    expect(dialog()).toHaveTextContent('Looking for projects that use it');
    expect(inDialog('Delete')).toBeDisabled();
    expect(inDialog('Cancel')).toBeEnabled();
    const projects = Array.from({ length: 7 }, (_, i) => ({ id: `${i}`, title: `Song ${i}`, inTrash: i === 1 }));
    await act(async () => usage.resolve({ sounds: 412, bytes: 740 * 1024 * 1024, projects }));
    expect(apiClient.getAssetsUsage.mock.calls).toEqual([[[DRUMS]]]); // one question for all of it
    expect(dialog()).toHaveTextContent('412. Frees 740 MB');
    expect(dialog()).toHaveTextContent('Song 0, Song 1 (in Deleted), Song 2, Song 3, Song 4 and 2 more');

    fireEvent.click(inDialog('Delete'));
    expect(dialog()).toHaveTextContent('Deleting…');
    expect(inDialog('Cancel')).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => gone.resolve());
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(names()).not.toContain('Drums');
    expect(toasts).toEqual([['success', '“Drums” deleted']]);
  });

  it('a failure stays in the window and can be tried again', async () => {
    apiClient.deleteAssets.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'TIMEOUT' }));
    await show();
    openMenu('Vocal');
    fireEvent.click(button('Delete'));
    await flush();
    await act(async () => fireEvent.click(inDialog('Delete')));
    await flush();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Not deleted: The server did not answer in time');
    expect(toasts).toEqual([]);
    await act(async () => fireEvent.click(inDialog('Delete')));
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(names()).not.toContain('Vocal');
  });

  it('warns about the project that is open, also for a sound deep in a folder, and when nobody can tell', async () => {
    useInstrumentsStore.setState({ instruments: [{ id: 'i', multiSamples: [{ url: '/api/assets/k2/file' }] }] });
    await show();
    openMenu('Drums');
    fireEvent.click(button('Delete'));
    await flush();
    expect(dialog()).toHaveTextContent('will be silent there: the open project');
    fireEvent.click(inDialog('Cancel'));
    apiClient.getAssetsUsage.mockRejectedValue(new TypeError('x'));
    openMenu('Loops');
    fireEvent.click(button('Delete'));
    await flush();
    expect(dialog()).toHaveTextContent('Could not find out');
    expect(inDialog('Delete')).toBeEnabled();
  });

  it('the preview does not offer a sound that is gone', async () => {
    await show();
    press('Vocal');
    expect(document.querySelector('.sound-preview__name')).toHaveTextContent('Vocal');
    await act(async () => store().deleteNodes(['v']));
    expect(document.querySelector('.sound-preview__name')).toBeNull();
  });
});

describe('folders', () => {
  const move = (name) => { fireEvent.mouseEnter(screen.getByText(name).closest('li')); return [...screen.getByText(name).closest('li').querySelectorAll('ul li')].map((li) => li.textContent); };

  it('can be moved, but not into themselves or to where they are', async () => {
    vi.spyOn(apiClient, 'moveAssets').mockResolvedValue({ done: [KICKS], failed: [] });
    await show();
    expect(openMenu('Drums')).toEqual(['New Folder', 'Upload Files', 'Upload Folder', 'Move to Folder', 'Rename', 'Delete']);
    expect(move('Move to Folder')).toEqual(['Loops']);
    openMenu('Kicks');
    expect(move('Move to Folder')).toEqual(['No folder', 'Loops']);
    await act(async () => fireEvent.click(button('No folder')));
    expect(apiClient.moveAssets).toHaveBeenCalledWith([KICKS], null);
  });

  it('many are moved with one drag, and the row shows that it is under way', async () => {
    const answer = pending();
    vi.spyOn(apiClient, 'moveAssets').mockReturnValue(answer);
    await show();
    press('Kick 1');
    press('Vocal', { ctrlKey: true });
    const data = {};
    const dataTransfer = { setData: (type, value) => { data[type] = value; }, getData: (type) => data[type] ?? '', get types() { return Object.keys(data); }, files: [] };
    fireEvent.dragStart(row('Vocal'), { dataTransfer });
    fireEvent.dragOver(row('Loops'), { dataTransfer });
    fireEvent.drop(row('Loops'), { dataTransfer });
    expect(apiClient.moveAssets.mock.calls).toEqual([[['k1', 'v'], LOOPS]]);
    expect(row('Vocal')).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer.resolve({ done: [], failed: [] }));
    await flush();
    expect(row('Vocal')).not.toHaveAttribute('aria-busy');
  });

  it('a dragged folder is nothing the channel rack could take for a sound', async () => {
    await show();
    const types = [];
    fireEvent.dragStart(row('Kicks'), { dataTransfer: { setData: (type) => types.push(type) } });
    expect(types).toEqual(['application/x-dawg-folder']);
  });

  it('a new one goes into the chosen folder and asks for its name at once', async () => {
    vi.spyOn(apiClient, 'createFolder').mockImplementation(async (name, parent) => { assets.push(folder(id(9), name, parent)); return { id: id(9) }; });
    vi.spyOn(apiClient, 'renameAsset').mockImplementation(async (key, name) => { assets.find((a) => a.id === key).filename = name; });
    await show();
    press('Drums');
    act(() => store().toggleFolder(DRUMS, false));
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'dru' } });
    await act(async () => fireEvent.click(button('New Folder')));
    await flush();
    expect(apiClient.createFolder).toHaveBeenCalledWith('New Folder', DRUMS);
    const field = screen.getByRole('textbox', { name: 'New Folder' });
    fireEvent.change(field, { target: { value: 'Snares' } });
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }));
    await flush();
    expect(apiClient.renameAsset).toHaveBeenCalledWith(id(9), 'Snares');
    expect(lit()).toEqual(['Snares']);
  });
});

describe('bringing sounds in', () => {
  const entry = (name) => ({ name, isFile: true, isDirectory: false, file: (ok) => ok(new File(['x'], name)) });
  const directory = (name, children) => ({ name, isDirectory: true, isFile: false, createReader: () => { let left = [children, []]; return { readEntries: (ok) => ok(left.shift()) }; } });
  const held = (...entries) => ({ dataTransfer: { types: ['Files'], files: [], items: entries.map((e) => ({ kind: 'file', webkitGetAsEntry: () => e, getAsFile: () => null })) } });
  let arrive;
  beforeEach(() => {
    arrive = pending();
    vi.spyOn(uploads, 'uploadFile').mockImplementation(async (f) => { await arrive; assets.push(sound(`new-${f.name}`, f.name)); return { id: `new-${f.name}` }; });
  });

  it('a dropped pack keeps its folders, shows one progress, and ends with one message', async () => {
    await show();
    const pack = held(directory('Trap', [directory('Kicks', [entry('a.wav'), entry('b.wav')]), entry('._x.wav')]));
    fireEvent.dragEnter(row('Loops'), pack);
    expect(screen.getByText('Uploads into “My Sounds”')).toBeInTheDocument();
    fireEvent.dragOver(row('Loops'), pack);
    expect(screen.getByText('Uploads into “Loops”')).toBeInTheDocument();
    fireEvent.drop(row('Loops'), pack);
    await flush();
    expect(screen.queryByText(/Uploads into/)).toBeNull();
    expect(apiClient.ensureFolders).toHaveBeenCalledWith([['Trap', 'Kicks']], LOOPS);
    expect(screen.getByText('0 of 2 sounds uploaded')).toBeInTheDocument();
    await act(async () => arrive.resolve());
    await flush();
    expect(toasts).toEqual([['success', '2 sounds uploaded']]);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('can be stopped', async () => {
    await show();
    fireEvent.drop(row('Loops'), held(entry('a.wav'), directory('P', [entry('b.wav')])));
    await flush();
    fireEvent.click(button('Stop uploading'));
    await act(async () => arrive.resolve());
    await flush();
    expect(document.querySelector('.upload-card')).toBeNull();
  });

  it('says what does not fit, and names what failed under one reason each', async () => {
    apiClient.getStorageQuota.mockResolvedValue({ used_bytes: 999, quota_bytes: 1000 });
    await show();
    fireEvent.drop(row('Loops'), held(directory('P', [entry('a.wav'), entry('b.wav'), entry('c.wav')])));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('you chose 3 B and have 1 B left');
    await act(async () => { fireEvent.click(button('Upload the 1 that fit')); arrive.resolve(); });
    await flush();
    const card = screen.getByRole('alert');
    expect(card).toHaveTextContent('Not uploaded: 2');
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['2: your storage is fullb.wavc.wav']);
    expect(toasts).toEqual([]);
    fireEvent.click(button('Close'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a second pack does not end up in the first one', async () => {
    arrive.resolve();
    await show();
    const pick = async (path) => {
      const file = Object.defineProperty(new File(['x'], path.split('/').at(-1)), 'webkitRelativePath', { value: path });
      fireEvent.change(document.querySelector('[data-pick=folder]'), { target: { files: [file] } });
      await flush();
    };
    uploads.uploadFile.mockImplementation(async (f) => { assets.push(sound(`n-${f.name}`, f.name, DRUMS)); return { id: `n-${f.name}` }; });
    await pick('Drums/a.wav');
    expect(lit()).toEqual(['Drums']);
    await pick('Second/b.wav');
    press('Drums');
    await pick('Third/c.wav');
    expect(apiClient.ensureFolders.mock.calls.map(([, parent]) => parent)).toEqual([null, null, DRUMS]);
  });
});
