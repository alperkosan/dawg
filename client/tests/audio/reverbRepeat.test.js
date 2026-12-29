import { expect, it } from 'vitest';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { ConvolutionReverbEffect } from '@/lib/audio/effects/ConvolutionReverbEffect';

const node = () => ({ connect() {}, gain: {}, delayTime: {}, frequency: {} });
const context = {
  sampleRate: 8000,
  createGain: node,
  createDelay: node,
  createBiquadFilter: node,
  createConvolver: node,
  createBuffer(count, length) {
    const channels = Array.from({ length: count }, () => new Float32Array(length));
    return { getChannelData: i => channels[i] };
  },
};

it('keeps the legacy room identical across exports and independent per mixer insert', () => {
  const room = id => EffectFactory.deserialize({ type: 'reverb', id, settings: { roomSize: 0.3, damping: 0.5 } }, context, 't');
  const fx = room('first');
  const impulse = effect => effect.convolverNode.buffer.getChannelData(0);
  const original = impulse(fx);
  expect(original.some(x => x !== 0)).toBe(true);
  fx.setParameter('damping', 0.2);
  expect(impulse(fx)[500]).not.toBe(original[500]);
  fx.setParameter('damping', 0.5);
  expect(impulse(fx).every((value, i) => value === original[i])).toBe(true);
  expect(impulse(room('first')).every((value, i) => value === original[i])).toBe(true);
  expect(impulse(room('second'))[0]).not.toBe(original[0]);
});

it('keeps both convolution channels stable when changing only the wet mix', () => {
  const fx = new ConvolutionReverbEffect(context);
  const before = fx.convolver.buffer;
  fx.setParameter('wet', 0.6);
  expect(fx.wetGain.gain.value).toBeCloseTo(1.8);
  expect(before.getChannelData(0)[0]).not.toBe(before.getChannelData(1)[0]);
  for (const side of [0, 1]) {
    const after = fx.convolver.buffer.getChannelData(side);
    expect(before.getChannelData(side).every((value, i) => value === after[i])).toBe(true);
  }
});
