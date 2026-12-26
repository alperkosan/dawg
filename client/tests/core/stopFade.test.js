import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlaybackService } from '@/lib/core/services/PlaybackService.js';

let clock;
let emptied;
let broken;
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
  broken = false;
  gain = param(0.8);
  clock = { currentTime: 10, state: 'running' };
  service = new PlaybackService({
    audioContext: clock,
    masterGain: { gain },
    transport: { isPlaying: true, isPaused: false, stop: vi.fn(), pause: vi.fn(), off: vi.fn(), getCurrentStep: () => 4, setPosition: (step, at) => at && happened.push(['place', step, at]) },
    instruments: new Map([['pad', { stopAll: () => { happened.push(['voices']); if (broken) throw new Error('broken'); }, effects: { flushTails: () => { emptied = clock.currentTime; happened.push(['tails']); } } }]]),
  });
  service.schedulerAdapter = {
    useContinuousScheduler: true, onPlayStop: vi.fn(), onPlayPause: vi.fn(),
    onSeek: (step) => happened.push(['notes', step]),
    continuousScheduler: { hold: () => happened.push(['hold']) },
  };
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

it('knows the level the master is set to, while it fades and while it comes back', () => {
  expect(service.masterLevel).toBe(0.8);
  service.stop();
  for (let i = 0; i < 120; i++) {
    expect(service.masterLevel).toBe(0.8);
    pass(1);
  }
});

it('comes back to the level that was set when Stop meets a master that is still rising', () => {
  service.stop();
  while (service._savedMasterGain !== null) pass(1);
  gain.value = 0.3; // on its way back up
  service.stop();
  pass(120);
  expect(gain.value).toBe(0.8);
});

it('stops at once when no audio is running', () => {
  clock.state = 'suspended';
  service.stop();
  expect(kinds()).toEqual(['voices', 'tails']);
});

it('jumps with the playhead at once, and with the sound after a fade', async () => {
  const landed = service.jumpToStep(32);
  expect(kinds()).toEqual(['hold', 'master', 'place']);
  expect(happened.at(-1)[1]).toBe(32);

  pass(60);
  await landed;
  expect(kinds()).toEqual(['hold', 'master', 'place', 'voices', 'tails', 'master', 'place', 'notes']);
  const [, step, starts] = happened.at(-2);
  expect(step).toBe(32);
  expect(starts).toBeLessThan(10.05);
  expect(starts).toBeGreaterThanOrEqual(happened.at(-3)[2]); // the master is back by then
  expect(gain.value).toBe(0.8);
});

it('clears once for a ruler that is dragged, and plays where it was left', async () => {
  let landed;
  for (let i = 1; i <= 5; i++) {
    landed = service.jumpToStep(i * 4);
    pass(2);
  }
  pass(60);
  await landed;
  expect(happened.filter(([kind]) => kind === 'voices')).toHaveLength(1);
  expect(happened.filter(([kind]) => kind === 'notes')).toEqual([['notes', 20]]);
});

it('stays silent when Stop comes during a jump, and does not leave the jump waiting', async () => {
  const landed = service.jumpToStep(32);
  pass(5);
  service.stop();
  pass(120);
  await landed;
  expect(happened.some(([kind]) => kind === 'notes')).toBe(false);
  expect(happened.filter(([kind]) => kind === 'voices')).toHaveLength(1);
  expect(gain.value).toBe(0.8);
});

it('comes back when playing ended by itself during a jump', async () => {
  const landed = service.jumpToStep(32);
  service.engine.transport.isPlaying = false;
  pass(60);
  await landed;
  expect(gain.value).toBe(0.8);
});

it.each(['stop', 'jumpToStep'])('is not left silent by an instrument that fails to stop: %s', async (how) => {
  broken = true;
  service[how](8);
  pass(120);
  expect(gain.value).toBe(0.8);
});
