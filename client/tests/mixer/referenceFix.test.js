import { describe, expect, it } from 'vitest';
import { BANDS } from '@/features/mixer/reference/mixMeasure';
import { MOST, afterEq, distance, movesOf, planEq, planLevel, planWidth, withFix } from '@/features/mixer/reference/mixFix';
import { beginning, songSeconds, worksBySound } from '@/lib/audio/songPart';

const BALANCE = [-14, -8, -9, -11, -8, -14, -18, -24];
const mix = (off = {}, rest = {}) => ({ lufs: -12, punch: 10, peak: -2, width: -10, ...rest, bands: BALANCE.map((level, i) => level + (off[BANDS[i].id] || 0)) });
const make = (type, role) => ({ id: role, settings: { start: type } });
const plan = { eq: { bass: -2 }, width: 2, level: 0, limiter: false };
const roles = (chain) => chain.map((fx) => fx.reference || fx.id);

describe('planning the correction', () => {
  it('leaves a mix alone that sounds like the reference', () => {
    expect(planEq(mix({ bass: 1, air: -2 }), mix())).toEqual({});
    expect(planWidth(mix({}, { width: -12 }), mix())).toBe(0);
  });

  it('turns down what there is too much of and brings it nearer', () => {
    const mine = mix({ bass: 7 }), eq = planEq(mine, mix()), { bands } = afterEq(mine, eq);
    expect(Object.keys(eq)).toEqual(['bass']);
    expect(eq.bass).toBeLessThan(0);
    const after = { ...mine, bands: mine.bands.map((level, i) => level + bands[i]) };
    expect(distance(after, mix())).toBeLessThan(distance(mine, mix()));
  });

  it('stays small however far the reference is, and never goes the wrong way', () => {
    const off = { sub: 25, bass: 12, mud: -15, bright: 20, air: -20 }, eq = planEq(mix(off), mix());
    for (const [id, gain] of Object.entries(eq)) {
      expect(gain).toBeGreaterThanOrEqual(-MOST.cut);
      expect(gain).toBeLessThanOrEqual(MOST.boost);
      expect(Math.sign(gain)).toBe(-Math.sign(off[id]));
    }
  });

  it('does not turn up a band in which there is nothing', () => {
    const mine = mix();
    mine.bands[7] = -40;
    expect(planEq(mine, mix()).air).toBeUndefined();
  });

  it('turns the sides a little, not those of a mix that has none', () => {
    expect(planWidth(mix({}, { width: -20 }), mix())).toBe(MOST.wider);
    expect(planWidth(mix({}, { width: -5 }), mix({}, { width: -20 }))).toBe(-MOST.narrower);
    expect(planWidth(mix({}, { width: -35 }), mix())).toBe(0);
    expect(planWidth(mix({}, { width: -5 }), mix({}, { width: 2 }))).toBe(1); // wider would fall apart in mono
  });

  it('follows the loudness, until the hits lose too much', () => {
    const first = mix({}, { lufs: -18, punch: 14 }), goal = mix({}, { lufs: -9, punch: 8 });
    expect(planLevel(0, first, first, goal, false)).toBe(9);
    expect(planLevel(0, first, first, goal, true)).toBe(MOST.intoLimiter);
    expect(planLevel(9, first, mix({}, { lufs: -10, punch: 9 }), goal, false)).toBe(7); // 3 dB are the most, this is 5
    expect(planLevel(0, mix(), mix(), mix({}, { lufs: -15 }), true)).toBe(-3);
  });
});

describe('the correction on the master', () => {
  const own = [{ id: 'comp', type: 'Compressor' }, { id: 'lim', type: 'Limiter' }];

  it('goes in front of the limiter of the user and leaves their effects as they are', () => {
    const chain = withFix(own, { ...plan, level: 2 }, make);
    expect(roles(chain)).toEqual(['comp', 'eq', 'width', 'lim']);
    expect(chain[0]).toBe(own[0]);
    expect(chain[3]).toBe(own[1]);
    expect(chain[1].settings.output).toBeCloseTo(1.259, 3);
  });

  it('turns down behind the limiter, so that it goes on holding the hits', () => {
    const chain = withFix(own, { ...plan, level: -6 }, make);
    expect(roles(chain)).toEqual(['comp', 'eq', 'width', 'lim', 'trim']);
    expect(chain[1].settings.output).toBe(1);
    expect(chain[4].settings).toMatchObject({ bands: [], output: 0.501 });
  });

  it('brings a limiter along where nothing holds the tops', () => {
    for (const chain of [[], [own[0]], [own[0], { ...own[1], bypass: true }]]) {
      const fixed = withFix(chain, { ...plan, level: 4, limiter: true }, make);
      expect(roles(fixed).slice(-1)).toEqual(['limiter']);
      expect(fixed.at(-1).settings).toMatchObject({ gain: 4, placed: true });
    }
  });

  it('adds nothing where there is nothing to do', () => {
    expect(withFix(own, { eq: {}, width: 0, level: 0, limiter: false }, make)).toEqual(own);
    expect(movesOf({ eq: { mud: 2 }, width: 0, level: -0.3 })).toEqual([{ id: 'mud', amount: 2 }]);
  });
});

describe('a part of the song', () => {
  const note = (startTime, length) => ({ startTime, length, pitch: 60, velocity: 100 });
  const patterns = { a: { id: 'a', settings: { length: 64 }, data: { pad: [note(0, 32), note(40, 2)] } } };
  const clips = [{ id: 'c', type: 'pattern', patternId: 'a', startTime: 4, duration: 32 }];

  it('begins early enough for a note that is held into it', () => {
    expect(beginning(clips, patterns, 10, 0)).toBe(4);
    expect(beginning(clips, patterns, 13, 0)).toBe(13);
    expect(beginning(clips, patterns, 24, 0)).toBe(20); // the pattern plays again from beat 20
    expect(beginning(clips, patterns, 10, 6)).toBe(10); // too long ago
  });

  it('knows how long the song is, also when only a pattern is there', () => {
    expect(songSeconds({ patterns, activePatternId: 'a', arrangementClips: clips }, 120)).toBe(18);
    expect(songSeconds({ patterns, activePatternId: 'a' }, 120)).toBe(8);
  });

  it('tries effects on a recording only where they follow the sound alone', () => {
    expect(worksBySound([{ type: 'MultiBandEQ' }, { type: 'Limiter' }])).toBe(true);
    expect(worksBySound([{ type: 'Compressor', settings: { scSourceId: 'track-1' } }])).toBe(false);
    expect(worksBySound([{ type: 'Bugu' }])).toBe(false);
    expect(worksBySound([{ type: 'Bugu', bypass: true }])).toBe(true);
  });
});
