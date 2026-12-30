import { describe, expect, it } from 'vitest';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { novaStartTime } from '@/lib/audio/synth/novaTime';
import { DRIVE_DELAY } from '@/lib/audio/synth/novaDrive';
import { fakeContext } from './fakeAudio';

describe('Nova attacks on the audio clock', () => {
  it.each([44100, 48000, 96000])('keeps integral starts on the intended frame at %i Hz', rate => {
    for (const frame of [0, 896, 120304, 166688, 3600 * rate + 128]) {
      const time = frame / rate;
      for (const t of [time, time + time * Number.EPSILON, time - time * Number.EPSILON]) {
        const start = novaStartTime(t, rate);
        expect(Math.ceil(start * rate)).toBe(frame);
        expect(novaStartTime(start, rate)).toBe(start);
      }
    }
    // Preserve intentional fractional timing, including notes on a tempo curve.
    for (const frame of [0.25, 896.5, 120304.0001, 3600 * rate + 127.99]) {
      expect(novaStartTime(frame / rate, rate)).toBe(frame / rate);
    }
  });

  it.each(['Neon Poly Keys', 'Velvet Reed Keys'])('starts every layer together for %s', async presetName => {
    const context = Object.assign(fakeContext(), { sampleRate: 48000 });
    const synth = new ZenithSynthInstrument({ id: 'probe', type: 'zenith', presetName, voicing: 1 }, context);
    await synth.initialize();
    synth.startSongAt(896 / context.sampleRate);
    expect(Math.ceil(synth.effects.chorusLfo.started * context.sampleRate)).toBe(896);

    // Different song origins can round the note or the delayed hammer/click above a frame.
    for (const [note, frame, time] of [[60, 166688, 3.472666666666667], [64, 120304, 120304 / 48000], [67, 150304, 150304 / 48000]]) {
      const before = context.made.length;
      synth.noteOn(note, 90, time);
      const nodes = context.made.slice(before).filter(node => node.started !== null);
      expect(nodes.some(node => node.kind === 'Oscillator')).toBe(true);
      expect(nodes.some(node => node.kind === 'BufferSource')).toBe(true);
      for (const node of nodes) {
        const delay = node.kind === 'BufferSource' ? DRIVE_DELAY : 0;
        expect(Math.ceil(node.started * context.sampleRate)).toBe(frame + delay);
      }
    }
    synth.dispose();
  });
});
