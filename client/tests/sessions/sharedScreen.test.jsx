import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { useAuthStore } from '@/store/useAuthStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { moveView, setSharedView as applyFrame } from '@/lib/ui/viewMotion';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { useSessions, receiveFrame } from '@/features/sessions/useSessions';
import SharedScreen from '@/features/sessions/SharedScreen';
import { receivePointer } from '@/features/sessions/sessionPointer';
import {
  applyGridRanges, layoutPatch, locatePointer, readLayout, readPointer, useSessionGrid,
} from '@/features/sessions/sharedView';

const stores = [usePanelsStore, useArrangementStore, useInstrumentsStore, useMixerStore];
const states = () => stores.map(store => store.getState());
const layout = () => readLayout(...states());
const session = { id: 'room', pilotId: 'pilot', epoch: 3, members: [
  { id: 'pilot', displayName: 'Ada' }, { id: 'guest', displayName: 'Efe' },
] };
const sent = vi.fn();
const frame = (n, data) => ({ v: 1, n, epoch: 3, ...data });

function mount() {
  return render(<>
    <div data-session-workspace><div className="workspace__main-content"><div data-session-panel="channel-rack" /></div></div>
    <button data-session-ui>Hand over</button>
    <SharedScreen />
  </>);
}

beforeEach(() => {
  vi.useFakeTimers();
  usePanelsStore.setState({ workspace: { width: 1600, height: 900 } });
  useArrangementStore.setState({ activePatternId: 'song', patterns: { song: {}, next: {} }, arrangementClips: [{ id: 'clip' }] });
  useInstrumentsStore.setState({ instruments: [{ id: 'kit', name: 'Kit' }, { id: 'bass', name: 'Bass' }] });
  useAuthStore.setState({ user: { id: 'guest' } });
  useSessions.setState({ session, ready: true, connected: true, blocked: false, sendView: sent });
});

afterEach(() => {
  cleanup();
  for (const store of [...stores, useAuthStore, useSessions]) store.setState(store.getInitialState(), true);
  localStorage.clear();
  sent.mockClear();
  vi.useRealTimers();
});

