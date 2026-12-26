import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlaybackService } from '@/lib/core/services/PlaybackService.js';

let clock;
let emptied;
let happened;
let gain;
let service;

/** A parameter that remembers where its last ramp ends */
const param = (value) => ({
  value,
  cancelAndHoldAtTime: vi.fn(),
  cancelScheduledValues: vi.fn(),
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime(to, at) { happened.push(['master', to, at]); this.value = to; },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  happened = [];
  gain = param(0.8);
  clock = { currentTime: 10, state: 'running' };
  service = new PlaybackService({
    audioContext: clock,
    masterGain: { gain },
    transport: { isPlaying: true, isPaused: false, stop: vi.fn(), pause: vi.fn(), off: vi.fn(), getCurrentStep: () => 4 },
    instruments: new Map([['pad', { stopAll: () => happened.push(['voices']), effects: { flushTails: () => { emptied = clock.currentTime; happened.push(['tails']); } } }]]),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (ms) => { for (let i = 0; i < ms; i++) { clock.currentTime += 0.001; vi.advanceTimersByTime(1); } };
const kinds = () => happened.map(([kind]) => kind).filter((kind, i, all) => kind !== all[i - 1]);

it.each(['stop', 'pause'])('%s fades the master before a voice or a tail is cut, and brings it back', (how) => {
  service[how]();
  expect(kinds()).toEqual(['master']);
  const [, end, at] = happened.at(-1);
  expect(end).toBeLessThan(0.001);

  pass(100);
  expect(kinds()).toEqual(['master', 'voices', 'tails', 'master']);
  expect(at).toBeLessThan(10.03);
  // The mixer still holds the last of it when the tails are emptied
  expect(happened.at(-1)[2] - emptied).toBeGreaterThan(0.02);
  expect(gain.value).toBe(0.8);
});

it('waits for the audio clock when it lags behind', () => {
  service.stop();
  vi.advanceTimersByTime(30);
  expect(kinds()).toEqual(['master']);
  pass(100);
  expect(kinds()).toEqual(['master', 'voices', 'tails', 'master']);
});

it('has everything silent when Play comes right after Stop, and stops nothing later on', () => {
  service.stop();
  pass(5);
  service._cancelPendingStopRestore();
  expect(kinds()).toEqual(['master', 'voices', 'tails', 'master']);
  expect(gain.value).toBe(0.8);
  pass(200);
  expect(happened.filter(([kind]) => kind === 'voices')).toHaveLength(1);
});

it('comes back to the same level however often Stop is pressed', () => {
  for (let i = 0; i < 4; i++) {
    service.stop();
    pass(7 + i * 11);
  }
  pass(100);
  expect(gain.value).toBe(0.8);
});

it('stops at once when no audio is running', () => {
  clock.state = 'suspended';
  service.stop();
  expect(kinds()).toEqual(['voices', 'tails']);
});
