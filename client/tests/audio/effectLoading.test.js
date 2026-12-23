import { describe, it, expect, vi } from 'vitest';
import { effectRegistry } from '@/lib/audio/EffectRegistry.js';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory.js';
import { oversamplingLatency } from '../../public/worklets/oversampler.js';

const context = () => ({ audioWorklet: { addModule: vi.fn(() => Promise.resolve()) } });

describe('effect worklets', () => {
  it('are loaded once into every audio context', async () => {
    const [a, b] = [context(), context()];
    await Promise.all([effectRegistry.loadEffect('Clipper', a), effectRegistry.loadEffect('Clipper', a)]);
    await effectRegistry.loadEffect('Clipper', b);
    expect(a.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    expect(b.audioWorklet.addModule).toHaveBeenCalledTimes(1);
  });

  it('are tried again after a failed load', async () => {
    const c = context();
    c.audioWorklet.addModule.mockRejectedValueOnce(new Error('offline'));
    await expect(effectRegistry.loadEffect('Clipper', c)).rejects.toThrow('offline');
    await expect(effectRegistry.loadEffect('Clipper', c)).resolves.toBe('clipper-processor');
  });

  it('report the latency their processors have', () => {
    const late = (type, settings) => EffectFactory.getLatencySamples(type, settings, 44100);
    for (const oversampling of [1, 2, 4, 8]) expect(late('Saturator', { oversampling })).toBe(oversamplingLatency(oversampling));
    expect(late('Saturator')).toBe(31);
    expect(late('TidalFilter')).toBe(31);
    expect(late('Clipper')).toBe(32);
    expect(late('Compressor', { lookahead: 3 })).toBe(132);
    expect(late('Maximizer', { lookahead: 3 })).toBe(132 + 31);
    expect(late('Limiter', { lookahead: 5 })).toBe(220);
  });
});
