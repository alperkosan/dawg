import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api';
import { projectService } from '@/services/projectService';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { activePanel, isPanelVisible } from '@/lib/utils/windowManager';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';

const playback = () => usePlaybackStore.getState();
const panels = () => usePanelsStore.getState();
const snapshot = [usePlaybackStore, useArrangementStore, usePanelsStore].map(store => [store, store.getState()]);
const pattern = { id: 'p', data: {}, length: 16 };
const clip = { id: 'c', trackId: 't', startTime: 0, duration: 32 };
const project = clips => ({
  patterns: [pattern], active_pattern_id: 'p', pattern_order: ['p'],
  arrangement: { tracks: [{ id: 't' }], clips },
});

const open = async data => {
  vi.mocked(apiClient.getProject).mockResolvedValueOnce({ project: { id: 'song', projectData: data } });
  await projectService.loadProject('song');
};

beforeEach(() => {
  vi.spyOn(apiClient, 'getProject');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  usePanelsStore.setState(s => ({
    panelStack: ['channel-rack'],
    panels: { ...s.panels, 'channel-rack': { ...s.panels['channel-rack'], isOpen: true, isMinimized: false } },
  }));
});
afterEach(() => {
  for (const [store, state] of snapshot) store.setState(state, true);
  vi.restoreAllMocks();
});
afterAll(() => uiUpdateManager.stop());

describe('playback when a studio project opens', () => {
  it.each([
    ['pattern', { type: 'pattern', patternId: 'p' }],
    ['legacy pattern', { patternId: 'p' }],
    ['audio', { type: 'audio' }],
  ])('opens the arrangement in Song mode for %s clips', async (_, content) => {
    await open({ ...project([{ ...clip, ...content }]), workspace: { viewMode: 'pattern' } });
    expect(playback().playbackMode).toBe('song');
    expect(playback().isPlaying).toBe(false);
    expect(activePanel(panels())).toBe('arrangement-v2');
    expect(panels().fullscreenPanel).toBe('arrangement-v2');
    expect(panels().panels['arrangement-v2'].fitOnOpen).toBe(true);
    panels().openPanel('channel-rack');
    await playback().matchModeToWindow();
    expect(playback().playbackMode).toBe('song');
    await playback().setPlaybackMode('pattern');
    await playback().matchModeToWindow();
    expect(playback().playbackMode).toBe('pattern');
  });

  it('hands an open arrangement the whole song at once', async () => {
    const seen = [];
    const stop = useArrangementStore.subscribe(({ arrangementClips }) => seen.push([arrangementClips, arrangementClips.length]));
    await open(project([clip, { ...clip, id: 'd', startTime: 32 }]));
    stop();
    expect(seen.at(-1)[1]).toBe(2);
    for (const [clips, length] of seen) expect(clips).toHaveLength(length); // no list grew after it was shown
  });

  it('keeps Song on the next project even when the previous mode followed the arrangement window', async () => {
    usePlaybackStore.setState({ playbackMode: 'song', _songByWindow: true });
    await open(project([{ ...clip, type: 'pattern', patternId: 'p' }]));
    await playback().matchModeToWindow();
    expect(playback().playbackMode).toBe('song');
  });

  it('does not change the transport when restoring a snapshot for export', async () => {
    await playback().setPlaybackMode('pattern');
    await ProjectSerializer.deserialize(project([{ ...clip, type: 'pattern', patternId: 'p' }]));
    expect(playback().playbackMode).toBe('pattern');
    expect(isPanelVisible(panels(), 'arrangement-v2')).toBe(false);
  });

  it('raises an open or minimized arrangement without toggling it closed', async () => {
    const song = project([{ ...clip, type: 'pattern', patternId: 'p' }]);
    panels().openPanel('arrangement-v2');
    panels().openPanel('mixer');
    await open(song);
    expect(activePanel(panels())).toBe('arrangement-v2');
    panels().updatePanelState('arrangement-v2', { fitOnOpen: false });
    await open(song);
    expect(activePanel(panels())).toBe('arrangement-v2');
    expect(panels().fullscreenPanel).toBe('arrangement-v2');
    expect(panels().panels['arrangement-v2'].fitOnOpen).toBe(true);
    expect(panels().fullscreenHistory).toHaveLength(0);
    panels().handleMinimize('arrangement-v2', 'Arrangement');
    await open(song);
    expect(activePanel(panels())).toBe('arrangement-v2');
    expect(panels().minimizedPanels).toHaveLength(0);
    panels().closePanel('arrangement-v2');
    await playback().matchModeToWindow();
    expect(isPanelVisible(panels(), 'arrangement-v2')).toBe(false);
  });

  it('restores the previous layout and does not maximize again on a manual reopen', async () => {
    panels().handleMaximize('channel-rack');
    const size = panels().panels['arrangement-v2'].size;
    await open(project([{ ...clip, type: 'audio' }]));
    expect(isPanelVisible(panels(), 'channel-rack')).toBe(false);
    panels().closePanel('arrangement-v2');
    expect(panels().fullscreenPanel).toBe('channel-rack');
    panels().openPanel('arrangement-v2');
    expect(panels().fullscreenPanel).toBe('channel-rack');
    expect(panels().panels['arrangement-v2'].size).toEqual(size);
  });

  it('brings the rack back when switching from an arrangement to a pattern-only project', async () => {
    await open(project([{ ...clip, type: 'pattern', patternId: 'p' }]));
    await open(project([]));
    expect(activePanel(panels())).toBe('channel-rack');
    expect(panels().fullscreenPanel).toBeNull();
    await playback().matchModeToWindow();
    expect(playback().playbackMode).toBe('pattern');
  });

  it('leaves other windows alone when there is no arrangement', async () => {
    panels().openPanel('mixer');
    await open(project([]));
    expect(activePanel(panels())).toBe('mixer');
  });

  it.each([
    ['only empty lanes', project([])],
    ['only automation', project([{ ...clip, type: 'automation', target: { kind: 'channel', channelId: 'master', key: 'volume' } }])],
    ['no arrangement', { patterns: [pattern] }],
  ])('returns to Pattern for a project with %s', async (_, data) => {
    await playback().setPlaybackMode('song');
    await open(data);
    expect(isPanelVisible(panels(), 'arrangement-v2')).toBe(false);
    expect(playback().playbackMode).toBe('pattern');
  });
});
