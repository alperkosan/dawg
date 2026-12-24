import { describe, expect, it } from 'vitest';
import { BANDS, bandFreq, peakOf } from '@/features/mixer/stage/mixAnalysis';
import { MaskMeter } from '@/features/mixer/stage/masking';
import { COVERED, mainCover, TimeTrail } from '@/features/mixer/stage/TimeTrail';

const at = (hz, level) => Float32Array.from({ length: BANDS }, (_, i) => level * Math.exp(-((Math.log2(bandFreq(i) / hz) / 0.4) ** 2)));
const power = (bands) => bands.reduce((a, b) => a + b, 0);

/** Plays steps from..to; `song(step)` tells the level of each sound at a sixteenth. */
const play = (trail, from, to, song) => {
  const meter = new MaskMeter();
  for (let step = from; step < to; step += 0.25) {
    const levels = song(Math.floor(step));
    const sounds = [['kick', 60], ['bass', 55]].map(([id, hz]) => { const live = at(hz, levels[id] || 0); return { id, pan: 0, live, power: power(live) }; });
    meter.update(sounds, 0.03);
    trail.goTo(step);
    trail.write(sounds.map((s) => ({ ...s, ...(s.power > 0 ? meter.moment(s.id) : { covered: new Float32Array(BANDS), by: null }) })));
  }
};
const top = peakOf(at(60, 1));

describe('the last two bars', () => {
  it('tells which hits are covered, and by whom', () => {
    const trail = new TimeTrail();
    // Kick on every beat, a loud bass only through the second half of each bar
    play(trail, 0, 34, (s) => ({ kick: s % 4 === 0 ? 1 : 0, bass: s % 16 >= 7 ? 12 : 0 }));
    const hits = trail.hits('kick', top).filter((h) => h.slot >= trail.perBar);
    expect(hits.map((h) => [h.beat, h.part, h.lost >= COVERED])).toEqual([[1, 1, false], [2, 1, false], [3, 1, true], [4, 1, true]]);
    expect(hits[2].by).toBe('bass');
    expect(mainCover(hits)).toBe('bass');
  });

  it('keeps the beat on its place when a one-bar loop starts over, and fills both bars', () => {
    const trail = new TimeTrail();
    for (let round = 0; round < 3; round++) play(trail, 16, 32, (s) => ({ kick: s === 20 ? 1 : 0 }));
    const slots = trail.hits('kick', top).map((h) => h.slot);
    expect(slots).toEqual([8, 8 + trail.perBar]);
    expect(trail.bars).toEqual([2, 2]);
  });

  it('judges the whole hit: a kick whose body stands free is heard, though its loudest moment is not', () => {
    const verdict = (bodyCovered) => {
      const trail = new TimeTrail();
      const moment = (step, level, gone) => {
        const live = at(60, level);
        trail.goTo(step);
        trail.write([{ id: 'kick', power: power(live), live, covered: new Float32Array(BANDS).fill(gone), by: gone ? 'bass' : null }]);
      };
      for (let step = 0; step < 4; step += 0.5) moment(step, 0, 0);
      [[4, 0.5, 0], [4.5, 1, 0.9], [5, 0.6, bodyCovered], [5.5, 0.001, 1], [6, 0, 0]].forEach((m) => moment(...m));
      return trail.hits('kick', top)[0].lost;
    };
    expect(verdict(0)).toBeLessThan(COVERED);
    expect(verdict(1)).toBeGreaterThan(COVERED);
  });

  it('does not take a gap in the measuring for a new hit', () => {
    const trail = new TimeTrail();
    const live = at(60, 1);
    const write = () => trail.write([{ id: 'kick', power: power(live), live, covered: new Float32Array(BANDS), by: null }]);
    [0, 0.5, 1, 1.5, 4, 4.5, 5].forEach((step) => { trail.goTo(step); write(); });
    expect(trail.hits('kick', top)).toEqual([]);
  });

  it('counts no hits in a sound that lasts, but tells how much of it is lost', () => {
    const trail = new TimeTrail();
    play(trail, 0, 32, (s) => ({ kick: s % 8 === 0 ? 1 : 0.6, bass: 12 }));
    expect(trail.hits('kick', top)).toEqual([]);
    expect(trail.whole('kick', top).lost).toBeGreaterThan(COVERED);
    expect(trail.whole('kick', top).by).toBe('bass');
  });

  it('knows that what stands ahead of the pen is from the bar before', () => {
    const trail = new TimeTrail();
    play(trail, 0, 36, () => ({ kick: 1 }));
    expect([0, 20, 40].map((slot) => trail.barAt(slot))).toEqual([3, 1, 2]);
  });

  it('is not moved by a clock that trembles', () => {
    const trail = new TimeTrail();
    trail.goTo(5);
    expect(trail.goTo(4.9)).toBe(false);
    trail.goTo(5.1);
    expect(trail.at).toBeCloseTo(10.2);
  });
});
