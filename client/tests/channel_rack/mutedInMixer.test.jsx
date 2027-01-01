import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InstrumentRow from '@/features/channel_rack/InstrumentRow';
import { mutedOnTheWay } from '@/lib/audio/mixerRoutes';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { clearMixerHistory, undoMixer } from '@/store/mixerHistory';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const tracks = [track('master', { type: 'master', output: null }), track('kick', { output: 'group' }), track('group', { type: 'bus' }), track('lead')];
const mute = (...ids) => act(() => useMixerStore.setState({ mutedChannels: new Set(ids) }));
let before;
beforeEach(() => {
  before = useMixerStore.getState();
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
  useLocaleStore.setState({ locale: 'en' });
  useMixerStore.setState({ mixerTracks: tracks, mutedChannels: new Set(), soloedChannels: new Set() });
  clearMixerHistory();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useMixerStore.setState(before); });

it('finds the first muted channel on the way out', () => {
  const at = (id, ...muted) => mutedOnTheWay(tracks, new Set(muted), id);
  expect([at('kick'), at('kick', 'lead'), at('kick', 'kick', 'group'), at('kick', 'group', 'master'), at('lead', 'master'), at('master', 'master')]).toEqual([null, null, 'kick', 'group', 'master', 'master']);
  const circle = [track('a', { output: 'b' }), track('b', { output: 'a' })];
  expect(mutedOnTheWay(circle, new Set(['x']), 'a')).toBe(null);
});

it('a row says that the mixer mutes it, and opens it from there', () => {
  const { container } = render(<InstrumentRow instrument={{ id: 'i', name: 'Kick', type: 'sample', mixerTrackId: 'kick' }} />);
  const row = container.querySelector('.instrument-row'), chip = container.querySelector('.instrument-row__route-chip');
  const look = () => [row.classList.contains('instrument-row--muted'), chip.classList.contains('is-muted'), container.querySelector('.instrument-row__ms-btn--mute').classList.contains('is-active')];
  expect(look()).toEqual([false, false, false]);
  mute('kick');
  expect(look()).toEqual([true, true, false]); // its own M is off: that is another switch
  expect(chip.title).toContain('Muted in the mixer: kick');
  mute('group');
  expect(look()).toEqual([false, true, false]); // its reverb may still be heard
  expect(chip.title).toContain('Muted in the mixer: group');
  mute('kick');
  fireEvent.mouseDown(chip, { button: 0 }); fireEvent.mouseUp(window);
  fireEvent.click(screen.getByText('Unmute'));
  expect(look()).toEqual([false, false, false]);
  act(() => { undoMixer(); });
  expect(look()).toEqual([true, true, false]);
});