describe('DAWG Sessions · shared view', () => {
  it('shares only musical windows and derives instrument titles from local data', () => {
    usePanelsStore.getState().openPanel('audio-quality-settings', { title: 'Private device' });
    usePanelsStore.getState().openPianoRollForInstrument({ id: 'kit', name: 'Private name' });
    const data = layout();
    expect(JSON.stringify(data)).not.toMatch(/Private|audio-quality-settings/);
    expect(data.panels.at(-1).id).toBe('piano-roll');
    const view = layoutPatch(data, ...states());
    expect(view.windows.panels['piano-roll'].title).toBe('Piano Roll: Kit');
    expect(view.windows.panels['audio-quality-settings']).toBe(usePanelsStore.getState().panels['audio-quality-settings']);
    expect(layoutPatch({ ...data, panels: [{ ...data.panels[0], id: 'audio-quality-settings' }] }, ...states())).toBeNull();
    expect(layoutPatch({ ...data, panels: [{ ...data.panels[0], x: NaN }] }, ...states())).toBeNull();
    expect(locatePointer({ panel: 'input', x: 0.5, y: 0.5 })).toBeNull();
  });

  it('shares the opened occurrence only with the matching local pattern, apart from clip selection', () => {
    useArrangementStore.setState({ arrangementClips: [{ id: 'b', type: 'pattern', patternId: 'song' }], selectedClipIds: [] });
    usePanelsStore.getState().openPianoRollForInstrument({ id: 'kit' }, 'b');
    const view = layout();
    expect(view.clips).toEqual([]);
    expect(layoutPatch(view, ...states()).windows.pianoRollClipId).toBe('b');
    for (const change of [{ pianoClip: 'unknown' }, { pattern: 'next' }, { pianoClip: undefined }]) {
      expect(layoutPatch({ ...view, ...change }, ...states()).windows.pianoRollClipId).toBeNull();
    }
  });

  it('restores the window stack across screen sizes, ignoring unrelated project IDs and stale frames', () => {
    const data = layout();
    data.panels = [{ id: 'piano-roll', w: 0.5, h: 0.5, x: 0.25, y: 0.25, hidden: false }];
    Object.assign(data, { pattern: 'next', piano: 'kit', clips: ['clip', 'old'], channels: ['bass', 'old'], channel: 'old' });
    mount();
    act(() => receiveFrame(frame(2, { layout: data })));
    expect(usePanelsStore.getState().panels['piano-roll']).toMatchObject({
      isOpen: true, size: { width: 800, height: 450 }, position: { x: 400, y: 225 },
    });
    expect(useArrangementStore.getState()).toMatchObject({ activePatternId: 'next', selectedClipIds: ['clip'] });
    expect(useInstrumentsStore.getState().selectedChannels).toEqual(['bass']);
    expect(useMixerStore.getState().activeChannelId).toBe('master');
    act(() => {
      receiveFrame(frame(1, { layout: { ...data, panels: [] } }));
      receiveFrame(frame(9, { epoch: 2, layout: { ...data, panels: [] } }));
      usePanelsStore.getState().setWorkspace(1000, 600);
    });
    expect(usePanelsStore.getState().panels['piano-roll']).toMatchObject({
      isOpen: true, size: { width: 500, height: 300 }, position: { x: 250, y: 150 },
    });
    act(() => vi.advanceTimersByTime(2100));
    expect(localStorage.getItem('dawg.windowLayout')).toBeNull();
    expect(sent).not.toHaveBeenCalled();
  });

  it('locks editor input and global shortcuts but leaves session buttons accessible across handoffs', () => {
    const { getByText, unmount } = mount();
    const area = document.querySelector('[data-session-workspace]');
    const edit = vi.fn();
    const up = vi.fn();
    ShortcutManager.registerContext('SESSION_TEST', 150, { onKeyDown: edit, onKeyUp: up, holds: k => k === 'KeyD' });
    try {
      expect(area).toHaveAttribute('inert');
      ShortcutManager.handleKeyDown({ target: document.body });
      ShortcutManager.handleKeyUp({ target: document.body, code: 'KeyD' });
      expect(edit).not.toHaveBeenCalled();
      expect(up).toHaveBeenCalledOnce();
      const shortcut = vi.fn();
      const button = getByText('Hand over');
      button.addEventListener('keydown', shortcut);
      expect(fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })).toBe(false);
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(shortcut).toHaveBeenCalledOnce();
      act(() => useSessions.setState({ session: { ...session, pilotId: 'guest', epoch: 4 } }));
      expect(area).not.toHaveAttribute('inert');
      expect(sent).toHaveBeenCalledWith(expect.objectContaining({ epoch: 4 }));
      act(() => useSessions.setState({ blocked: true }));
      expect(area).toHaveAttribute('inert');
      act(() => useSessions.setState({ blocked: false, connected: false }));
      expect(area).toHaveAttribute('inert');
      unmount();
      expect(document.querySelector('.session-pointer')).toBeNull();
    } finally { ShortcutManager.unregisterContext('SESSION_TEST'); }
  });

  it('coalesces rapid pointer motion, omits the unchanged layout and refreshes it periodically', () => {
    useAuthStore.setState({ user: { id: 'pilot' } });
    const { unmount } = mount();
    const panel = document.querySelector('[data-session-panel]');
    panel.getBoundingClientRect = () => ({ left: 50, top: 30, width: 100, height: 100 });
    for (let i = 0; i <= 50; i++) panel.dispatchEvent(new MouseEvent('pointermove', { clientX: 50 + i, clientY: 80 }));
    act(() => vi.advanceTimersByTime(200));
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.lastCall[0].pointer).toEqual({ panel: 'channel-rack', x: 0.5, y: 0.5 });
    expect(sent.mock.lastCall[0].layout).toBeUndefined();
    act(() => vi.advanceTimersByTime(1600));
    expect(sent.mock.lastCall[0].layout).toBeDefined();
    unmount();
    sent.mockClear();
    act(() => vi.advanceTimersByTime(2000));
    expect(sent).not.toHaveBeenCalled();
  });

  it('keeps the last shared layout across reconnect and returns local windows on exit', () => {
    const own = usePanelsStore.getState();
    const data = layout();
    data.full = 'piano-roll';
    data.panels = [{ id: 'piano-roll', x: 0, y: 0, w: 1, h: 1, hidden: false }];
    const { unmount } = mount();
    act(() => receiveFrame(frame(8, { layout: data })));
    act(() => useSessions.setState({ connected: false }));
    expect(usePanelsStore.getState().fullscreenPanel).toBe('piano-roll');
    act(() => useSessions.setState({ connected: true }));
    act(() => receiveFrame(frame(2, { layout: { ...data, full: null, panels: [] } })));
    expect(usePanelsStore.getState().fullscreenPanel).toBe('piano-roll');
    act(() => receiveFrame(frame(9, { layout: { ...data, full: null } })));
    expect(usePanelsStore.getState().fullscreenPanel).toBeNull();
    unmount();
    expect(usePanelsStore.getState().panels).toEqual(own.panels);
    expect(usePanelsStore.getState().panelStack).toEqual(own.panelStack);
    expect(usePanelsStore.getState().sharingSession).toBe(false);
  });

  it('anchors a mixer pointer to the channel, independent of local strip order and width', () => {
    const { container } = render(<div data-session-panel="mixer">
      <div data-channel-id="bass" /><div data-channel-id="kit" />
    </div>);
    const strip = container.querySelector('[data-channel-id="kit"]');
    strip.getBoundingClientRect = () => ({ left: 100, top: 30, width: 80, height: 240 });
    const pointer = readPointer(strip, 120, 150);
    expect(pointer).toEqual({ panel: 'mixer', channel: 'kit', x: 0.25, y: 0.5 });
    strip.getBoundingClientRect = () => ({ left: 25, top: 100, width: 60, height: 300 });
    expect(locatePointer(pointer)).toEqual({ x: 40, y: 250 });
    expect(locatePointer({ ...pointer, channel: 'unrelated' })).toBeNull();
  });

  it('projects a piano-roll point by step and key, accounting for the keyboard and zoom', () => {
    usePanelsStore.getState().openPianoRollForInstrument({ id: 'kit', name: 'Kit' });
    const node = document.createElement('div');
    node.dataset.sessionPanel = 'piano-roll';
    Object.defineProperties(node, { clientWidth: { value: 880 }, clientHeight: { value: 430 } });
    node.getBoundingClientRect = () => ({ left: 20, top: 10, width: 880, height: 430 });
    const apply = vi.fn(), select = vi.fn();
    const makeGrid = (dx, dy) => ({
      surface: { current: node }, left: 80, top: 30,
      selection: new Set(['note']), notes: [{ id: 'note' }, { id: 'other' }], select,
      engine: { dimensions: { stepWidth: dx, keyHeight: dy },
        viewport: { width: 880, height: 430, zoomX: dx / 20, zoomY: dy / 20, scrollX: 40, scrollY: 800 },
        eventHandlers: { setSharedView: apply } },
    });
    const editor = renderHook(grid => useSessionGrid('piano-roll', grid), { initialProps: makeGrid(20, 20) });
    const range = layout().ranges['piano-roll'];
    expect(range).toEqual({ x: 2, y: 40, w: 40, h: 20, notes: ['note'] });
    const pointer = readPointer(node, 300, 240);
    expect(pointer).toEqual({ panel: 'piano-roll', x: 12, y: 50, grid: true });
    editor.rerender(makeGrid(40, 20));
    expect(locatePointer(pointer)).toEqual({ x: 540, y: 240 });
    act(() => applyGridRanges({ 'piano-roll': { ...range, notes: ['other', 'foreign'] } }));
    expect(apply).toHaveBeenCalledWith({ zoomX: 1, zoomY: 1, scrollX: 40, scrollY: 800 });
    expect(select).toHaveBeenCalledWith(['other']);
  });
});

