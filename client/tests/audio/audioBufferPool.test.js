import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AudioBufferPool from '@/lib/audio/AudioBufferPool';

vi.mock('@/lib/audio/fetchSound', () => ({ fetchSound: vi.fn() }));
const { fetchSound } = await import('@/lib/audio/fetchSound');

const BYTES = 8000;
const context = { decodeAudioData: async (url) => ({ url, numberOfChannels: 2, length: BYTES / 8 }) };
let used; // what somebody holds on to; the rest is collected at once
beforeEach(() => {
  fetchSound.mockReset().mockImplementation(async (url) => ({ ok: !url.includes('gone'), status: 404, statusText: 'x', arrayBuffer: async () => url }));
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

describe('a request the browser drops', () => {
  const dropped = () => new TypeError('Failed to fetch');
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is made again, so the sound is not left out', async () => {
    fetchSound.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped());
    const sound = new AudioBufferPool().getBuffer('kick', context);
    await vi.runAllTimersAsync();
    expect((await sound).url).toBe('kick');
    expect(fetchSound).toHaveBeenCalledTimes(3);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('is made again when it breaks off in the middle of the file', async () => {
    fetchSound.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => { throw new TypeError('network error'); } });
    const sound = new AudioBufferPool().getBuffer('kick', context);
    await vi.runAllTimersAsync();
    expect((await sound).url).toBe('kick');
    expect(fetchSound).toHaveBeenCalledTimes(2);
  });

  it('is given up after a few times', async () => {
    fetchSound.mockImplementation(async () => { throw dropped(); });
    const failed = expect(new AudioBufferPool().getBuffer('kick', context)).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();
    await failed;
    expect(fetchSound).toHaveBeenCalledTimes(3);
  });

  it('is not made again for a file that is broken or not there', async () => {
    const pool = new AudioBufferPool();
    const broken = { decodeAudioData: vi.fn(async () => { throw new DOMException('bad', 'EncodingError'); }) };
    const failed = [expect(pool.getBuffer('gone', context)).rejects.toThrow('404'), expect(pool.getBuffer('noise', broken)).rejects.toThrow('bad')];
    await vi.runAllTimersAsync();
    await Promise.all(failed);
    expect(fetchSound).toHaveBeenCalledTimes(2);
  });

  it('is not made again for a project that is gone', async () => {
    const pool = new AudioBufferPool();
    fetchSound.mockRejectedValueOnce(dropped());
    const left = expect(pool.getBuffer('kick', context)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10);
    pool.clear();
    await vi.runAllTimersAsync();
    await left;
    expect(fetchSound).toHaveBeenCalledTimes(1);
  });
});
