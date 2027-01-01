import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ZenithSynth } from '@/lib/audio/synth/ZenithSynth';
import { VASynth } from '@/lib/audio/synth/VASynth';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { VASynthInstrument } from '@/lib/audio/instruments/synth/VASynthInstrument';
import { SchedulerService } from '@/lib/core/services/SchedulerService';
import { fakeContext, madeOf } from './fakeAudio';

const osc = (more) => ({ enabled: true, waveform: 'sine', level: 0.5, unisonVoices: 1, ...more });
const off = { enabled: false };
const env = (more) => ({ attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.2, velocitySensitivity: 0, ...more });
const sound = (more) => ({
  oscillators: [osc(), off, off, off],
  filter: { type: 'lowpass', cutoff: 1000, resonance: 1, envelopeAmount: 0, keyTracking: 0, drive: 0 },
  filterEnvelope: env(), amplitudeEnvelope: env(), fm: { enabled: false }, transient: { enabled: false }, modulation: [],
  lfo: { frequency: 0, depth: 0 }, voiceMode: 'mono', portamento: 0, legato: false, ...more,
});
const voice = (Synth, context, more) => {
  const synth = new Synth(context);
  synth.loadPreset(sound(more));
  return synth;
};

// jsdom has no offline context to compare with
beforeAll(() => vi.stubGlobal('OfflineAudioContext', class {}));
afterAll(() => vi.unstubAllGlobals());

const SYNTHS = [['Nova', ZenithSynthInstrument, 'zenith'], ['Volt', VASynthInstrument, 'vasynth']];
const play = async (Instrument, type, more) => {
  const context = fakeContext();
  const instrument = new Instrument({ id: 'x', name: 'x', type, preset: sound({ effects: {}, masterVolume: 0.7, ...more }) }, context);
  await instrument.initialize();
  const pitch = () => Math.round(69 + 12 * Math.log2(instrument.voices.get('mono').oscillators[0].frequency.now / 440));
  const tones = (time) => madeOf(context, 'Oscillator').filter((node) => node.started === time);
  return { context, instrument, pitch, tones, voice: () => instrument.voices.get('mono') };
};
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

describe('the first samples of a note', () => {
  it.each([
    ['Nova', ZenithSynth, {}],
    ['Nova with FM', ZenithSynth, { fm: { enabled: true, depth: 1, ratio: 2 } }],
    ['Nova unison', ZenithSynth, { oscillators: [osc({ unisonVoices: 3 }), off, off, off] }],
    ['Volt', VASynth, {}],
  ])('%s starts at its own pitch, not at the 440 Hz of a new oscillator', (_, Synth, more) => {
    const context = fakeContext();
    voice(Synth, context, more).noteOn(29, 100, 0.5);
    const tones = madeOf(context, 'Oscillator').filter((node) => node.started === 0.5);
    expect(tones.length).toBeGreaterThan(0);
    for (const { frequency } of tones) {
      expect(frequency.events[0]).toEqual(['value', frequency.now]);
      expect(frequency.now).not.toBe(440);
    }
  });
});

