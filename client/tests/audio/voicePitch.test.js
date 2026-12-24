import { describe, it, expect, vi } from 'vitest';
import { VoicePitch } from '../../src/lib/audio/instruments/voicePitch';

const setup = () => {
  const offset = { calls: [] };
  for (const name of ['cancelScheduledValues', 'setValueAtTime', 'linearRampToValueAtTime']) {
    offset[name] = (...args) => offset.calls.push([name, ...args]);
  }
  const glide = { offset, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  const context = { createConstantSource: vi.fn(() => glide) };
  const wheel = { connect: vi.fn(), disconnect: vi.fn() };
  return { context, glide, wheel, detune: {} };
};

describe('pitch of a sounding voice', () => {
  it('costs nothing when nothing bends it', () => {
    const { context, detune } = setup();
    new VoicePitch(context, [detune]).note(1, null, undefined);
    expect(context.createConstantSource).not.toHaveBeenCalled();
  });

  it('glides after the drawn note, over the slide', () => {
    const { context, detune, glide } = setup();
    new VoicePitch(context, [detune]).note(2, null, { cents: 700, after: 1, duration: 0.25 });
    expect(glide.connect).toHaveBeenCalledWith(detune);
    expect(glide.offset.calls.slice(-2)).toEqual([['setValueAtTime', 0, 3], ['linearRampToValueAtTime', 700, 3.25]]);
  });

  it('starts the next note of a mono voice at its own pitch', () => {
    const { context, detune, glide } = setup();
    const pitch = new VoicePitch(context, [detune]);
    pitch.note(0, null, { cents: 700, after: 1, duration: 0.25 });
    pitch.note(2, null, undefined);
    expect(glide.offset.calls.slice(-2)).toEqual([['cancelScheduledValues', 2], ['setValueAtTime', 0, 2]]);
    expect(context.createConstantSource).toHaveBeenCalledTimes(1);
  });

  it('follows the wheel of the instrument and lets go of it', () => {
    const { context, detune, wheel } = setup();
    const pitch = new VoicePitch(context, [detune]);
    pitch.note(0, wheel);
    pitch.note(1, wheel);
    expect(wheel.connect).toHaveBeenCalledTimes(1);
    pitch.disconnect();
    expect(wheel.disconnect).toHaveBeenCalledWith(detune);
  });
});
