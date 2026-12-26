import { describe, expect, it } from 'vitest';
import { patchToPreset, readPatch } from '@/lib/audio/synth/synthPatch';
import { synthLatency } from '@/lib/audio/synth/synthLatency';

describe('the delay of a synth', () => {
  it('is the same for the running synth and for the patch an export reads, a routed drive included', () => {
    const source = { filter: { drive: 0 }, modSlots: [{ enabled: true, source: 'lfo_1', destination: 'filter.drive', amount: 0.5 }] };
    const live = synthLatency('zenith', patchToPreset('zenith', source), 48000);
    expect(live).toBe(288 + 128);
    expect(synthLatency('zenith', readPatch('zenith', source), 48000)).toBe(live);
  });
});
