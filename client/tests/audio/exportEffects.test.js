import { describe, expect, it, vi } from 'vitest';
import { effectRegistry } from '@/lib/audio/EffectRegistry.js';
import { ensureEffectWorkletsLoaded } from '@/lib/audio/effects/workletRegistry.js';

describe('exporting a song', () => {
  const types = effectRegistry.getAllEffects().map((e) => (typeof e === 'string' ? e : e.type ?? e.name));

  it.each(types)('loads the processor of %s', async (type) => {
    const context = { audioWorklet: { addModule: vi.fn(() => Promise.resolve()) } };
    await ensureEffectWorkletsLoaded(context, [type], { includeCore: false });
    expect(context.audioWorklet.addModule.mock.calls).toEqual([[effectRegistry.getEffect(type).workletPath]]);
  });
});
