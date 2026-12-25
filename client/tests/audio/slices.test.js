import { describe, expect, it, vi } from 'vitest';
import { SingleSampleInstrument } from '@/lib/audio/instruments/sample/SingleSampleInstrument';
import { cleanSlices, detectSlices, keyName, noteOfSlice, sliceAt, sliceNotes, sliceWindows } from '@/lib/audio/instruments/sample/slices';
import { pickPatch, readPatch } from '@/lib/audio/synth/synthPatch';

const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn() });
const node = () => ({ gain: param(), pan: param(), frequency: param(), Q: param(), playbackRate: param(), detune: param(), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() });

const sampler = async (data) => {
  const sources = [];
  const context = {
    currentTime: 0, sampleRate: 1000, createGain: node, createStereoPanner: node, createBiquadFilter: node,
    createBufferSource: () => { sources.push(node()); return sources.at(-1); },
    createBuffer: (channels, length, sampleRate) => ({ numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length) }),
  };
  const instrument = new SingleSampleInstrument({ id: 's', name: 'Break', type: 'sample', ...data }, context, context.createBuffer(1, 2000, 1000));
  await instrument.initialize();
  return { instrument, sources };
};
const rate = (source) => source.playbackRate.setValueAtTime.mock.calls[0][0];

describe('playing a cut sample', () => {
  it('puts one slice on each key from C4 up, all at the recorded pitch', async () => {
    const { instrument, sources } = await sampler({ slices: [0.25, 0.5] });
    [60, 61, 62].forEach((note, i) => instrument.noteOn(note, 100, i));
    expect(sources.map((s) => s.start.mock.calls[0])).toEqual([[0, 0, 0.5], [1, 0.5, 0.5], [2, 1, 1]]);
    expect(sources.map(rate)).toEqual([1, 1, 1]);
  });

  it('is silent on keys without a slice', async () => {
    const { instrument, sources } = await sampler({ slices: [0.5] });
    instrument.noteOn(59, 100, 0);
    instrument.noteOn(62, 100, 0);
    expect(sources).toHaveLength(0);
  });

  it('lets the next slice cut the one before, but not one that starts with it', async () => {
    const { instrument, sources } = await sampler({ slices: [0.25, 0.5] });
    instrument.noteOn(60, 100, 1);
    instrument.noteOn(61, 100, 1);
    expect(sources[0].stop).not.toHaveBeenCalled();
    instrument.noteOn(62, 100, 1.2);
    expect(sources[0].stop.mock.calls[0][0]).toBeCloseTo(1.208);
    expect(sources[1].stop.mock.calls[0][0]).toBeCloseTo(1.208);
  });

  it('lets slices ring together when Cut Itself is off', async () => {
    const { instrument, sources } = await sampler({ slices: [0.5], cutItself: false });
    instrument.noteOn(60, 100, 0);
    instrument.noteOn(61, 100, 0.1);
    expect(sources[0].stop).not.toHaveBeenCalled();
  });

  it('stays inside the playback window and mirrors with a reversed sample', async () => {
    const trimmed = await sampler({ sampleStart: 0.1, sampleEnd: 0.6, slices: [0.05, 0.35, 0.9] });
    trimmed.instrument.noteOn(61, 100, 0);
    const [, from, length] = trimmed.sources[0].start.mock.calls[0];
    expect(from).toBeCloseTo(0.7);
    expect(length).toBeCloseTo(0.5);
    const reversed = await sampler({ reverse: true, slices: [0.25] });
    reversed.instrument.noteOn(60, 100, 0);
    expect(reversed.sources[0].start.mock.calls[0]).toEqual([0, 1.5, 0.5]);
  });

  it('plays the whole sample as before once the cuts are gone', async () => {
    const { instrument, sources } = await sampler({ slices: [0.5] });
    instrument.updateParameters({ slices: [] });
    instrument.noteOn(72, 100, 1);
    expect(sources.map((s) => s.start.mock.calls[0])).toEqual([[1, 0]]);
    expect(rate(sources[0])).toBe(2);
  });
});

describe('cut points', () => {
  it('sorts them and drops doubles, edges and nonsense', () => {
    expect(cleanSlices([0.7, 0.2, 0.2001, 0, 1, NaN, 2], 2)).toEqual([0.2, 0.7]);
    expect(cleanSlices(undefined, 2)).toEqual([]);
  });

  it('knows which slice a place belongs to and which key plays it', () => {
    expect(sliceWindows({ slices: [0.5] })).toEqual([{ start: 0, end: 0.5 }, { start: 0.5, end: 1 }]);
    expect(sliceWindows({ slices: [] })).toEqual([]);
    expect(sliceAt({ slices: [0.25, 0.5] }, 0.3)).toBe(1);
    expect(noteOfSlice(1)).toBe(61);
  });

  it('writes the pieces as notes in the order they are heard, fitted to whole bars', () => {
    // Two bars at 90 bpm in a song at 85
    const loop = { slices: [0.25, 0.5] };
    const { notes, steps } = sliceNotes(loop, (8 * 60) / 90, 85);
    expect(steps).toBe(32);
    expect(notes.map((n) => [n.pitch, n.startTime, n.length])).toEqual([[60, 0, 8], [61, 8, 8], [62, 16, 16]]);
    expect(sliceNotes({ ...loop, reverse: true }, 5.3, 85).notes.map((n) => [n.pitch, n.startTime])).toEqual([[62, 0], [61, 16], [60, 24]]);
    // A long recording is not a loop: it keeps its own timing
    expect(sliceNotes(loop, 60, 120).steps).toBe(480);
    expect(keyName(61)).toBe('C#4');
  });

  it('is saved with the project and starts empty', () => {
    expect(pickPatch('sample', { slices: [0.5] })).toEqual({ slices: [0.5] });
    expect(readPatch('sample', {}).slices).toEqual([]);
  });
});

describe('finding the hits', () => {
  const hits = (times, seconds, sampleRate = 44100) => {
    const x = new Float32Array(seconds * sampleRate);
    let seed = 1;
    const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
    for (let i = 0; i < x.length; i++) x[i] = noise() * 0.002;
    times.forEach((t, k) => {
      const level = k % 2 ? 0.35 : 0.9;
      for (let i = 0; i < sampleRate * 0.15; i++) x[Math.round(t * sampleRate) + i] += level * Math.exp(-i / (sampleRate * 0.03)) * (k % 2 ? noise() : Math.sin((i / sampleRate) * 2 * Math.PI * 70));
    });
    return { numberOfChannels: 1, length: x.length, sampleRate, duration: seconds, getChannelData: () => x };
  };

  it('cuts right before every hit, loud or soft', () => {
    const times = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75];
    const found = detectSlices(hits([0, ...times], 2)).map((p) => p * 2);
    expect(found).toHaveLength(times.length);
    found.forEach((t, i) => { expect(t).toBeLessThanOrEqual(times[i] + 0.002); expect(t).toBeGreaterThan(times[i] - 0.015); });
  });

  it('finds nothing in silence or in one steady sound', () => {
    const buffer = (make) => { const x = Float32Array.from({ length: 88200 }, make); return { numberOfChannels: 1, length: x.length, sampleRate: 44100, duration: 2, getChannelData: () => x }; };
    expect(detectSlices(buffer(() => 0))).toEqual([]);
    expect(detectSlices(buffer((_, i) => 0.5 * Math.sin((i / 44100) * 2 * Math.PI * 220)))).toEqual([]);
  });
});
