import { describe, expect, it, vi } from 'vitest';
import { SingleSampleInstrument } from '@/lib/audio/instruments/sample/SingleSampleInstrument';
import { readPatch } from '@/lib/audio/synth/synthPatch';

const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn() });
const node = () => ({ gain: param(), pan: param(), frequency: param(), Q: param(), playbackRate: param(), detune: param(), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() });

/** A sampler with two seconds of sound; `sources` are the notes in the order they were asked for. */
const sampler = async (data) => {
  const sources = [];
  const context = {
    currentTime: 0, sampleRate: 1000, createGain: node, createStereoPanner: node, createBiquadFilter: node,
    createBufferSource: () => { sources.push(node()); return sources.at(-1); },
    createBuffer: (channels, length, sampleRate) => ({ numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length) }),
  };
  const instrument = new SingleSampleInstrument({ id: 's', name: 'Kick', type: 'sample', ...data }, context, context.createBuffer(1, 2000, 1000));
  await instrument.initialize();
  return { instrument, sources, context };
};
/** When a note stops, or null when it rings out. */
const end = (source) => source.stop.mock.calls.at(-1)?.[0] ?? null;

describe('the settings of a one-shot sample', () => {
  it('ends the sound at the End line, also backwards', async () => {
    const { instrument, sources } = await sampler({ sampleEnd: 0.25 });
    instrument.noteOn(60, 100, 1);
    expect(sources[0].start.mock.calls[0]).toEqual([1, 0, 0.5]);
    const reversed = await sampler({ reverse: true, sampleStart: 0.25 });
    reversed.instrument.noteOn(60, 100, 1);
    expect(reversed.sources[0].start.mock.calls[0]).toEqual([1, 0, 1.5]);
  });

  it('leaves the untrimmed sample and a loop alone', async () => {
    const whole = await sampler({ sampleStart: 0, sampleEnd: 1 });
    whole.instrument.noteOn(60, 100, 1);
    const loop = await sampler({ sampleEnd: 0.25, loop: true });
    loop.instrument.noteOn(60, 100, 1);
    expect([whole, loop].map(({ sources }) => sources[0].start.mock.calls[0])).toEqual([[1, 0], [1, 0]]);
    expect(loop.sources[0].loopEnd).toBeCloseTo(0.5);
  });

  it('rings out after a short note once a dial was touched, while Envelope is off', async () => {
    const { instrument, sources } = await sampler(readPatch('sample', { url: 'kick.wav', gain: 0.9 }));
    instrument.noteOn(60, 100, 0);
    instrument.noteOff(60, 0.1);
    expect(end(sources[0])).toBeNull();
    expect(instrument.hasReleaseSustain()).toBe(false);
  });

  it('follows the Envelope switch', async () => {
    const shape = { attack: 100, decay: 0, sustain: 100, release: 300 };
    const played = async (envelopeEnabled) => {
      const { instrument, sources } = await sampler({ ...shape, envelopeEnabled });
      instrument.noteOn(60, 100, 0);
      instrument.noteOff(60, 0.1);
      return end(sources[0]);
    };
    expect(await played(false)).toBeNull();
    expect(await played(true)).toBeCloseTo(0.402);
    expect(await played(undefined)).toBeCloseTo(0.402); // data from before the switch
  });

  it('lets a loop go after the note, with or without an envelope', async () => {
    const { instrument, sources } = await sampler({ loop: true, envelopeEnabled: false, release: 900 });
    instrument.noteOn(60, 100, 0);
    instrument.noteOff(60, 0.5);
    expect(end(sources[0])).toBeCloseTo(0.552);
  });
});