describe.each(SYNTHS)('a mono %s sound', (_, Instrument, type) => {
  const stack = { oscillators: [osc({ waveform: 'warm_saw', unisonVoices: 3 }), off, off, off] };

  // Every note is planned before the first sample is made, as in an export
  it('hits the same way with every note after a rest, and with one that follows on', async () => {
    const { context, instrument, tones } = await play(Instrument, type, stack);
    for (const time of [0.5, 1, 1.25]) {
      instrument.noteOn(36, 100, time);
      instrument.noteOff(36, time + 0.25);
    }
    const hit = (time) => tones(time).map(({ frequency, detune }) => [frequency.now, detune.now]);
    expect(hit(0.5)).toHaveLength(3);
    expect(hit(1)).toEqual(hit(0.5));
    expect(hit(1.25)).toEqual(hit(0.5));
    // None of them is silenced by the ones planned after it
    for (const tone of [...tones(0.5), ...tones(1), ...tones(1.25)]) expect(tone.outputs.size).toBe(1);
    expect(madeOf(context, 'Oscillator').filter((node) => node.started && node.stopped === null)).toEqual([]);
  });

  it('ends the note before within the attack, at the moment of the new one', async () => {
    const { instrument, voice, tones, context } = await play(Instrument, type);
    instrument.noteOn(36, 100, 0.1);
    const before = voice();
    instrument.noteOff(36, 0.4);
    instrument.noteOn(36, 100, 0.45);
    expect(before.masterGain.gain.events.slice(-2)).toEqual([['set', 0.7, 0.45], ['line', 0, 0.46]]);
    expect(tones(0.1)[0].stopped).toBe(0.46);
    expect(instrument._releasingVoices.has(before)).toBe(true);
    madeOf(context, 'ConstantSource').at(-1).onended();
    expect(instrument._releasingVoices.size).toBe(0);
    expect(tones(0.1)[0].outputs.size).toBe(0);
  });

  it('does not wake a note that has long rung out', async () => {
    const { instrument, tones } = await play(Instrument, type);
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOff(36, 0.4);
    instrument.noteOn(36, 100, 9);
    expect(tones(0.1)[0].stopped).toBeCloseTo(0.7);
  });

  it('is silent at once on stop, the voice on its way out included', async () => {
    const { instrument, tones } = await play(Instrument, type);
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOff(36, 0.4);
    instrument.noteOn(36, 100, 0.4);
    instrument.stopAll();
    for (const tone of [...tones(0.1), ...tones(0.4)]) expect(tone.outputs.size).toBe(0);
  });

  it('glides from the note before, held or not', async () => {
    const { instrument, tones } = await play(Instrument, type, { ...stack, portamento: 0.1 });
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOff(36, 0.4);
    instrument.noteOn(39, 100, 0.5);
    for (const { frequency } of tones(0.5)) {
      expect(frequency.events[0]).toEqual(['value', hz(36)]);
      expect(frequency.events.at(-1)).toEqual(['curve', hz(39), 0.6]);
    }
    instrument.noteOn(43, 100, 0.8);
    expect(tones(0.8)).toEqual([]);
    for (const { frequency } of tones(0.5)) expect(frequency.events.at(-1)).toEqual(['curve', hz(43), 0.9]);
  });

  it.each([[2, 'only between notes that overlap'], [1, 'from every note, as it was in saved projects']])('with Legato on and voicing %i glides %s', async (voicing) => {
    const { instrument, tones } = await play(Instrument, type, { ...stack, portamento: 0.1, legato: true, voicing });
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOff(36, 0.4);
    instrument.noteOn(39, 100, 0.4); // touches the one before
    const from = voicing === 1 ? 36 : 39;
    for (const { frequency } of tones(0.4)) expect(frequency.events[0]).toEqual(['value', hz(from)]);
    instrument.noteOn(43, 100, 0.8); // while 39 is down
    for (const { frequency } of tones(0.4)) expect(frequency.events.at(-1)).toEqual(['curve', hz(43), 0.9]);
    instrument.noteOff(43, 1); // and back to it
    for (const { frequency } of tones(0.4)) expect(frequency.events.at(-1)).toEqual(['curve', hz(39), 1.1]);
  });
});

describe('a mono Volt voice', () => {
  it('never closes its filter completely, which would click', () => {
    const synth = voice(VASynth, fakeContext());
    synth.noteOn(36, 127, 0.1);
    synth.noteOff(0.4);
    expect(synth.filter.frequency.events.at(-1)[1]).toBeGreaterThan(0);
  });

  it('takes a new waveform with the next note', () => {
    const context = fakeContext();
    const synth = voice(VASynth, context);
    synth.noteOn(36, 100, 0.1);
    synth.noteOff(0.4);
    synth.setOscillator(0, { waveform: 'square' });
    synth.noteOn(36, 100, 0.5);
    expect(madeOf(context, 'Oscillator').filter((node) => node.outputs.size && node.started === 0.5)).toMatchObject([{ type: 'square' }]);
  });
});

