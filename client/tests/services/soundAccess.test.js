import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { fetchSound } from '@/lib/audio/fetchSound';
import { useAuthStore } from '@/store/useAuthStore';
import '@/services/api.js'; // wraps fetch when it loads, so before the stub below

const answer = () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
// The last request for a sound
const request = () => fetch.mock.calls.findLast(([url]) => /file$|wav$/.test(url))[1];
const sentToken = () => request()?.headers?.Authorization;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  useAuthStore.setState({ accessToken: 'secret-token' });
});
afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ accessToken: null }); });

describe('reading a sound file', () => {
  it('signs in for the user\'s own uploads', async () => {
    await fetchSound('/api/assets/abc/file');
    expect(sentToken()).toBe('Bearer secret-token');
  });

  it('never sends the sign-in to another site', async () => {
    for (const url of ['https://cdn.example.com/a.wav', 'https://evil.example/api/assets/abc/file', '/audio/kick.wav']) {
      fetch.mockClear();
      await fetchSound(url);
      expect(sentToken(), url).toBeUndefined();
    }
  });

  it('keeps the options of the caller', async () => {
    const signal = new AbortController().signal;
    await fetchSound('/api/assets/abc/file', { signal, headers: { Range: 'bytes=0-9' } });
    expect(request()).toMatchObject({ signal, headers: { Range: 'bytes=0-9', Authorization: 'Bearer secret-token' } });
  });

  it('an upload dropped on the arrangement loads with the sign-in', async () => {
    audioAssetManager.audioContext = { decodeAudioData: async () => ({ duration: 1, sampleRate: 44100, numberOfChannels: 1, length: 44100 }) };
    await audioAssetManager.loadAsset('/api/assets/abc/file', { id: 'abc' });
    expect(sentToken()).toBe('Bearer secret-token');
  });
});
