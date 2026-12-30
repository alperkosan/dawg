import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AudioBufferPool from '@/lib/audio/AudioBufferPool';

vi.mock('@/lib/audio/fetchSound', () => ({ fetchSound: vi.fn(async (url) => ({ ok: !url.includes('gone'), status: 404, statusText: 'x', arrayBuffer: async () => url })) }));
const { fetchSound } = await import('@/lib/audio/fetchSound');

const BYTES = 8000;
const context = { decodeAudioData: async (url) => ({ url, numberOfChannels: 2, length: BYTES / 8 }) };
let used; // what somebody holds on to; the rest is collected at once
beforeEach(() => {
  fetchSound.mockClear();
  used = new Set();
  vi.stubGlobal('WeakRef', class { constructor(x) { this.x = x; } deref() { return used.has(this.x) ? this.x : undefined; } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('fetches a sound once, however many ask for it at the same time', async () => {
  const pool = new AudioBufferPool();
  const [a, b] = await Promise.all([pool.getBuffer('a', context), pool.getBuffer('a', context)]);
  expect(a).toBe(b);
  expect(await pool.getBuffer('a', context)).toBe(a);
  expect(fetchSound).toHaveBeenCalledTimes(1);
});

it('keeps what was asked for last, and lets the oldest go', async () => {
  const pool = new AudioBufferPool(3 * BYTES);
  for (const url of ['a', 'b', 'c']) await pool.getBuffer(url, context);
  await pool.getBuffer('a', context); // back to the first one
  await pool.getBuffer('d', context);
  expect(['a', 'b', 'c', 'd'].map((url) => Boolean(pool.peek(url)))).toEqual([true, false, true, true]);
  expect(pool.getMemoryUsage().totalBytes).toBe(3 * BYTES);
});

it('never takes a sound from whoever still plays it, nor loads it for them a second time', async () => {
  const pool = new AudioBufferPool(BYTES);
  const played = await pool.getBuffer('played', context);
  used.add(played);
  for (const url of ['a', 'b', 'c']) await pool.getBuffer(url, context);
  expect(await pool.getBuffer('played', context)).toBe(played);
  expect(fetchSound).toHaveBeenCalledTimes(4);
  await pool.getBuffer('d', context);
  expect(pool.getMemoryUsage().bufferCount).toBe(2);
  used.clear(); // the channel is gone
  expect(pool.peek('played')).toBeUndefined();
  expect(pool.getMemoryUsage().bufferCount).toBe(1);
});

it('tries again after a failure', async () => {
  const pool = new AudioBufferPool();
  await expect(pool.getBuffer('gone', context)).rejects.toThrow('404');
  await expect(pool.getBuffer('gone', context)).rejects.toThrow('404');
  expect(fetchSound).toHaveBeenCalledTimes(2);
});

it('waits for the connection to come back instead of leaving the sound out, unless the project is gone', async () => {
  const pool = new AudioBufferPool();
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  fetchSound.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const back = pool.getBuffer('a', context);
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  expect(fetchSound).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('online')); // for a moment only
  await vi.waitFor(() => expect(fetchSound).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  expect((await back).url).toBe('a');

  online.mockReturnValue(false);
  fetchSound.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const left = pool.getBuffer('b', context);
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  pool.clear();
  await expect(left).rejects.toMatchObject({ name: 'AbortError' });
});
