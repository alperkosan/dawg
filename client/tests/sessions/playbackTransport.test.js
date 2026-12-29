import { afterEach, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api';
import { connectView } from '@/features/sessions/sessionTransport';
import { playbackClock } from '@/features/sessions/playbackClock';

vi.mock('@/services/api', () => ({ apiClient: { request: vi.fn(), baseURL: '/api' } }));
let transport;
afterEach(() => {
  transport?.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  apiClient.request.mockReset();
});

it('compensates different wall clocks and ignores a later high-latency sample', () => {
  let time = 300;
  const clock = playbackClock(() => time);
  expect(clock.at(100)).toBeUndefined();
  clock.observe(280, 1290);
  expect(clock.at(300)).toBe(1300);
  time += 353;
  clock.observe(300, 1900);
  expect(clock.age(1300)).toBe(353);
  expect(clock.age(2000)).toBe(0);
});

it('coalesces repeated seeks behind a slow write, keeping the final stop', async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers();
  let pilot = true;
  apiClient.request.mockImplementation((url, options) => {
    if (url.endsWith('/ticket')) return new Promise(() => {});
    return JSON.parse(options.body).n === 1 ? first.promise : Promise.resolve({});
  });
  transport = connectView('room', { isPilot: () => pilot });
  transport.playback({ n: 1, state: 'playing' });
  transport.playback({ n: 2, state: 'playing' });
  transport.playback({ n: 3, state: 'stopped' });
  first.resolve({});
  await vi.advanceTimersByTimeAsync(0);
  pilot = false;
  transport.playback({ n: 4, state: 'playing' });
  const written = apiClient.request.mock.calls.filter(([path]) => path.endsWith('/playback'));
  expect(written.map(([, options]) => JSON.parse(options.body).n)).toEqual([1, 3]);
});

it('recovers transport from the HTTP-only session, ignoring repeated and older packets', async () => {
  vi.useFakeTimers();
  const onPlayback = vi.fn();
  const onSession = vi.fn();
  const sample = { n: 2, epoch: 1, at: Date.now() - 200 };
  apiClient.request.mockImplementation(async path => {
    if (path.endsWith('/ticket')) throw new Error('No WS');
    return { session: { playback: { ...sample } }, serverTime: Date.now() };
  });
  transport = connectView('room', { isPilot: () => false, onSession, onPlayback });
  await vi.advanceTimersByTimeAsync(520);
  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onPlayback).toHaveBeenCalledTimes(1);
  expect(onPlayback.mock.calls[0][1]).toBeCloseTo(200, 0);
  sample.n = 1;
  await vi.advanceTimersByTimeAsync(500);
  expect(onPlayback).toHaveBeenCalledTimes(1);
  sample.epoch++;
  await vi.advanceTimersByTimeAsync(500);
  expect(onPlayback).toHaveBeenCalledTimes(2);
  transport.close();
  await vi.advanceTimersByTimeAsync(1000);
  expect(onSession).toHaveBeenCalledTimes(4);
});

it('drops stale HTTP media and a queued cursor after an editor becomes a listener', async () => {
  vi.useFakeTimers();
  const onPlayback = vi.fn(), onFrame = vi.fn();
  let editor = true;
  const onSession = vi.fn(() => false);
  apiClient.request.mockImplementation(async path => {
    if (path.endsWith('/ticket')) throw new Error('HTTP only');
    return { session: { playback: { n: 2, epoch: 1, at: Date.now() } }, frame: { n: 1 }, serverTime: Date.now() };
  });
  transport = connectView('room', { isPilot: () => false, canPoint: () => editor, onPlayback, onSession, onFrame });
  await vi.advanceTimersByTimeAsync(10);
  transport.point({ epoch: 1, x: 0.4, y: 0.5 });
  editor = false;
  await vi.advanceTimersByTimeAsync(1000);
  const views = apiClient.request.mock.calls.filter(([path]) => path.endsWith('/view'));
  expect(views.length).toBeGreaterThan(1);
  expect(views.every(([, options]) => options.method === 'GET')).toBe(true);
  expect(onPlayback).not.toHaveBeenCalled();
  expect(onFrame).not.toHaveBeenCalled();
});
