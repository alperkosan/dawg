import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Mixer from '@/features/mixer/Mixer';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { ToastProvider } from '@/providers/ToastProvider';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const show = () => render(<ToastProvider><DndProvider backend={HTML5Backend}><Mixer /></DndProvider></ToastProvider>).container;
beforeEach(() => {
  localStorage.removeItem('dawg.mixer.narrow');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
  useLocaleStore.setState({ locale: 'en' });
  useMixerStore.setState({ mixerTracks: [track('master', { type: 'master', output: null }), track('kick'), track('bass')], activeChannelId: 'kick', mutedChannels: new Set(), soloedChannels: new Set(), monoChannels: new Set() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.removeItem('dawg.mixer.narrow'); });

it('strips become narrow with everything on them, stay so next time, and the master keeps its width', () => {
  let box = show();
  const narrow = () => [...box.querySelectorAll('.mixer-channel-2--narrow')].map((e) => e.dataset.channelId).join();
  expect(narrow()).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Narrow channels' }));
  expect(narrow()).toBe('kick,bass');
  const kick = box.querySelector('[data-channel-id=kick]');
  expect(kick.querySelector('.mixer-channel-2__fader-bay .mixer-channel-2__name').textContent).toBe('kick');
  for (const name of ['Mute: kick', 'Solo: kick', 'Mono: kick']) expect(screen.getByRole('button', { name })).toBeTruthy();
  cleanup(); box = show();
  expect(narrow()).toBe('kick,bass');
  fireEvent.click(screen.getByRole('button', { name: 'Narrow channels' }));
  expect(narrow()).toBe('');
});

it('a name is still written by double-clicking it', () => {
  localStorage.setItem('dawg.mixer.narrow', '1');
  const box = show();
  fireEvent.doubleClick(box.querySelector('[data-channel-id=kick] .mixer-channel-2__name'));
  const input = box.querySelector('.mixer-channel-2__name-input');
  fireEvent.change(input, { target: { value: 'Punch' } }); fireEvent.keyDown(input, { key: 'Enter' });
  expect(useMixerStore.getState().mixerTracks[1].name).toBe('Punch');
});