const bounds = { left: 100, top: 60, width: 900, height: 600 };
function freeRoom({ freeControl = true, user = 'guest' } = {}) {
  const room = { ...session, freeControl };
  const requestControl = vi.fn(() => true);
  const sendPointer = vi.fn();
  useAuthStore.setState({ user: { id: user } });
  useSessions.setState({ session: room, requestControl, sendPointer });
  const ui = mount();
  const surface = document.querySelector('.workspace__main-content');
  surface.getBoundingClientRect = () => bounds;
  fireEvent(window, new Event('resize'));
  const button = document.querySelector('.session-takeover');
  if (button) button.getBoundingClientRect = () => bounds;
  return { ...ui, requestControl, sendPointer, room, surface, button };
}
function gesture(button, x, y, { drag = 0, touch = false, cancel = false } = {}) {
  const emit = (kind, delta = 0) => {
    const e = new MouseEvent(kind, { bubbles: true, clientX: x + delta, clientY: y, detail: 1, button: 0 });
    Object.defineProperty(e, 'pointerType', { value: touch ? 'touch' : 'mouse' });
    fireEvent(button, e);
  };
  emit('pointerdown');
  if (drag) emit('pointermove', drag);
  emit(cancel ? 'pointercancel' : 'pointerup');
  if (touch) emit('pointerout');
  emit('click');
}

