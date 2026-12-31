import React from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api.js';
import { projectService } from '@/services/projectService';
import { authService } from '@/services/authService';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useProjectManager } from '@/hooks/useProjectManager';
import { useAuthStore } from '@/store/useAuthStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { localAudioCache } from '@/lib/audio/LocalAudioCache';
import { uploadFile } from '@/lib/services/uploadService.js';

vi.mock('@/providers/ToastProvider', () => ({ useToast: () => ({ showToast: () => {} }) }));
vi.mock('@/lib/services/uploadService.js', () => ({ uploadFile: vi.fn() }));

afterAll(() => uiUpdateManager.stop());

const HALF_MINUTE = 30_000;
let own; // what the server has
let sent; // every save that reached it
let answer; // lets a test hold the server's answer back

const notes = (pitch) => ({ 'pattern-1': { id: 'pattern-1', name: 'P', data: { kick: [{ id: 'n', pitch }] }, settings: { length: 64 } } });
const write = (pitch) => useArrangementStore.setState({ patterns: notes(pitch) });
const pitchOf = (save) => save.projectData.patterns[0].data.kick[0].pitch;
const user = (type) => window.dispatchEvent(new Event(type));
/** The user clicks and the click changes a note, as in the piano roll. */
const edit = async (pitch) => act(async () => { user('pointerdown'); write(pitch); user('pointerup'); await vi.advanceTimersByTimeAsync(1500); });
const wait = async (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function openStudio() {
  const wrapper = ({ children }) => <MemoryRouter initialEntries={['/daw?project=p1']}>{children}</MemoryRouter>;
  const studio = renderHook(() => useProjectManager('ready', () => {}), { wrapper });
  await wait(50);
  expect(studio.result.current.currentProjectId).toBe('p1');
  return studio;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  own = { id: 'p1', title: 'Gece', userId: 'me', isPublic: false, canEdit: true, projectData: { x: 1 } };
  sent = [];
  answer = async () => {};
  useAuthStore.setState({ user: { id: 'me' }, isAuthenticated: true, isGuest: false });
  vi.spyOn(ProjectSerializer, 'clearAll').mockImplementation(async () => write('empty'));
  vi.spyOn(ProjectSerializer, 'deserialize').mockImplementation(async () => write('C4'));
  vi.spyOn(apiClient, 'getProject').mockImplementation(async (id) => ({ project: { ...own, id } }));
  vi.spyOn(apiClient, 'updateProject').mockImplementation(async (id, data) => {
    sent.push({ id, ...data });
    await answer();
    return { project: own };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useAuthStore.setState({ user: null, isAuthenticated: false });
});

describe('autosave', () => {
  it('saves a changed note within half a minute and says "not saved" until then', async () => {
    const { result } = await openStudio();
    await edit('D4');
    expect(result.current.saveStatus).toBe('unsaved');
    await wait(HALF_MINUTE);
    expect(sent.map(pitchOf)).toEqual(['D4']);
    expect(result.current.saveStatus).toBe('saved');
    await wait(3 * HALF_MINUTE);
    expect(sent).toHaveLength(1);
  });

  it('does not save a project that was only opened, played and looked at', async () => {
    const { result } = await openStudio();
    write('C4 written another way'); // the studio itself tidies up after loading
    await act(async () => { user('pointerdown'); user('pointerup'); });
    await wait(3 * HALF_MINUTE);
    expect(sent).toEqual([]);
    expect(result.current.saveStatus).toBe('saved');
  });

  it('keeps a change made while a save is on its way', async () => {
    const { result } = await openStudio();
    let release;
    answer = () => new Promise((resolve) => { release = resolve; });
    await edit('D4');
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
    await edit('E4');
    answer = async () => {};
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    expect(result.current.saveStatus).toBe('unsaved');
    await wait(HALF_MINUTE);
    expect(sent.map(pitchOf)).toEqual(['D4', 'E4']);
  });

  it('saves the project at once, and again when the sound of a clip has its file', async () => {
    await openStudio();
    let arrive;
    uploadFile.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    vi.spyOn(localAudioCache, 'loadAudioAsset').mockResolvedValue({ arrayBuffer: new ArrayBuffer(4), metadata: {}, updatedAt: 0 });
    vi.spyOn(localAudioCache, 'saveAudioAsset').mockResolvedValue(true);
    await act(async () => {
      user('pointerdown');
      useProjectAudioStore.getState().addSample({ id: 'loop', assetId: 'loop', name: 'Loop' });
      useArrangementStore.setState({ arrangementClips: [{ id: 'c', type: 'audio', assetId: 'loop' }] });
      user('pointerup');
      await vi.advanceTimersByTimeAsync(1500);
    });
    await wait(HALF_MINUTE);
    const urls = () => sent.map((save) => save.projectData.audio_assets[0].url);
    expect(urls()).toEqual([null]);
    await act(async () => { arrive({ id: 'f1' }); await vi.waitFor(() => expect(sent).toHaveLength(2)); });
    expect(urls()).toEqual([null, expect.stringMatching(/f1\/file$/)]);
    await wait(3 * HALF_MINUTE);
    expect(sent).toHaveLength(2);
    useProjectAudioStore.getState().clearAll();
    useArrangementStore.setState({ arrangementClips: [] });
  });

  it('tries again after a save that failed', async () => {
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = async () => { throw new Error('no connection'); };
    await edit('D4');
    await wait(HALF_MINUTE);
    expect(result.current.saveStatus).toBe('error');
    answer = async () => {};
    await wait(HALF_MINUTE);
    expect(sent.map(pitchOf)).toEqual(['D4', 'D4']);
    expect(result.current.saveStatus).toBe('saved');
  });

  it('never writes a half loaded project over the saved one', async () => {
    const { result } = await openStudio();
    await edit('D4');
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
    ProjectSerializer.deserialize.mockImplementation(() => new Promise(() => {}));
    await act(async () => { result.current.handleProjectSelect('p2'); await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { user('pointerdown'); user('pointerup'); result.current.handleSave(); });
    await wait(2 * HALF_MINUTE);
    expect(sent.map(pitchOf)).toEqual(['D4']);
  });

  it('never writes a project that vanished from memory over the saved one', async () => {
    const { result } = await openStudio();
    await edit('D4');
    const before = [useInstrumentsStore.getState().instruments, useMixerStore.getState().mixerTracks];
    useArrangementStore.setState({ patterns: {} });
    useInstrumentsStore.setState({ instruments: [] });
    useMixerStore.setState({ mixerTracks: [] });
    await wait(2 * HALF_MINUTE);
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
    expect(sent).toEqual([]);
    expect(result.current.saveStatus).toBe('error');
    // Nothing is left to protect, so another project may open
    await act(async () => { result.current.handleProjectSelect('p2'); await vi.advanceTimersByTimeAsync(50); });
    expect(result.current.currentProjectId).toBe('p2');
    useInstrumentsStore.setState({ instruments: before[0] });
    useMixerStore.setState({ mixerTracks: before[1] });
  });

  it('does not touch somebody else\'s project', async () => {
    own = { ...own, userId: 'other', canEdit: false };
    await openStudio();
    await edit('D4');
    await wait(2 * HALF_MINUTE);
    expect(sent).toEqual([]);
  });

  it('leaves the published audio alone: listeners get it with the user\'s own save', async () => {
    own = { ...own, isPublic: true };
    const listening = vi.spyOn(usePlaybackStore, 'getState');
    const { result } = await openStudio();
    await edit('D4');
    await wait(HALF_MINUTE);
    expect(sent).toHaveLength(1);
    const waitsForMusic = vi.spyOn(usePlaybackStore, 'subscribe');
    usePlaybackStore.setState({ isPlaying: true });
    expect(waitsForMusic).not.toHaveBeenCalled();
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
    expect(waitsForMusic).toHaveBeenCalledTimes(1);
    usePlaybackStore.setState({ isPlaying: false });
    listening.mockRestore();
  });
});

describe('leaving with unsaved work', () => {
  it('saves when another page of the site is opened, and the project opens again with it', async () => {
    const { unmount } = await openStudio();
    let release;
    answer = () => new Promise((resolve) => { release = resolve; });
    await edit('D4');
    unmount();
    await wait(10);
    expect(sent.map(pitchOf)).toEqual(['D4']);
    apiClient.getProject.mockClear();
    const opening = projectService.loadProject('p1');
    await wait(10);
    expect(apiClient.getProject).not.toHaveBeenCalled();
    release();
    await wait(10);
    await opening;
    expect(apiClient.getProject).toHaveBeenCalled();
  });

  it('saves before another project is opened', async () => {
    const { result } = await openStudio();
    await edit('D4');
    await act(async () => { await result.current.handleProjectSelect('p2'); });
    expect(sent.map((save) => [save.id, pitchOf(save)])).toEqual([['p1', 'D4']]);
    expect(result.current.currentProjectId).toBe('p2');
  });

  it('stays with the open project when that cannot be saved or the other one cannot be opened', async () => {
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = async () => { throw new Error('no connection'); };
    await edit('D4');
    let opening;
    await act(async () => { opening = result.current.handleProjectSelect('p2'); await vi.advanceTimersByTimeAsync(10); });
    expect(result.current.showLeavePrompt).toBe(true);
    expect(result.current.isLoadingProject).toBe(false); // the question is not behind the loading screen
    await act(async () => { result.current.answerLeave(false); await opening; });
    expect(result.current.showLeavePrompt).toBe(false);
    expect(result.current.currentProjectId).toBe('p1');
    answer = async () => {};
    apiClient.getProject.mockRejectedValueOnce(new Error('gone'));
    await act(async () => { await expect(result.current.handleProjectSelect('p2')).rejects.toThrow(); });
    expect(result.current.currentProjectId).toBe('p1');
    await edit('E4');
    await wait(HALF_MINUTE);
    expect(pitchOf(sent.at(-1))).toBe('E4');
    expect(sent.at(-1).id).toBe('p1');
  });

  it('goes to the other project without saving when the user says so', async () => {
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = async () => { throw new Error('too large'); };
    await edit('D4');
    let opening;
    await act(async () => { opening = result.current.handleProjectSelect('p2'); await vi.advanceTimersByTimeAsync(10); });
    const tries = sent.length;
    await act(async () => { result.current.answerLeave(true); await opening; });
    expect(result.current.currentProjectId).toBe('p2');
    expect(sent).toHaveLength(tries); // not tried once more on the way
    answer = async () => {};
    await edit('E4');
    await wait(HALF_MINUTE);
    expect([sent.at(-1).id, pitchOf(sent.at(-1))]).toEqual(['p2', 'E4']);
  });

  it('goes to the other project unsaved, but keeps saving the open one when that cannot be opened', async () => {
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = async () => { throw new Error('too large'); };
    await edit('D4');
    apiClient.getProject.mockRejectedValueOnce(new Error('gone'));
    let opening;
    await act(async () => { opening = result.current.handleProjectSelect('p2').catch(() => {}); await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { result.current.answerLeave(true); await opening; });
    expect(result.current.currentProjectId).toBe('p1');
    answer = async () => {};
    await wait(HALF_MINUTE);
    expect([sent.at(-1).id, pitchOf(sent.at(-1))]).toEqual(['p1', 'D4']);
  });

  it('asks once before a new project', async () => {
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(apiClient, 'createProject').mockResolvedValue({ project: { id: 'p3' } });
    answer = async () => { throw new Error('too large'); };
    await edit('D4');
    let making;
    await act(async () => { making = result.current.handleNewProject(); await vi.advanceTimersByTimeAsync(10); });
    expect(apiClient.createProject).not.toHaveBeenCalled();
    await act(async () => { result.current.answerLeave(true); await making; });
    expect(result.current.showLeavePrompt).toBe(false);
    expect(result.current.currentProjectId).toBe('p3');
  });

  it('saves before signing out, while the server still knows the user', async () => {
    await openStudio();
    await edit('D4');
    vi.spyOn(apiClient, 'logout').mockImplementation(async () => { expect(sent.map(pitchOf)).toEqual(['D4']); });
    await act(async () => { await authService.logout(); });
    expect(apiClient.logout).toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });

  it('warns when the window is closed, but not after a save', async () => {
    const { result } = await openStudio();
    const closing = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    expect(closing()).toBe(false);
    await act(async () => { user('pointerdown'); write('D4'); }); // closed at once, before any check ran
    expect(closing()).toBe(true);
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
    expect(closing()).toBe(false);
  });
});

it('a song opened from the media panel inside the studio replaces the open project, with its changes saved', async () => {
  const wrapper = ({ children }) => <MemoryRouter initialEntries={['/daw?project=p1']}>{children}</MemoryRouter>;
  const { result } = renderHook(() => ({ studio: useProjectManager('ready', () => {}), navigate: useNavigate() }), { wrapper });
  await wait(50);
  await edit('D4');
  await act(async () => { result.current.navigate('/daw?project=p2'); await vi.advanceTimersByTimeAsync(50); });
  expect(sent.map((save) => [save.id, pitchOf(save)])).toEqual([['p1', 'D4']]);
  expect(result.current.studio.currentProjectId).toBe('p2');
});

describe('music that is playing', () => {
  let stop;
  beforeEach(() => {
    stop = vi.fn(async () => usePlaybackStore.setState({ isPlaying: false }));
    usePlaybackStore.setState({ handleStop: stop });
  });
  const play = () => act(async () => usePlaybackStore.setState({ isPlaying: true }));

  it('stops when the studio is left, where nothing could stop it any more', async () => {
    const { unmount } = await openStudio();
    await play();
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

it('"new project" makes one instead of opening the last one', async () => {
  const create = vi.spyOn(apiClient, 'createProject').mockResolvedValue({ project: { ...own, id: 'n1' } });
  const wrapper = ({ children }) => <MemoryRouter initialEntries={['/daw?project=new']}>{children}</MemoryRouter>;
  const { result } = renderHook(() => useProjectManager('ready', () => {}), { wrapper });
  await wait(50);
  expect(create).toHaveBeenCalledTimes(1);
  expect(result.current.currentProjectId).toBe('n1');
});

it('a new title is the one that is saved', async () => {
  const { result } = await openStudio();
  await act(async () => { await result.current.handleTitleSave('Sabah'); await vi.advanceTimersByTimeAsync(10); });
  expect(sent.map((save) => save.title)).toEqual(['Sabah']);
});

it('pressing save twice on a project that is not stored yet makes one project', async () => {
  apiClient.getProject.mockRejectedValue(new Error('gone'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const create = vi.spyOn(apiClient, 'createProject').mockImplementation(async (p) => ({ project: { ...own, id: 'n1', title: p.title } }));
  const wrapper = ({ children }) => <MemoryRouter initialEntries={['/daw?project=p1']}>{children}</MemoryRouter>;
  const { result } = renderHook(() => useProjectManager('ready', () => {}), { wrapper });
  await wait(50);
  await act(async () => { result.current.handleSave(); result.current.handleSave(); await vi.advanceTimersByTimeAsync(10); });
  expect(create).toHaveBeenCalledTimes(1);
  expect(result.current.currentProjectId).toBe('n1');
});

describe('concurrent project saves', () => {
  it('uses the revision returned by the preceding save, including queued edits', async () => {
    own.version = 7;
    const { result } = await openStudio();
    await edit('D4');
    let release;
    answer = () => new Promise(resolve => { release = resolve; });
    await act(async () => { result.current.handleSave(); await vi.advanceTimersByTimeAsync(1); });
    await edit('E4');
    await act(async () => {
      const queued = result.current.handleSave();
      own.version = 8;
      answer = async () => {};
      release();
      await queued;
    });
    expect(sent.map(item => [pitchOf(item), item.expectedVersion])).toEqual([['D4', 7], ['E4', 8]]);
  });

  it('protects a newer remote edit, stops retries and resumes on a private copy', async () => {
    own.version = 3;
    const { result } = await openStudio();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.spyOn(apiClient, 'createProject').mockResolvedValue({ project: { id: 'copy', title: 'Copy', version: 1 } });
    answer = async () => { throw Object.assign(new Error('conflict'), { status: 409, code: 'PROJECT_VERSION_CONFLICT' }); };
    await edit('D4');
    await wait(HALF_MINUTE);
    expect(result.current.saveStatus).toBe('error');
    expect(result.current.showCopyPrompt).toBe(true);
    expect(result.current.saveConflict).toBe(true);
    act(() => result.current.setShowCopyPrompt(false));
    await edit('F4');
    await wait(2 * HALF_MINUTE);
    expect(sent).toHaveLength(1);
    expect(create).not.toHaveBeenCalled();
    await act(async () => { await result.current.handleSave(); });
    expect(result.current.showCopyPrompt).toBe(true);
    await act(async () => { await result.current.handleSaveCopy(); });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].isPublic).toBe(false);
    expect(pitchOf(create.mock.calls[0][0])).toBe('F4');
    expect(result.current.currentProjectId).toBe('copy');
    expect(result.current.saveConflict).toBe(false);
    answer = async () => {};
    await edit('G4');
    await wait(HALF_MINUTE);
    expect(sent.at(-1)).toMatchObject({ id: 'copy', expectedVersion: 1 });
  });
});

it.each(['success', 'failure'])('ignores a stale %s after a second project has opened', async outcome => {
  const { result } = await openStudio();
  let resolve, reject, first;
  apiClient.getProject.mockImplementationOnce(() => new Promise((ok, fail) => { resolve = ok; reject = fail; }));
  await act(async () => { first = result.current.handleProjectSelect('p2'); await vi.advanceTimersByTimeAsync(2); });
  await act(async () => { await result.current.handleProjectSelect('p3'); });
  expect(result.current.currentProjectId).toBe('p3');
  const opens = ProjectSerializer.clearAll.mock.calls.length;
  await act(async () => {
    if (outcome === 'success') resolve({ project: { ...own, id: 'p2' } });
    else reject(new Error('failed early request'));
    await first;
  });
  expect(ProjectSerializer.clearAll).toHaveBeenCalledTimes(opens);
  expect(result.current.currentProjectId).toBe('p3');
  expect(result.current.isLoadingProject).toBe(false);
  await edit('A4');
  await wait(HALF_MINUTE);
  expect(sent.at(-1).id).toBe('p3');
});
