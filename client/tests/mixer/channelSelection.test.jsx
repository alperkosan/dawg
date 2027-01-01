import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Mixer from '@/features/mixer/Mixer';
import { clearSelection, groupOf, moveTogether, selectChannel, useMixerSelection } from '@/features/mixer/channelSelection';
import { toggleMutes, toggleSolos } from '@/features/mixer/channelSwitches';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { MixerService } from '@/lib/services/MixerService';
import { ToastProvider } from '@/providers/ToastProvider';
import { clearMixerHistory, redoMixer, undoMixer, useMixerHistory } from '@/store/mixerHistory';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';

const track = (id, volume = 0, pan = 0, extra = {}) => ({ id, name: id, type: 'track', volume, pan, output: 'master', insertEffects: [], sends: [], ...extra });
const mixer = () => useMixerStore.getState(), order = ['master', 'kick', 'snare', 'hat', 'bass'];
const levels = (what = 'volume') => Object.fromEntries(mixer().mixerTracks.slice(1).map((each) => [each.id, each[what]]));
const press = () => window.dispatchEvent(new Event('mousedown')), letGo = () => window.dispatchEvent(new Event('mouseup'));
const choose = (...ids) => ids.forEach((id, i) => selectChannel(id, i ? 'toggle' : 'only', order));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLocaleStore.setState({ locale: 'tr' });
  useMixerStore.setState({
    mixerTracks: [track('master', 0, 0, { type: 'master', output: null }), track('kick', -3), track('snare', -6, 0.5), track('hat', -60, -0.9), track('bass', 2)],
    activeChannelId: 'master', mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map(),
  });
  clearSelection(); clearMixerHistory();
});
afterEach(() => { letGo(); cleanup(); clearSelection(); clearMixerHistory(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('channels chosen together', () => {
  it('one by one, as a range, and never with the master', () => {
    choose('kick', 'bass');
    expect([groupOf('kick'), groupOf('snare'), mixer().activeChannelId]).toEqual([['kick', 'bass'], ['snare'], 'bass']);
    selectChannel('bass', 'toggle', order);
    expect([groupOf('kick'), mixer().activeChannelId]).toEqual([['kick'], 'kick']);
    selectChannel('hat', 'range', order);
    expect([groupOf('hat'), mixer().activeChannelId]).toEqual([['kick', 'snare', 'hat'], 'kick']);
    selectChannel('master', 'toggle', order);
    expect([groupOf('kick'), mixer().activeChannelId]).toEqual([['kick'], 'master']);
    selectChannel('snare', 'range', order);
    expect(groupOf('snare')).toEqual(['kick', 'snare']);
  });

  it('are let go when another window goes to a channel outside, and a deleted one no longer counts', () => {
    choose('kick', 'snare', 'bass');
    useMixerStore.setState({ mixerTracks: mixer().mixerTracks.filter(({ id }) => id !== 'snare') });
    expect(groupOf('kick')).toEqual(['kick', 'bass']);
    mixer().setActiveChannelId('hat');
    expect([groupOf('kick'), useMixerSelection.getState().ids]).toEqual([['kick'], []]);
  });

  it('move by the same dB, one that is off stays off, and one undo takes the whole drag back', () => {
    const heard = vi.spyOn(MixerService, 'setTrackVolume');
    choose('kick', 'snare', 'hat'); press();
    for (const value of [-4, -7, -5]) moveTogether('kick', 'volume', value);
    letGo();
    expect(levels()).toEqual({ kick: -5, snare: -8, hat: -60, bass: 2 });
    expect(heard).toHaveBeenLastCalledWith('hat', -60);
    expect(useMixerHistory.getState().past).toHaveLength(1);
    undoMixer();
    expect(levels()).toEqual({ kick: -3, snare: -6, hat: -60, bass: 2 });
    expect(groupOf('kick')).toHaveLength(3);
    redoMixer();
    expect(levels().snare).toBe(-8);
  });

  it('the balance holds at the top, and comes back from the bottom while the hand is still there', () => {
    choose('snare', 'bass'); press();
    moveTogether('snare', 'volume', 12);
    expect([levels().snare, levels().bass]).toEqual([4, 12]);
    moveTogether('snare', 'volume', -60);
    expect([levels().snare, levels().bass]).toEqual([-60, -52]);
    moveTogether('snare', 'volume', -6);
    expect([levels().snare, levels().bass]).toEqual([-6, 2]);
    letGo(); press(); // a fader that is off comes up alone
    choose('hat', 'bass'); moveTogether('hat', 'volume', -10);
    expect([levels().hat, levels().bass]).toEqual([-10, 2]);
  });

  it('pans go by the same amount and stop at the side', () => {
    choose('kick', 'snare', 'hat'); press();
    moveTogether('kick', 'pan', 0.6);
    expect(levels('pan').snare).toBe(1);
    expect(levels('pan').hat).toBeCloseTo(-0.3);
    moveTogether('kick', 'pan', 0.1);
    expect(levels('pan').snare).toBeCloseTo(0.6);
  });

  it('mute and solo leave all of them like the one that was pressed', () => {
    useMixerStore.setState({ mutedChannels: new Set(['snare']) });
    choose('kick', 'snare', 'bass');
    toggleMutes('kick');
    expect([...mixer().mutedChannels].sort()).toEqual(['bass', 'kick', 'snare']);
    toggleMutes('bass');
    expect(mixer().mutedChannels.size).toBe(0);
    undoMixer();
    expect(mixer().mutedChannels.size).toBe(3);
    toggleSolos('snare');
    expect([...mixer().soloedChannels].sort()).toEqual(['bass', 'kick', 'snare']);
  });
});

describe('in the mixer window', () => {
  const strip = (id) => document.querySelector(`[data-channel-id="${id}"]`), chosen = () => [...document.querySelectorAll('[data-chosen]')].map((each) => each.dataset.channelId);
  beforeEach(() => {
    ShortcutManager.init();
    useMixerStore.setState({ activeChannelId: 'kick', mutedChannels: new Set(['kick', 'snare', 'hat', 'bass']) }); // so that every strip shows
    render(<ToastProvider><DndProvider backend={HTML5Backend}><Mixer /></DndProvider></ToastProvider>);
    act(() => usePanelsStore.getState().openPanel('mixer'));
  });
  const key = (name, more = {}) => act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })); });

  it('Ctrl and Shift choose, a control of a strip keeps the choice, a plain click or Escape ends it', () => {
    fireEvent.click(strip('snare'), { ctrlKey: true });
    expect(chosen()).toEqual(['kick', 'snare']);
    expect(screen.getByText(/2 kanal seçili/)).toBeTruthy();
    fireEvent.click(strip('kick').querySelector('[role="slider"]'));
    expect([chosen(), mixer().activeChannelId]).toEqual([['kick', 'snare'], 'kick']);
    const pan = strip('kick').querySelector('.mixer-channel-2__pan-container [role="slider"]');
    fireEvent.mouseDown(pan); fireEvent.mouseUp(strip('kick')); fireEvent.click(strip('kick')); // let go beside the knob
    expect(chosen()).toEqual(['kick', 'snare']);
    fireEvent.click(strip('bass'), { shiftKey: true });
    expect(chosen()).toEqual(['kick', 'snare', 'hat', 'bass']);
    key('Escape'); expect(chosen()).toEqual([]);
    key('a', { ctrlKey: true }); expect(chosen()).toHaveLength(4);
    fireEvent.click(strip('hat')); expect([chosen(), mixer().activeChannelId]).toEqual([[], 'hat']);
  });
});