describe('DAWG Sessions · free control', () => {
  it('locks listeners out of gestures and pointer publishing even in free control', () => {
    const { room, surface, sendPointer, requestControl } = freeRoom();
    const members = [{ ...room.members[0], role: 'owner' }, { ...room.members[1], role: 'listener' }];
    act(() => useSessions.setState({ session: { ...room, members } }));
    expect(document.querySelector('.session-takeover')).toBeNull();
    expect(document.querySelector('[data-session-workspace]')).toHaveAttribute('inert');
    fireEvent(surface, new MouseEvent('pointermove', { bubbles: true, clientX: 550, clientY: 360 }));
    act(() => vi.advanceTimersByTime(100));
    expect(sendPointer).not.toHaveBeenCalled();
    expect(requestControl).not.toHaveBeenCalled();
    act(() => useSessions.setState({ session: room }));
    expect(document.querySelector('.session-takeover')).not.toBeNull();
    act(() => useSessions.setState({ session: { ...room, members: [...members.slice(0, 1), room.members[1],
      { id: 'other', role: 'editor' }], requestedBy: 'other' } }));
    expect(document.querySelector('.session-takeover')).toBeNull();
  });

  it('shows separate named pointers for editors and never attributes a listener or ambiguous point', () => {
    const { room } = freeRoom({ user: 'pilot' });
    const members = [...room.members, { id: 'two', role: 'editor', displayName: 'Ali' },
      { id: 'listener', role: 'listener', displayName: 'Ece' }];
    act(() => useSessions.setState({ session: { ...room, members } }));
    const pointers = [...document.querySelectorAll('.session-pointer')];
    expect(pointers.map(el => el.textContent)).toEqual(['Efe', 'Ali']);
    const point = { epoch: 3, x: 0.25, y: 0.5 };
    receivePointer(point);
    receivePointer({ ...point, userId: 'listener' });
    expect(pointers.every(el => el.hidden)).toBe(true);
    receivePointer({ ...point, userId: 'two' });
    expect(pointers.map(el => el.hidden)).toEqual([true, false]);
    receivePointer({ ...point, userId: 'guest' });
    expect(pointers.map(el => el.hidden)).toEqual([false, false]);
    act(() => useSessions.setState({ session: { ...room, members, pilotId: 'two', epoch: 4 } }));
    expect(document.querySelectorAll('.session-pointer')).toHaveLength(1);
    expect(document.querySelector('.session-pointer')).toHaveTextContent('Ali');
  });

  it('only the first tap requests a handoff, nothing is replayed into the editor', async () => {
    const { button, room, requestControl, surface } = freeRoom();
    const editorClick = vi.fn();
    surface.addEventListener('click', editorClick);
    await act(async () => {
      gesture(button, 320, 220, { touch: true });
      gesture(button, 320, 220);
    });
    expect(requestControl).toHaveBeenCalledOnce();
    expect(document.querySelector('.session-handoff')).toHaveAttribute('data-granted', 'false');
    act(() => useSessions.setState({ session: { ...room, requestedBy: 'guest' } }));
    gesture(button, 600, 360);
    expect(requestControl).toHaveBeenCalledOnce();
    act(() => useSessions.setState({ session: { ...room, pilotId: 'guest', epoch: 4 } }));
    expect(document.querySelector('.session-takeover')).toBeNull();
    expect(document.querySelector('.session-handoff')).toHaveAttribute('data-granted', 'true');
    expect(editorClick).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1800));
    expect(document.querySelector('.session-handoff')).toBeNull();
  });

  it('excludes drags, cancelled gestures, edges, private panels and open dialogs', async () => {
    const { button, requestControl, surface } = freeRoom();
    gesture(button, 300, 160, { drag: 42 });
    gesture(button, 300, 160, { cancel: true });
    gesture(button, 103, 100);
    gesture(button, 250, 38);
    const privatePanel = document.createElement('div');
    privatePanel.dataset.sessionPanel = 'audio-quality-settings';
    privatePanel.getBoundingClientRect = () => bounds;
    surface.append(privatePanel);
    gesture(button, 500, 320);
    privatePanel.remove();
    const drawer = document.createElement('div');
    drawer.getBoundingClientRect = () => bounds;
    surface.parentElement.append(drawer);
    gesture(button, 500, 320);
    drawer.remove();
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    gesture(button, 400, 300);
    dialog.remove();
    expect(requestControl).not.toHaveBeenCalled();
    button.focus();
    await act(async () => fireEvent.click(button, { detail: 0 }));
    expect(requestControl).toHaveBeenCalledOnce();
  });

  it('shows a transient, labelled follower cursor only to the current pilot', () => {
    const { button, room } = freeRoom({ user: 'pilot' });
    expect(button).toBeNull();
    const cursor = document.querySelector('.session-pointer');
    expect(cursor).toHaveTextContent('Efe');
    receivePointer({ x: 0.25, y: 0.5, epoch: 2 });
    receivePointer({ x: NaN, y: 0.5, epoch: 3 });
    expect(cursor.hidden).toBe(true);
    receivePointer({ x: 0.25, y: 0.5, epoch: 3 });
    expect(cursor.hidden).toBe(false);
    expect(cursor.style.transform).toBe('translate3d(325px,360px,0)');
    act(() => vi.advanceTimersByTime(1600));
    expect(cursor.hidden).toBe(true);
    const play = vi.fn();
    ShortcutManager.registerContext('SESSION_SPACE', 105, { onKeyDown: play });
    try {
      ShortcutManager.handleKeyDown({ key: ' ', target: document.querySelector('[data-session-ui]') });
      expect(play).not.toHaveBeenCalled();
    } finally { ShortcutManager.unregisterContext('SESSION_SPACE'); }
    act(() => useSessions.setState({ session: { ...room, pilotId: 'guest', epoch: 4 } }));
    receivePointer({ x: 0.25, y: 0.5, epoch: 3 });
    expect(document.querySelector('.session-pointer').hidden).toBe(true);
  });

  it('reports only workspace motion through the separate return channel, also with takeover off', () => {
    const { button, sendPointer, surface, getByText } = freeRoom({ freeControl: false });
    expect(button).toBeNull();
    fireEvent(surface, new MouseEvent('pointermove', { bubbles: true, clientX: 550, clientY: 360 }));
    act(() => vi.advanceTimersByTime(100));
    expect(sendPointer).toHaveBeenCalledWith({ x: 0.5, y: 0.5, epoch: 3 });
    fireEvent(getByText('Hand over'), new MouseEvent('pointermove', { bubbles: true, clientX: 550, clientY: 360 }));
    act(() => vi.advanceTimersByTime(100));
    expect(sendPointer).toHaveBeenCalledOnce();
    expect(sent).not.toHaveBeenCalled();
  });
});

