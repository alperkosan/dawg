import { afterEach, expect, it, vi } from 'vitest';
import { checkRenderSize, RENDER_CONFIG } from '@/lib/audio/audioRenderConfig';
import { AudioProcessor } from '@/lib/audio/AudioProcessor';
import RenderEngine from '@/lib/audio/RenderEngine';

afterEach(() => vi.unstubAllGlobals());

it.each([22050, 44100, 48000, 96000])('allows a 310 second song plus tail at %i Hz and checks actual buffer bytes', (rate) => {
  const limit = RENDER_CONFIG.MAX_BUFFER_BYTES / (2 * Float32Array.BYTES_PER_ELEMENT);
  expect(() => checkRenderSize(rate * 330, rate)).not.toThrow();
  expect(() => checkRenderSize(limit, rate)).not.toThrow();
  expect(() => checkRenderSize(limit + 1, rate)).toThrow(/buffer limit/);
  expect(() => checkRenderSize(Infinity, rate)).toThrow(RangeError);
});

it('reaches the offline graph past five minutes, but rejects oversized tails before allocation', async () => {
  const create = vi.fn(function () { throw new Error('graph reached'); });
  vi.stubGlobal('OfflineAudioContext', create);
  const engine = new RenderEngine();
  const render = (duration) => engine.renderClipsToAudio([{ type: 'audio', startTime: 0, duration }], {
    sampleRate: 44100, bpm: 60, tailMode: 'leave',
  });
  await expect(render(310)).rejects.toThrow('graph reached');
  expect(create).toHaveBeenCalledWith(2, 310 * 44100 + Math.ceil(1.2 * 44100), 44100);
  await expect(render(RENDER_CONFIG.MAX_BUFFER_BYTES / 8 / 44100)).rejects.toThrow(/buffer limit/);
  expect(create).toHaveBeenCalledTimes(1);
});

it('uses one working copy for gain, normalization and fades without changing the source', async () => {
  let copies = 0;
  class Buffer {
    constructor(options) {
      copies++;
      Object.assign(this, options);
      this.samples = new Float32Array(this.length);
    }
    getChannelData() { return this.samples; }
  }
  vi.stubGlobal('AudioBuffer', Buffer);
  const input = new Buffer({ length: 8, numberOfChannels: 1, sampleRate: 20 });
  input.samples.fill(0.25);
  const result = await new AudioProcessor().processAudio(input, { gain: 2, normalize: true, fadeIn: true, fadeOut: true });
  expect(copies).toBe(2);
  expect([...input.samples]).toEqual(Array(8).fill(0.25));
  expect([...result.samples]).toEqual([0, 0.5, 1, 1, 1, 1, 1, 0.5]);
});

it.each([16, 24, 32])('interleaves %i-bit stereo across a WAV block boundary and keeps the final frame', async (depth) => {
  const split = 1 << 18;
  const channels = [new Float32Array(split + 1), new Float32Array(split + 1)];
  channels[0][split - 1] = -1;
  channels[1][split] = 1;
  const blob = await new AudioProcessor().audioBufferToWav({
    numberOfChannels: 2, length: split + 1, sampleRate: 48000, getChannelData: i => channels[i],
  }, depth);
  const bytes = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new DataView(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const stride = depth / 8;
  expect(bytes.byteLength).toBe(44 + (split + 1) * 2 * stride);
  expect(bytes.getUint32(40, true)).toBe(bytes.byteLength - 44);
  const read = (offset) => {
    if (depth === 32) return bytes.getFloat32(offset, true);
    if (depth === 16) return bytes.getInt16(offset, true);
    return (bytes.getInt8(offset + 2) << 16) | bytes.getUint16(offset, true);
  };
  const full = depth === 32 ? 1 : 2 ** (depth - 1);
  expect(read(44)).toBe(0);
  expect([4, 3, 2, 1].map(i => read(bytes.byteLength - i * stride))).toEqual([-full, 0, 0, depth === 32 ? 1 : full - 1]);
});
