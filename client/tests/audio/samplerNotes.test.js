import { describe, expect, it, vi } from 'vitest';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { SingleSampleInstrument } from '@/lib/audio/instruments/sample/SingleSampleInstrument';
import { STUDIO_RECORDINGS } from '@/config/studioRecordings';
import { lacksRecordings } from '@/lib/project/missingSounds';
import { InstrumentService } from '@/lib/core/services/InstrumentService';
import { readPatch } from '@/lib/audio/synth/synthPatch';

const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn(), setValueCurveAtTime: vi.fn() });
const node = () => ({ addEventListener: vi.fn(), offset: param(), gain: param(), pan: param(), frequency: param(), Q: param(), playbackRate: param(), detune: param(), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() });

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
/** The same for an instrument with a recording on every octave. */
const keyboard = async (data, notes = [48, 60, 72]) => {
  const sources = [];
  const context = {
    currentTime: 0, sampleRate: 1000, createGain: node, createStereoPanner: node, createBiquadFilter: node, createConstantSource: node,
    createBufferSource: () => { sources.push(node()); return sources.at(-1); },
  };
  const multiSamples = notes.map((midiNote) => ({ url: `${midiNote}.wav`, midiNote }));
  const buffers = new Map(multiSamples.map(({ url }) => [url, { url, duration: 2, sampleRate: 1000, numberOfChannels: 1 }]));
  const instrument = new MultiSampleInstrument({ id: 'm', name: 'Keys', type: 'sample', multiSamples, ...data }, context, buffers);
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

describe('Cut itself', () => {
  for (const [name, open, fade] of [['a one-shot sample', sampler, 0.008], ['a keyboard instrument', keyboard, 0.032]]) {
    it(`ends the note before on any key, also after its note off: ${name}`, async () => {
      const { instrument, sources } = await open({ cutItself: true });
      instrument.noteOn(60, 100, 0);
      if (open === sampler) instrument.noteOff(60, 0.1); // a struck sample rings on after its note
      instrument.noteOn(63, 100, 0.5);
      expect(end(sources[0])).toBeCloseTo(0.5 + fade);
      expect(end(sources[1])).toBeNull();
    });

    it(`keeps notes that start together: ${name}`, async () => {
      const { instrument, sources } = await open({ cutItself: true });
      [60, 64, 67].forEach((note) => instrument.noteOn(note, 100, 0.5));
      expect(sources.map(end)).toEqual([null, null, null]);
      instrument.noteOn(59, 100, 1);
      sources.slice(0, 3).forEach((source) => expect(end(source)).toBeCloseTo(1 + fade));
    });

    it(`gives the same when an export writes the notes out of order: ${name}`, async () => {
      const { instrument, sources } = await open({ cutItself: true });
      instrument.noteOn(63, 100, 0.5);
      instrument.noteOff(63, 0.9);
      instrument.noteOn(60, 100, 0);
      expect(end(sources[1])).toBeCloseTo(0.5 + fade);
      expect(end(sources[0]) ?? Infinity).toBeGreaterThan(0.9);
    });

    it(`leaves chords and long notes alone when it is off: ${name}`, async () => {
      const { instrument, sources } = await open({ cutItself: false });
      [60, 60, 64].forEach((note, i) => instrument.noteOn(note, 100, i * 0.5));
      expect(sources.map(end)).toEqual([null, null, null]);
    });
  }

  it('lets both notes of a loop go when they overlap on one key', async () => {
    const { instrument, sources } = await sampler({ loop: true, cutItself: false });
    instrument.noteOn(60, 100, 0);
    instrument.noteOn(60, 100, 0.4);
    instrument.noteOff(60, 0.5);
    instrument.noteOff(60, 0.7);
    expect(sources.map(end)).toEqual([expect.closeTo(0.552), expect.closeTo(0.752)]);
    expect(instrument.isPlaying).toBe(false);
  });

  it('silences everything on stop, a hit whose note is over included', async () => {
    const { instrument, sources, context } = await sampler({ cutItself: false });
    instrument.noteOn(60, 100, 0);
    instrument.noteOff(60, 0.1);
    instrument.noteOn(62, 100, 0.2);
    context.currentTime = 0.5;
    instrument.stopAll();
    expect(sources.map(end)).toEqual([expect.closeTo(0.51), expect.closeTo(0.51)]);
    expect(instrument.activeSources.size).toBe(0);
  });
});

describe('a recording that could not be loaded', () => {
  it('leaves its keys to the nearest one that was, at the right pitch', async () => {
    const { instrument } = await keyboard({});
    expect(lacksRecordings(instrument)).toBe(false);
    instrument.sampleBuffers.delete('60.wav');
    instrument.sampleMap = instrument._buildSampleMap();
    expect(lacksRecordings(instrument)).toBe(true);
    const played = [56, 60, 64].map((note) => instrument._getSampleMapping(note, 100));
    expect(played.map(({ url, pitchShift }) => [url, pitchShift])).toEqual([['48.wav', 8], ['48.wav', 12], ['72.wav', -8]]);
  });

  it('stays with the same touch, and with the takes that are there', () => {
    const samples = STUDIO_RECORDINGS['electric-guitar'];
    const lost = ['E4_v2_1', 'E4_v2_2', 'A2_v1_1'];
    const sampleBuffers = new Map(samples.filter(({ url }) => !lost.some((x) => url.includes(x))).map(({ url }) => [url, { url }]));
    const guitar = Object.assign(Object.create(MultiSampleInstrument.prototype), { data: {}, roundRobinCounters: new Map(), multiSamples: samples, sampleBuffers });
    guitar.sampleMap = guitar._buildSampleMap();
    const file = (note, velocity) => guitar._getSampleMapping(note, velocity).url.split('/').pop();
    expect(file(64, 110)).toBe('G4_v1_1.flac'); // recorded at one strength for every touch
    expect(file(64, 60)).toBe('E4_v1_1.flac');
    expect([file(45, 60), file(45, 60)]).toEqual(['A2_v1_2.flac', 'A2_v1_2.flac']);
  });

  it('plays the high keys of a lead on a thicker string, harder and at the right pitch', () => {
    const samples = STUDIO_RECORDINGS['electric-guitar'];
    const build = (data) => {
      const guitar = Object.assign(Object.create(MultiSampleInstrument.prototype), { data, multiSamples: samples, sampleBuffers: new Map(samples.map(({ url }) => [url, { url }])) });
      const map = guitar._buildSampleMap();
      return (note, velocity = 110) => map.get(note).get(velocity);
    };
    const plain = build({}), lead = build({ thickString: { from: 75, note: 64, gain: 6, tone: -12 } });
    expect(lead(74)).toEqual(plain(74));
    expect(plain(76).baseName).not.toBe('E4');
    for (const note of [75, 81, 88]) {
      const high = lead(note);
      expect(high.takes.map(({ url }) => url)).toEqual(plain(64).takes.map(({ url }) => url));
      expect(high.takes.map(({ tone }) => tone)).toEqual([-12, -12]);
      expect(high.pitchShift - plain(64).pitchShift).toBeCloseTo(note - 64, 6);
      expect(high.takes.map(({ gain }, i) => 20 * Math.log10(gain / plain(64).takes[i].gain))).toEqual([expect.closeTo(6), expect.closeTo(6)]);
    }
    expect(lead(81, 60).url).toContain('E4_v1');
    expect(build({ thickString: { from: 75, note: 1, gain: 6 } })(81)).toEqual(plain(81)); // that string was not recorded
  });
});

it('keeps a muted instrument silent while its dials move, and comes back at the new volume', async () => {
  const { instrument, context } = await keyboard({ gain: 1 });
  const { gain } = instrument.masterGain;
  gain.value = 0.8;
  [gain.setValueAtTime, gain.setTargetAtTime].forEach((set) => set.mockImplementation((value) => { gain.value = value; }));
  const service = new InstrumentService({ audioContext: context });
  service.instruments.set('m', instrument);
  service.setInstrumentMute('m', true);
  expect(gain.value).toBe(0);
  instrument.updateParameters(readPatch('sample', { ...instrument.data, filterCutoff: 9000, gain: 0.5 }));
  expect(gain.value).toBe(0);
  service.setInstrumentMute('m', false);
  expect(gain.value).toBeCloseTo(0.4);
});

describe('letting go of a key', () => {
  const fades = async (data) => {
    const { instrument, context } = await keyboard({ envelopeEnabled: true, attack: 0, decay: 0, sustain: 100, release: 400, ...data });
    instrument.noteOn(60, 100, 1);
    const { gain } = [...instrument.voicePool.activeVoices.get(60)][0].envelopeGain;
    gain.linearRampToValueAtTime.mockClear();
    gain.exponentialRampToValueAtTime = vi.fn();
    instrument.noteOff(60, 2);
    expect(context.currentTime).toBe(0);
    return { straight: gain.linearRampToValueAtTime.mock.calls, curved: gain.exponentialRampToValueAtTime.mock.calls };
  };

  it('dies away like a string where the sound asks for it', async () => {
    const { straight, curved } = await fades({ releaseShape: 'natural' });
    expect(curved).toEqual([[0.001, expect.closeTo(2.4)]]);
    expect(straight).toEqual([[0, expect.closeTo(2.402)]]);
  });

  it('fades in a straight line everywhere else, as it always did', async () => {
    expect(await fades({})).toEqual({ straight: [[0, expect.closeTo(2.4)]], curved: [] });
  });
});

describe('a channel that was silenced', () => {
  const service = (instrument, context) => { const s = new InstrumentService({ audioContext: context }); s.instruments = new Map([['s', instrument]]); return s; };

  it('comes back as loud as it was, also when the project was opened with it silent', async () => {
    const { instrument, context } = await sampler({ gain: 1 }), { gain } = instrument.masterGain, s = service(instrument, context);
    s.setInstrumentMute('s', true); // nothing has played yet, so nothing scheduled has happened yet either
    expect(gain.setTargetAtTime.mock.calls.at(-1)[0]).toBe(0);
    s.setInstrumentMute('s', false);
    expect(gain.setTargetAtTime.mock.calls.at(-1)[0]).toBe(0.8);
  });

  it('is left alone when it never was silent', async () => {
    const { instrument, context } = await sampler({ gain: 1 }), { gain } = instrument.masterGain;
    service(instrument, context).setInstrumentMute('s', false);
    expect(gain.setTargetAtTime).not.toHaveBeenCalled();
  });
});

describe('a lead', () => {
  it('starts a slid note behind its pick, and leaves other channels as they were', async () => {
    const play = async (data) => {
      const { instrument, sources } = await keyboard(data);
      instrument.noteOn(60, 100, 1);
      instrument.noteOff(60, 1.5);
      instrument.noteOn(62, 100, 1.5);
      return sources.map((source) => source.start.mock.calls[0][1] ?? 0);
    };
    const [picked, slid] = await play({ vibrato: 18, legato: true });
    expect(picked).toBe(0);
    expect(slid).toBeGreaterThan(0.09);
    expect(await play({})).toEqual([0, 0]);
  });

  it('darkens only the keys on the thicker string', async () => {
    const { instrument } = await keyboard({ thickString: { from: 70, note: 60, gain: 6, tone: -9 } });
    const shelf = (note) => {
      instrument.noteOn(note, 100, 1);
      const { touchFilter } = [...instrument.voicePool.activeVoices.get(note)][0];
      return touchFilter.gain.setValueAtTime.mock.calls.at(-1)[0];
    };
    expect([shelf(69), shelf(72), shelf(60)]).toEqual([0, -9, 0]);
  });
});