describe('a Nova mono voice, note after note', () => {
  const detuned = (param) => param.events.filter(([kind]) => kind === 'target').at(-1)[1];

  it('strikes together with the rest of the note, which the drive holds back', () => {
    for (const [drive, wait] of [[0, 0], [0.3, 128 / 44100]]) {
      const context = fakeContext();
      const voice = new ZenithSynth(context);
      voice.loadPreset({ oscillators: [{ enabled: true, waveform: 'sine', level: 1 }], filter: { cutoff: 900, drive }, transient: { enabled: true, level: 0.5 } });
      voice.noteOn(36, 100, 1);
      expect(madeOf(context, 'BufferSource')[0].started).toBeCloseTo(1 + wait, 9);
    }
  });

  it('strikes every note, not only the first one', async () => {
    const { context, instrument } = await play(ZenithSynthInstrument, 'zenith', { transient: { enabled: true, type: 'hammer', level: 0.5, decay: 0.02 } });
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOff(36, 0.4);
    instrument.noteOn(36, 100, 0.5);
    instrument.noteOn(39, 100, 0.6);
    expect(madeOf(context, 'BufferSource').map((node) => node.started)).toEqual([0.1, 0.5, 0.6]);
  });

  const tracked = { filter: { type: 'lowpass', cutoff: 1000, resonance: 1, envelopeAmount: 0, keyTracking: 1, drive: 0 } };
  it('opens the filter with the key on every note', () => {
    const synth = voice(ZenithSynth, fakeContext(), tracked);
    synth.noteOn(60, 127, 0.1);
    synth.noteOn(72, 127, 0.5);
    expect(synth.filter.frequency.now).toBeCloseTo(1500);
  });

  it('follows the key without a new envelope when played legato', () => {
    const synth = voice(ZenithSynth, fakeContext(), { ...tracked, legato: true });
    synth.noteOn(60, 127, 0.1);
    synth.noteOn(72, 127, 0.5);
    expect(synth.filter.frequency.events.filter(([, , time]) => time > 0.5)).toEqual([]);
    expect(detuned(synth.filter.detune)).toBeCloseTo(1200 * Math.log2(1.5));
  });
});

