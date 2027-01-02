import { describe, expect, it } from 'vitest';
import { compareSongs, findPlace } from '@/lib/listening/compare';
import { song } from './knownSong';

describe('two songs', () => {
  const goal = song({ bars: 4, bpm: 90, start: 0.4 });
  it('has nothing to say about a song and itself, at another loudness and place', () => {
    const same = song({ bars: 4, bpm: 90, start: 0 });
    const result = compareSongs({ ...same, channels: same.channels.map((c) => c.map((v) => v / 2)) }, goal);
    expect(result.gain).toBeCloseTo(6, 0);
    result.matrix.off.forEach((row, r) => row.forEach((off, s) => { if (result.matrix.theirs[r][s] > -45) expect(Math.abs(off)).toBeLessThan(3); }));
    expect(result.ranges).toEqual([]);
    expect(result.notes).toEqual([]);
    result.timing.forEach(({ late }) => expect(Math.abs(late)).toBeLessThan(2));
  });
  it('names the step, the range and the channel of a weak snare', () => {
    const only = song({ bars: 4, bpm: 90, snare: { level: 0.15 }, hat: 0, bass: [0] }), mine = song({ bars: 4, bpm: 90, snare: { level: 0.15 } });
    const hats = song({ bars: 4, bpm: 90, snare: { level: 0 }, bass: [0] });
    const { ranges: [first] } = compareSongs(mine, goal, new Map([['hats', hats], ['drums', only]]));
    expect(first.steps).toEqual([4, 12]);
    expect(first.amount).toBeLessThan(-6);
    expect(first.by[0].id).toBe('drums');
  });
  it('is not misled by a note that only every other bar has', () => {
    const every = (x) => ({ ...x, channels: x.channels.map((c) => { const y = c.slice(); for (const bar of [1, 3]) for (let i = 0, from = Math.round((x.grid.start + ((bar - 1) * 16 + 14) * (15 / 90)) * x.rate); i < 0.3 * x.rate; i++) y[from + i] += 0.3 * Math.sin((2 * Math.PI * 49 * i) / x.rate); return y; }) });
    const { matrix } = compareSongs(every(song({ bars: 4, bpm: 90, hat: 0.1 })), every(song({ bars: 4, bpm: 90, start: 0.4 })));
    expect(Math.abs(matrix.off[0][14])).toBeLessThan(2);
  });
  it('hears that the snare is late, and not the whole song', () => {
    const { timing, late } = compareSongs(song({ bars: 4, bpm: 90, snare: { late: 0.02 } }), goal);
    expect(Math.abs(late)).toBeLessThan(6);
    expect(timing.find((t) => t.step === 4).late).toBeGreaterThan(17);
    expect(timing.find((t) => t.step === 4).late).toBeLessThan(23);
  });
  it('finds a missing note and says how long it is', () => {
    const { notes } = compareSongs(song({ bars: 4, bpm: 90, skip: 2 }), goal);
    expect(notes[0].note).toBe(36); expect(notes[0].amount).toBeLessThan(-9);
    expect(Math.floor(notes[0].step / 16)).toBe(1); expect(notes[0].steps).toBeGreaterThan(3);
  });
  it('finds which bars belong together, also when the reference begins earlier', () => {
    const long = song({ bpm: 90, bars: 8, bass: [33, 40, 36, 43, 31, 38, 29, 45] }), mine = song({ bpm: 90, bars: 2, bass: [31, 38] });
    expect(findPlace(mine, { ...long, bar: 1 })).toMatchObject({ bar: 5, step: 0 });
    expect(findPlace({ ...long, bar: 3, bars: 2 }, { ...long, bar: 3 })).toMatchObject({ bar: 3, step: 0 });
  });
});
