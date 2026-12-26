import { describe, expect, it } from 'vitest';
import { amountFor, backLevel, backUnder, crossing, fit, phraseLoudness } from '@/lib/audio/instruments/layer/fit';
import { FRAME, homeOf, LIFE, placeOf } from '@/lib/audio/instruments/layer/measure';
import { phraseOf, PHRASES, placed } from '@/lib/audio/instruments/layer/phrases';
import { toMidi } from '@/lib/audio/noteExpression';

const frames = LIFE / FRAME;
const curve = (level) => Float64Array.from({ length: frames }, (_, f) => level(f * FRAME));
const longer = (level) => Float64Array.from({ length: 1150 }, (_, f) => (f < 830 ? level(f * FRAME) ** 2 : 0));
/** A recording that rings out, and a pad that stays. */
const ringing = (t) => 0.2 * Math.exp(-t / 1.2);
const pair = {
  place: { home: 60, octave: 0, cut: 170, dark: 0 }, release: 0.2, front: curve(ringing), notes: [51, 60, 69], shares: [1, 1, 1],
  bodies: [0.02, 0.3, 2.2].map((attack) => ({ attack, level: curve(() => 0.3) })), tail: Float64Array.from({ length: 300 }, (_, f) => Math.exp(-f / 60)),
};
const phrase = placed(PHRASES.slow, 60);
const curves = new Map(phrase.notes.map(({ n }) => [n, longer(ringing)]));
const dB = (x) => 20 * Math.log10(x);

describe('how a recording turns into the sound behind it', () => {
  it.each([[0.05, 0.4], [0.25, 0.4], [0.25, 1], [1.2, 0.8]])('neither swells nor sinks, at %s s and %s', (at, amount) => {
    const x = crossing(pair, at, amount);
    const behind = backLevel(pair, x.attack);
    const both = Array.from(pair.front, (level, f) => dB(Math.hypot(level * (1 - (1 - x.sustain) * Math.min(1, (f * FRAME) / x.decay)), behind(f) * x.gain)));
    let low = Infinity;
    both.slice(6).forEach((level, i) => {
      low = Math.min(low, level);
      expect(level - low).toBeLessThan(2);
      if ((i + 6) * FRAME < 2 * at) expect(dB(pair.front[i + 6]) - level).toBeLessThan(2);
    });
  });

  it('is a fit nobody has to correct: both together are as loud as the recording was', () => {
    const { fit: found, envelope } = fit(pair, curves, phrase, 0.25, 0.6);
    const { alone, both } = phraseLoudness(pair, curves, phrase, { ...crossing(pair, 0.25, 0.6) });
    expect(found.gain).toBeCloseTo(alone - both, 1);
    expect(found).toMatchObject(pair.place);
    expect(envelope.sustain).toBeCloseTo(80);
    expect(fit(pair, curves, phrase, 0.25, 0).envelope).toEqual({ decay: 0, sustain: 100 });
  });

  it('puts less behind chords than behind a line', () => {
    expect(backUnder(placed(PHRASES.chords, 60))).toBeLessThan(backUnder(placed(PHRASES.arpeggio, 60)));
    expect(backUnder(placed(PHRASES.arpeggio, 60))).toBeLessThan(backUnder(placed(PHRASES.bass, 36)));
    const amount = amountFor(pair, curves, phrase, 0.25, -8);
    const { alone, behind } = phraseLoudness(pair, curves, phrase, crossing(pair, 0.25, amount));
    expect(behind - alone).toBeCloseTo(-8, 0);
  });
});

describe('where it sits', () => {
  it('fills the middle under a melody and plays the same notes as a bass', () => {
    expect(homeOf([{ midiNote: 24 }, { midiNote: 57 }, { midiNote: 40 }])).toBe(41);
    expect(placeOf({ presetName: 'Angelic Choir Pad' }, 75)).toMatchObject({ octave: -1, cut: 220 });
    expect(placeOf({ presetName: 'Dark Noir Atmos' }, 63).octave).toBe(1); // it sounds an octave below what is played
    expect(placeOf({ presetName: 'Spinz 808 Sub' }, 36)).toMatchObject({ octave: 1, cut: 0 });
  });

  it('reads the phrase of a channel, whichever way its notes were written', () => {
    const notes = [{ startTime: 4, pitch: 'E4', velocity: 0.5, length: 2 }, { time: 0, pitch: 60, velocity: 90, duration: '16n' }, { startTime: 8, pitch: 62, isMuted: true }];
    expect(phraseOf(notes, 120, toMidi)).toEqual({ seconds: 2, notes: [{ t: 0, d: 0.125, n: 60, v: 90 }, { t: 0.5, d: 0.25, n: 64, v: 64 }] });
    expect(phraseOf([], 120, toMidi)).toBeNull();
  });
});
