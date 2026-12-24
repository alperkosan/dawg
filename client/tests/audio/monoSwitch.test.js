import { afterEach, expect, it, vi } from 'vitest';
import { MixerInsert } from '@/lib/core/MixerInsert';

afterEach(() => vi.restoreAllMocks());

it('mono goes on and off the way a browser\'s panner allows', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let mode = 'clamped-max';
  const panNode = {
    channelCount: 2,
    get channelCountMode() { return mode; },
    set channelCountMode(value) { // a StereoPannerNode refuses "max"
      if (value === 'max') throw new Error('NotSupportedError');
      mode = value;
    },
  };
  const insert = Object.assign(Object.create(MixerInsert.prototype), { insertId: 'x', panNode });
  insert.setMono(true);
  expect([panNode.channelCount, mode]).toEqual([1, 'explicit']);
  insert.setMono(false);
  expect([panNode.channelCount, mode]).toEqual([2, 'clamped-max']);
  expect(warn).not.toHaveBeenCalled();
});