describe('keys held on a mono sound', () => {
  it.each(SYNTHS)('%s goes back to the key that is still down', async (_, Instrument, type) => {
    const { instrument, pitch, voice } = await play(Instrument, type);
    instrument.noteOn(48, 90, 0.1);
    instrument.noteOn(60, 90, 0.5);
    instrument.noteOff(60, 0.8);
    expect(pitch()).toBe(48);
    expect(voice().isPlaying).toBe(true);
    instrument.noteOff(48, 1);
    expect(voice().isPlaying).toBe(false);
  });

  it('stays where it is when another key than the sounding one is let go', async () => {
    const { instrument, pitch } = await play(ZenithSynthInstrument, 'zenith');
    instrument.noteOn(48, 90, 0.1);
    instrument.noteOn(60, 90, 0.5);
    instrument.noteOff(48, 0.6);
    expect(pitch()).toBe(60);
  });

  // Steps of 0.1 s; a note reaches a tenth of a step into the next one
  describe.each(SYNTHS)('%s, the same key written twice', (_, Instrument, type) => {
    const sounds = (voice) => voice().isPlaying;

    it.each([['legato', { legato: true, portamento: 0.06 }], ['mono', {}]])('%s: the end of the first note leaves the second one sounding', async (_, more) => {
      const { instrument, pitch, voice } = await play(Instrument, type, more);
      instrument.noteOn(36, 100, 0.1);
      instrument.noteOn(36, 100, 0.2);
      instrument.noteOff(36, 0.21);
      expect([sounds(voice), pitch()]).toEqual([true, 36]);
      instrument.noteOff(36, 0.3);
      expect(sounds(voice)).toBe(false);
      expect(instrument.activeNotes.size).toBe(0);
    });

    it('sounds on when a slide comes back to a key whose first note has not ended', async () => {
      const { instrument, pitch, voice } = await play(Instrument, type, { legato: true, portamento: 0.06 });
      instrument.noteOn(36, 100, 0.1);
      instrument.noteOn(38, 100, 0.15);
      instrument.noteOn(36, 100, 0.2);
      instrument.noteOff(36, 0.21);
      instrument.noteOff(38, 0.22);
      expect([sounds(voice), pitch()]).toEqual([true, 36]);
      instrument.noteOff(36, 0.4);
      expect(sounds(voice)).toBe(false);
    });

    // Going back plays the key again, which is not a second press
    it('lets go after the voice went back to a key, however often', async () => {
      const { instrument, pitch, voice } = await play(Instrument, type);
      instrument.noteOn(36, 100, 0.1);
      instrument.noteOn(36, 100, 0.2);
      for (const time of [0.3, 0.5, 0.7]) {
        instrument.noteOn(43, 100, time);
        instrument.noteOff(43, time + 0.1);
        expect([sounds(voice), pitch()]).toEqual([true, 36]);
      }
      instrument.noteOff(36, 0.9);
      expect(sounds(voice)).toBe(true);
      instrument.noteOff(36, 1);
      expect(sounds(voice)).toBe(false);
      expect(instrument.activeNotes.size).toBe(0);
    });

    it('takes an end too many without holding or cutting what comes next', async () => {
      const { instrument, voice } = await play(Instrument, type);
      instrument.noteOn(36, 100, 0.1);
      for (const time of [0.2, 0.25, 0.3]) instrument.noteOff(36, time);
      expect(sounds(voice)).toBe(false);
      instrument.noteOn(36, 100, 0.4);
      expect(sounds(voice)).toBe(true);
      instrument.noteOff(36, 0.5);
      expect(sounds(voice)).toBe(false);
    });

    it('ends with its last note in the studio too, and at once when the song jumps', async () => {
      for (const jumps of [false, true]) {
        const { context, instrument, voice } = await play(Instrument, type);
        const scheduler = new SchedulerService({ audioContext: context, instruments: new Map([['x', instrument]]), transport: {} });
        const until = (time) => { for (; context.currentTime < time; context.currentTime += 0.025) scheduler._tick(0.025); };
        scheduler.scheduleNote('x', { id: 'a', pitch: 36, velocity: 100 }, 1, 0.11);
        scheduler.scheduleNote('x', { id: 'b', pitch: 36, velocity: 100 }, 1.1, 0.3);
        until(1.3);
        expect(sounds(voice)).toBe(true);
        if (jumps) scheduler.cancelAll(true, true);
        else until(1.45);
        expect(sounds(voice)).toBe(false);
        expect(instrument.activeNotes.size).toBe(0);
      }
    });

    it.each(['stopAll', 'allNotesOff', 'noteOff'])('remembers nothing of a key pressed twice after %s()', async (silence) => {
      const { instrument, voice } = await play(Instrument, type);
      instrument.noteOn(36, 100, 0.1);
      instrument.noteOn(36, 100, 0.2);
      instrument[silence]();
      expect(Boolean(voice()?.isPlaying)).toBe(false);
      expect(instrument.activeNotes.size).toBe(0);
      instrument.noteOff(36, 0.25); // an end that was on its way
      instrument.noteOn(36, 100, 0.4);
      instrument.noteOff(36, 0.5);
      expect(sounds(voice)).toBe(false);
    });
  });
});

