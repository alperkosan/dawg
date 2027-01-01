import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Mixer from '@/features/mixer/Mixer';
import { SendAcceptButton } from '@/features/mixer/components/SendAcceptButton';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { clearMixerHistory, useMixerHistory } from '@/store/mixerHistory';
import { ToastProvider } from '@/providers/ToastProvider';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const mixer = () => useMixerStore.getState();
const press = (key, more = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
  act(() => { document.body.dispatchEvent(event); });
  return event;
};
const front = (id) => act(() => usePanelsStore.getState().openPanel(id));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLocaleStore.setState({ locale: 'tr' });
  useMixerStore.setState({
    mixerTracks: [track('master', { type: 'master', output: null }), track('kick'), track('bass')],
    activeChannelId: 'kick', mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map(),
  });
  ShortcutManager.init();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); ShortcutManager.unregisterContext('SAVE'); ShortcutManager.unregisterContext('ARRANGEMENT'); });

describe('the keys of the mixer', () => {
  const save = vi.fn(() => true); const song = vi.fn(() => true);
  beforeEach(() => {
    save.mockClear(); song.mockClear();
    ShortcutManager.registerContext('SAVE', SHORTCUT_PRIORITY.GLOBAL, { onKeyDown: (e) => e.ctrlKey && e.key === 's' && save() });
    clearMixerHistory();
    render(<ToastProvider><DndProvider backend={HTML5Backend}><Mixer /></DndProvider></ToastProvider>);
    front('mixer');
  });
  const question = () => screen.queryByRole('alertdialog');

  it('leave Ctrl+S to the project', () => {
    press('s', { ctrlKey: true });
    expect([...mixer().soloedChannels]).toEqual([]);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('are still S and M, also with the arrangement behind the window', () => {
    ShortcutManager.registerContext('ARRANGEMENT', SHORTCUT_PRIORITY.CONTEXTUAL + 1, { onKeyDown: song });
    press('s'); press('m');
    press('s', { repeat: true }); // held down it does not flicker
    expect([[...mixer().soloedChannels], [...mixer().mutedChannels]]).toEqual([['kick'], ['kick']]);
    expect(song).not.toHaveBeenCalled();
  });

  it('Ctrl+Z and Ctrl+Y walk through the mixer, never through the song behind it', async () => {
    ShortcutManager.registerContext('ARRANGEMENT', SHORTCUT_PRIORITY.CONTEXTUAL + 1, { onKeyDown: song });
    const undo = screen.getByLabelText('Geri al'), redo = screen.getByLabelText('Yinele');
    expect([undo.disabled, redo.disabled]).toEqual([true, true]);
    press('m');
    press('Delete');
    fireEvent.click([...question().querySelectorAll('button')].at(-1));
    expect(mixer().mixerTracks.map((t) => t.id)).toEqual(['master', 'bass']);
    press('z', { ctrlKey: true });
    expect(mixer().mixerTracks.map((t) => t.id)).toEqual(['master', 'kick', 'bass']);
    expect(await screen.findByText('Geri alındı: kick · silme')).toBeTruthy();
    fireEvent.click(undo);
    expect([...mixer().mutedChannels]).toEqual([]);
    press('y', { ctrlKey: true });
    expect([...mixer().mutedChannels]).toEqual(['kick']);
    press('Z', { ctrlKey: true, shiftKey: true });
    expect(useMixerHistory.getState().future).toEqual([]);
    press('z', { ctrlKey: true }); press('z', { ctrlKey: true }); press('z', { ctrlKey: true });
    expect(song).not.toHaveBeenCalled();
  });

  it('belong to the window in front: Delete in the arrangement does not ask for a channel', () => {
    front('arrangement-v2');
    press('Delete'); press('s'); press('m');
    expect(question()).toBeNull();
    expect([mixer().soloedChannels.size, mixer().mutedChannels.size]).toEqual([0, 0]);
    front('mixer');
    press('Delete');
    expect(question()).not.toBeNull();
    expect(question().textContent).toMatch(/Master/); // where its instruments go
  });
});

describe('the send slot under a channel', () => {
  const Slot = () => {
    const tracks = useMixerStore((s) => s.mixerTracks), active = useMixerStore((s) => s.activeChannelId);
    return (
      <div data-testid="strip" onClick={() => useMixerStore.setState({ activeChannelId: 'bass' })}>
        <SendAcceptButton targetTrack={tracks.find((t) => t.id === 'bass')} sourceTrack={tracks.find((t) => t.id === active)} />
      </div>
    );
  };
  const choose = (name) => { fireEvent.contextMenu(document.querySelector('.send-accept-container')); fireEvent.click(screen.getByText(name)); };
  const compressors = () => mixer().mixerTracks.find((t) => t.id === 'bass').insertEffects.filter((fx) => fx.type === 'Compressor');

  it('keeps its knob when that is turned and let go over the channel', () => {
    act(() => mixer().addSend('kick', 'bass', 0.3));
    render(<Slot />);
    const knob = document.querySelector('.send-accept__knob-container svg');
    fireEvent.mouseDown(knob, { button: 0, clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 60 });
    fireEvent.mouseUp(window);
    fireEvent.click(screen.getByTestId('strip')); // the browser clicks what both places have in common
    expect(mixer().activeChannelId).toBe('kick');
    expect(document.querySelector('.send-accept__knob-container')).not.toBeNull();
  });

  it('still lets the next click choose the channel', async () => {
    act(() => mixer().addSend('kick', 'bass', 0.3));
    render(<Slot />);
    const knob = document.querySelector('.send-accept__knob-container svg');
    fireEvent.mouseDown(knob, { button: 0, clientY: 100 });
    fireEvent.mouseUp(window);
    await new Promise((done) => setTimeout(done, 5));
    fireEvent.click(screen.getByTestId('strip'));
    expect(mixer().activeChannelId).toBe('bass');
  });

  it('sidechain: the compressor of the channel listens to the chosen one, and no longer when asked again', () => {
    useMixerStore.setState({ mixerTracks: mixer().mixerTracks.map((t) => (t.id === 'bass' ? { ...t, insertEffects: [{ id: 'fx', type: 'Compressor', settings: { ratio: 7 } }] } : t)) });
    render(<Slot />);
    choose(/Sidechain: kick/);
    expect(compressors()).toHaveLength(1);
    expect(compressors()[0].settings).toMatchObject({ scSourceId: 'kick', scEnable: 1, ratio: 7 });
    expect(mixer().mixerTracks.find((t) => t.id === 'kick').sends).toEqual([]); // not a silent send that does nothing
    choose(/Sidechain’i kaldır/);
    expect(compressors()[0].settings).toMatchObject({ scSourceId: '', scEnable: 0 });
  });

  it('sidechain: puts a compressor there if there is none', () => {
    render(<Slot />);
    choose(/Sidechain: kick/);
    expect(compressors()).toHaveLength(1);
    expect(compressors()[0].settings).toMatchObject({ scSourceId: 'kick', scEnable: 1 });
  });
});

it('"Active" shows every channel that plays: recordings, groups, and what is muted or soloed', async () => {
  const { useArrangementStore } = await import('@/store/useArrangementStore');
  const ids = ['vocal', 'group', 'kick', 'quiet', 'empty'];
  useMixerStore.setState({ mixerTracks: [track('master', { type: 'master' }), ...ids.map((id) => track(id, id === 'kick' ? { output: 'group' } : {}))], activeChannelId: 'master', mutedChannels: new Set(['quiet']) });
  useArrangementStore.setState({ arrangementClips: [{ id: 'c', type: 'audio', mixerChannelId: 'vocal' }] });
  const { useInstrumentsStore } = await import('@/store/useInstrumentsStore');
  useInstrumentsStore.setState({ instruments: [{ id: 'i', name: 'i', mixerTrackId: 'kick' }] });
  const { container } = render(<ToastProvider><DndProvider backend={HTML5Backend}><Mixer /></DndProvider></ToastProvider>);
  fireEvent.click([...container.querySelectorAll('button')].find((b) => /^Aktif/.test(b.textContent)));
  expect([...container.querySelectorAll('[data-channel-id]')].map((e) => e.dataset.channelId)).toEqual(['master', 'vocal', 'group', 'kick', 'quiet']);
  useArrangementStore.setState({ arrangementClips: [] }); useInstrumentsStore.setState({ instruments: [] });
});