it.each(['piano-roll', 'arrangement-v2'])('reapplies an unchanged packet after %s drifts', panel => {
  const node = { clientWidth: 1430, clientHeight: 364 };
  const setSharedView = vi.fn();
  const engine = {
    dimensions: { pixelsPerBeat: 48, trackHeight: 80 },
    viewport: { width: 1430, height: 364, zoomX: 1, zoomY: 1, scrollX: 0, scrollY: 0 },
    eventHandlers: { setSharedView },
  };
  renderHook(() => useSessionGrid(panel, { surface: { current: node }, engine }));
  const ranges = { [panel]: { x: 48, y: 0, w: 250, h: 4.55 } };
  applyGridRanges(ranges);
  expect(setSharedView).toHaveBeenCalledWith({ zoomX: 1430 / 250 / 48, zoomY: 1, scrollX: 1430 * 48 / 250, scrollY: 0 });
  engine.viewport.held = { x: {} };
  applyFrame(engine.viewport, setSharedView.mock.calls[0][0]);
  expect(moveView(engine.viewport)).toBe(false);
  engine.dimensions.pixelsPerBeat = 1430 / 250;
  applyGridRanges(ranges);
  expect(setSharedView).toHaveBeenCalledOnce();
  engine.viewport.scrollX = 0;
  applyGridRanges(ranges);
  expect(setSharedView).toHaveBeenCalledTimes(2);
});