describe.each(SYNTHS)('a poly %s, notes of one pitch that overlap', (_, Instrument, type) => {
  const poly = (more) => play(Instrument, type, { voiceMode: 'poly', ...more });
  const sounding = (context) => madeOf(context, 'Oscillator').filter((node) => node.started > 0 && node.stopped === null).map((node) => node.started);
  afterEach(() => vi.useRealTimers());

  // [start, end], as a list of ons and offs in the order they sound
  it.each([
    ['one reaches into the next', [[0.1, 0.21], [0.2, 0.3]]],
    ['three in a chain', [[0.1, 0.21], [0.2, 0.31], [0.3, 0.4]]],
    ['a short one inside a long one', [[0.1, 0.9], [0.3, 0.4]]],
    ['two at once', [[0.1, 0.3], [0.1, 0.5]]],
    ['one after the other', [[0.1, 0.2], [0.2, 0.3]]],
  ])('end in the studio when they do in an export: %s', async (_, notes) => {
    const ends = async (exported) => {
      const { context, instrument } = await poly();
      instrument._isOfflineContext = () => exported;
      notes.flatMap(([on, off]) => [[on, 1], [off, 0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
        .forEach(([time, on]) => (on ? instrument.noteOn(36, 100, time) : instrument.noteOff(36, time)));
      return madeOf(context, 'Oscillator').filter((node) => node.started > 0).map((node) => [node.started, node.stopped]);
    };
    const studio = await ends(false);
    expect(studio).toHaveLength(notes.length);
    expect(studio).toEqual(await ends(true));
  });

  it('leave the second one sounding when the first one ends, and nothing after both', async () => {
    vi.useFakeTimers();
    const { context, instrument } = await poly();
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOn(36, 100, 0.2);
    instrument.noteOff(36, 0.21);
    vi.advanceTimersByTime(3000); // the first one is taken out of the graph
    expect(sounding(context)).toEqual([0.2]);
    expect(instrument.isPlaying).toBe(true);
    expect([...instrument.voices.values()].map((voice) => voice.isPlaying)).toEqual([true]);
    instrument.noteOff(36, 0.3);
    vi.advanceTimersByTime(3000);
    expect(sounding(context)).toEqual([]);
    expect([instrument.voices.size, instrument.activeNotes.size, instrument._releasingVoices.size, instrument.isPlaying]).toEqual([0, 0, 0, false]);
  });

  it.each(['stopAll', 'allNotesOff', 'noteOff'])('are all silenced by %s(), and the next note ends as it should', async (silence) => {
    vi.useFakeTimers();
    const { context, instrument } = await poly();
    for (const time of [0.1, 0.2, 0.3]) instrument.noteOn(36, 100, time);
    const voices = [...instrument.voices.values()];
    expect(voices).toHaveLength(3);
    const ended = voices.map((voice) => vi.spyOn(voice, silence === 'stopAll' ? 'dispose' : 'noteOff'));
    instrument[silence]();
    for (const end of ended) expect(end).toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    const before = sounding(context).length;
    instrument.noteOn(36, 100, 4);
    instrument.noteOff(36, 4.1);
    expect(sounding(context)).toHaveLength(before);
    vi.advanceTimersByTime(8000);
    expect(instrument.voices.size).toBe(0);
  });

  it('follow a dial, the earlier one too', async () => {
    const { instrument } = await poly();
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOn(36, 100, 0.2);
    const turned = [...instrument.voices.values()].map((voice) => vi.spyOn(voice, 'setFilter'));
    instrument.updateParameters({ filterSettings: { cutoff: 500 } });
    expect(turned).toHaveLength(2);
    for (const turn of turned) expect(turn).toHaveBeenCalled();
  });

  it.each([['poly', 'mono'], ['mono', 'poly']])('end when the sound goes from %s to %s, and so does what comes after', async (from, to) => {
    const { context, instrument } = await poly({ voiceMode: from });
    for (const mode of [to, from]) {
      const at = context.currentTime;
      instrument.noteOn(36, 100, at + 0.1);
      instrument.noteOn(36, 100, at + 0.2);
      instrument.updateParameters({ voiceMode: mode });
      expect(sounding(context)).toEqual([]);
      for (const time of [0.3, 0.4]) instrument.noteOff(36, at + time); // for notes of the other mode
      context.currentTime += 1;
    }
    instrument.noteOn(36, 100, 3);
    expect(sounding(context)).toEqual([3]);
    instrument.noteOff(36, 3.1);
    expect(sounding(context)).toEqual([]);
  });

  // The end of a voice that made room comes all the same
  it('do not pay for a voice that was taken away', async () => {
    const { context, instrument } = await poly();
    instrument.maxVoices = 2;
    instrument.noteOn(36, 100, 0.1);
    instrument.noteOn(40, 100, 0.2);
    instrument.noteOn(43, 100, 0.3); // takes the voice of the first
    instrument.noteOff(40, 0.35);
    instrument.noteOn(36, 100, 0.4);
    instrument.noteOff(36, 0.45); // of the first
    expect(sounding(context)).toContain(0.4);
    instrument.noteOff(36, 0.5);
    expect(sounding(context)).not.toContain(0.4);
  });
});

describe('the drift between notes', () => {
  const detunes = async (Instrument, type) => {
    const context = fakeContext();
    const preset = sound({ effects: {}, voiceMode: 'poly', oscillators: [osc(), osc({ waveform: 'warm_saw', unisonVoices: 3, unisonDetune: 20 }), off, off] });
    const instrument = new Instrument({ id: 'x', name: 'x', type, preset }, context);
    await instrument.initialize();
    for (const [i, note] of [60, 60, 64].entries()) instrument.noteOn(note, 100, 0.1 + i);
    return madeOf(context, 'Oscillator').filter((node) => node.started).map((node) => node.detune.now);
  };

  it.each(SYNTHS)('%s is the same every time a song is rendered, and different from note to note', async (_, Instrument, type) => {
    const [first, again] = [await detunes(Instrument, type), await detunes(Instrument, type)];
    expect(again).toEqual(first);
    expect(first).toHaveLength(12);
    expect(new Set(first).size).toBe(12);
    expect(Math.max(...first.filter((_, i) => i % 4 === 0).map(Math.abs))).toBeLessThanOrEqual(1.6);
  });
});

describe('the routes of a Volt sound', () => {
  const route = (destination, amount = 0.5) => ({ enabled: true, source: 'lfo_1', destination, amount });
  // Everything a source reaches through the graph
  const reaches = (node, target, seen = new Set()) => node === target || (!seen.has(node) && Boolean(seen.add(node))
    && [...(node.outputs || [node.of])].some((next) => reaches(next, target, seen)));

  it('run in the audio graph, so a rendered file has them too', () => {
    const context = fakeContext();
    const ticking = vi.spyOn(globalThis, 'setInterval');
    const synth = voice(VASynth, context, { lfo: { frequency: 3, depth: 0 }, modulationMatrix: [route('filter.cutoff'), route('osc.level')] });
    synth.noteOn(48, 100, 0.2);
    const wobble = madeOf(context, 'Oscillator').find((node) => node.frequency.now === 3);
    expect(wobble?.started).toBe(0.2);
    expect(reaches(wobble, synth.filter.frequency)).toBe(true);
    expect(reaches(wobble, synth.oscillatorGains[0].gain)).toBe(true);
    expect(ticking).not.toHaveBeenCalled();
    ticking.mockRestore();
  });

  it('cost nothing when there are none', () => {
    const context = fakeContext();
    voice(VASynth, context).noteOn(48, 100, 0.2);
    expect(madeOf(context, 'ConstantSource')).toEqual([]);
  });
});
