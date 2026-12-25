import { afterEach, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import InstrumentRow from '@/features/channel_rack/InstrumentRow';
import { useMixerStore } from '@/store/useMixerStore';

afterEach(cleanup);

it('a channel row survives its mixer track going away, as when another project loads', () => {
  const before = useMixerStore.getState().mixerTracks;
  const track = { id: 'track-9', name: 'Kick', volume: 0, pan: 0, insertEffects: [] };
  const noise = vi.spyOn(console, 'error').mockImplementation(() => {});
  act(() => useMixerStore.setState({ mixerTracks: [track] }));
  const { container } = render(<InstrumentRow instrument={{ id: 'i', name: 'Kick', type: 'sample', mixerTrackId: 'track-9' }} />);
  expect(container.textContent).toContain('Kick');
  act(() => useMixerStore.setState({ mixerTracks: [] }));
  expect(container.textContent).toBe('');
  act(() => useMixerStore.setState({ mixerTracks: [track] }));
  expect(container.textContent).toContain('Kick');
  act(() => useMixerStore.setState({ mixerTracks: before }));
  noise.mockRestore();
});
