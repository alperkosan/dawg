import { describe, it, expect } from 'vitest';
import { fakeContext } from './fakeAudio';
import { VoiceModulation, noteLevels } from '../../src/lib/audio/synth/modulation/VoiceModulation';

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

describe('modulation routes into an automated parameter', () => {
  it.each([[true, 1], [true, 2], [true, 4], [false, 3]])('offline %s with %i routes', (offline, count) => {
    const context = fakeContext();
    if (offline) context.startRendering = () => {};
    const create = context.createGain;
    context.createGain = () => Object.assign(create(), { context });
    const param = context.createGain().gain;
    const slots = Array.from({ length: count }, (_, i) => ({
      enabled: true, source: ['velocity', 'mod_wheel', 'aftertouch', 'lfo_1'][i],
      destination: 'osc.1.morph', amount: 0.25,
    }));
    const mod = new VoiceModulation(context, {
      time: 0, slots, levels: noteLevels(100), lfos: [{ frequency: 2, waveform: 'sine' }],
      targets: { 'osc.1.morph': { params: [param], depth: 1 } },
    });
    const inputs = target => context.made.filter(node => node.outputs.has(target));
    expect(inputs(param)).toHaveLength(offline ? 1 : count);
    const tree = node => {
      const sources = inputs(node);
      if (offline) expect(sources.length).toBeLessThanOrEqual(2);
      return sources.length ? sources.flatMap(tree) : [node];
    };
    expect(tree(param)).toEqual([...mod.sources.values()].map(x => x.node));
    expect(mod.setSlots(slots.map(s => ({ ...s, amount: 0.15 })))).toBe(true);
    expect(mod.amounts.every(node => node.gain.value === 0.15)).toBe(true);
    mod.disconnect();
    expect(inputs(param)).toHaveLength(0);
  });
});
