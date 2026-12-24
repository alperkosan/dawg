import { describe, it, expect } from 'vitest';
import { noteLevels } from '../../src/lib/audio/synth/modulation/VoiceModulation';

describe('what a note sends into the routes', () => {
  it('leaves the sound alone while the mod wheel and the pressure are at rest', () => {
    expect(noteLevels(100)).toMatchObject({ mod_wheel: 0, aftertouch: 0 });
    expect(noteLevels(100, { modWheel: null, aftertouch: 0 })).toMatchObject({ mod_wheel: 0, aftertouch: 0 });
  });

  it('reaches the full amount with the wheel all the way up', () => {
    expect(noteLevels(100, { modWheel: 127, aftertouch: 127 })).toMatchObject({ mod_wheel: 1, aftertouch: 1 });
  });

  it('lets soft notes pull down and hard notes push up', () => {
    expect(noteLevels(0).velocity).toBe(-1);
    expect(noteLevels(127).velocity).toBe(1);
  });
});
