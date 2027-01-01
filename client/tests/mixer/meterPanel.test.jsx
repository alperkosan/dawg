import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChannelMeter, ChannelMiniMeter } from '@/features/mixer/components/ChannelMeter';
import { meterService } from '@/lib/services/MeterService';
import { useLocaleStore } from '@/store/useLocaleStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

let tell;
const hear = (peak, left = peak, right = peak) => act(() => { tell({ peak, rms: peak - 6, left, right }); vi.advanceTimersByTime(80); });
const top = () => document.querySelector('.channel-meter__telemetry-chip--peak strong').textContent;
beforeEach(() => {
  vi.useFakeTimers();
  useLocaleStore.setState({ locale: 'tr' });
  vi.spyOn(meterService, 'subscribe').mockImplementation((id, callback) => { tell = callback; return () => {}; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); usePlaybackStore.setState({ isPlaying: false }); });

it('keeps the highest peak until it is pressed or the song starts again', () => {
  render(<ChannelMeter trackId="kick" />);
  hear(-9); hear(3.2); hear(-20);
  expect(top()).toBe('+3.2');
  fireEvent.click(screen.getByRole('button', { name: /tepe/i }));
  hear(-20);
  expect(top()).toBe('-20.0');
  hear(-4);
  act(() => usePlaybackStore.setState({ isPlaying: true }));
  hear(-30);
  expect(top()).toBe('-30.0');
});

it('pressed while a sound goes on, shows that sound: not nothing, and not the bar that still falls', () => {
  const current = vi.spyOn(meterService, 'getCurrentValue').mockReturnValue({ peak: -12, now: -12 });
  render(<ChannelMeter trackId="kick" />);
  hear(6);
  fireEvent.click(screen.getByRole('button', { name: /tepe/i }));
  expect(top()).toBe('-12.0'); // a steady sound sends no news
  current.mockReturnValue({ peak: -4, now: -50 });
  fireEvent.click(screen.getByRole('button', { name: /tepe/i }));
  act(() => { tell({ peak: -6, rms: -20, left: -6, right: -6, now: -50 }); vi.advanceTimersByTime(80); });
  expect(top()).toBe('-50.0');
});

it('says CLIP where a sound is cut: at the master, not in a channel', () => {
  const clip = () => document.querySelector('.channel-meter__clip-indicator')?.classList.contains('is-active') || false;
  const { rerender } = render(<ChannelMeter trackId="kick" />);
  hear(5);
  expect(clip()).toBe(false);
  rerender(<ChannelMeter trackId="master" />);
  hear(-2);
  expect(clip()).toBe(false);
  hear(0.5);
  expect(clip()).toBe(true);
});

it('shows both sides of a strip', () => {
  render(<ChannelMiniMeter trackId="kick" />);
  vi.advanceTimersByTime(80); // it is drawn 30 times a second
  hear(-6, -6, -60);
  const [left, right] = [...document.querySelectorAll('.channel-mini-meter__peak')].map((bar) => bar.style.transform);
  expect(left).not.toBe('scaleY(0)');
  expect(right).toBe('scaleY(0)');
});
