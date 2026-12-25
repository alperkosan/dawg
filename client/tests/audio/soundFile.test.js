import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SOUND_SIZE, refusal } from '@/lib/audio/soundFile.js';

const decoder = (decodeAudioData) => vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decodeAudioData; });
const file = (name, size = 4) => {
  const f = new File(['data'], name);
  Object.defineProperty(f, 'size', { value: size });
  f.arrayBuffer = async () => new ArrayBuffer(4);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe('checking a file before it is uploaded', () => {
  it('lets a sound the browser can play through', async () => {
    decoder(async () => ({ duration: 1 }));
    expect(await refusal(file('Kick.WAV'))).toBe(null);
  });
  it('refuses other kinds of files by name', async () => {
    decoder(async () => ({}));
    for (const name of ['a.png', 'a.mid', 'a.html', 'a.aiff']) expect(await refusal(file(name)), name).toBe('type');
  });
  it('refuses a file that cannot be decoded, and an empty one', async () => {
    decoder(async () => { throw new Error('EncodingError'); });
    expect(await refusal(file('a.wav'))).toBe('broken');
    expect(await refusal(file('a.wav', 0))).toBe('broken');
  });
  it('refuses a file above the limit, and does not load a very long one just to check it', async () => {
    const decode = vi.fn();
    decoder(decode);
    expect(await refusal(file('a.wav', MAX_SOUND_SIZE + 1))).toBe('size');
    expect(await refusal(file('a.wav', MAX_SOUND_SIZE))).toBe(null);
    expect(decode).not.toHaveBeenCalled();
  });
});
