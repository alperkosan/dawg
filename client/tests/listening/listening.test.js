import { describe, expect, it } from 'vitest';
import { findGrid, placeOf, secondOf } from '@/lib/listening/grid';
import { hitShape } from '@/lib/listening/hits';
import { notesOf, stepNotes } from '@/lib/listening/notes';
import { hzOf, nameOf, noteOf, readNote, spell } from '@/lib/listening/pitch';
import { levelAt, soundMap } from '@/lib/listening/soundMap';
import { followTone, tonesIn } from '@/lib/listening/tones';
import { RATE, sine, song } from './knownSong';

describe('pitch', () => {
  it('names notes and reads them back', () => {
    expect([nameOf(69), nameOf(21), spell(55.12), spell(60.01)]).toEqual(['A4', 'A0', 'G3 +12', 'C4']);
    expect([readNote('A4'), readNote('Bb1'), readNote('f#2'), readNote('hello')]).toEqual([69, 34, 42, null]);
    expect(readNote('440')).toBeCloseTo(69, 6);
  });
});

describe('sound map', () => {
  it('reads the level of a tone in its own row, at every height', () => {
    for (const note of [28, 45, 60, 81, 100, 120]) {
      const map = soundMap([sine(hzOf(note), 1)], RATE, { step: 0.02 });
      expect(levelAt(map, 0.5, note), nameOf(note)).toBeGreaterThan(-7.6);
      expect(levelAt(map, 0.5, note), nameOf(note)).toBeLessThan(-5.9);
      expect(levelAt(map, 0.5, note + 7)).toBeLessThan(-40);
    }
  });
  it('knows when a tone begins', () => {
    const x = new Float32Array(RATE); x.set(sine(2000, 0.5), RATE / 2);
    const map = soundMap([x], RATE);
    expect(levelAt(map, 0.45, noteOf(2000))).toBeLessThan(-60);
    expect(levelAt(map, 0.55, noteOf(2000))).toBeGreaterThan(-8);
  });
  it('hears a tone that is only on one side', () => {
    expect(levelAt(soundMap([sine(440, 1), new Float32Array(RATE)], RATE), 0.5, 69)).toBeCloseTo(-9, 0);
  });
});

describe('grid', () => {
  it.each([[82.04, 0.71], [97.997, 0.06], [133.87, 1.2]])('finds %f bpm from second %f', (bpm, start) => {
    const { channels } = song({ bpm, start, bars: 24 }), grid = findGrid(channels, RATE);
    expect(grid.bpm).toBeCloseTo(bpm, 1);
    const off = placeOf(grid, start).step % 8; // the half of the bar is told by harmony, here it changes with every bar
    expect(Math.min(off, 8 - off) * (15000 / bpm)).toBeLessThan(6);
    expect(Math.abs(secondOf(grid, 20) - secondOf({ bpm, start }, 20)) % (120 / bpm)).toBeLessThan(0.02);
  });
});

describe('tones', () => {
  it('finds the tones of a sound to a few cents', () => {
    const a = sine(196.5, 0.5, 0.3), b = sine(1480, 0.5, 0.05), found = tonesIn([a.map((v, i) => v + b[i])], RATE, 0.1, 0.4);
    expect(found).toHaveLength(2);
    expect(1200 * Math.log2(found[0].hz / 196.5)).toBeCloseTo(0, 0);
    expect(found[0].level).toBeCloseTo(-10.5, 0);
    expect(found[1].level).toBeCloseTo(-26, 0);
  });
  it('follows how a tone glides and dies away', () => {
    let angle = 0;
    const x = Float32Array.from({ length: RATE }, (_, i) => { const t = i / RATE; angle += (2 * Math.PI * 110 * 2 ** ((t < 0.3 ? 0 : 1) / 12)) / RATE; return Math.exp(-t * 4) * Math.sin(angle); });
    const { cents, overtones, moments } = followTone([x], RATE, 110, [0], { moments: [150, 600] });
    expect(cents[0]).toBeCloseTo(0, -1); expect(cents[1]).toBeGreaterThan(90); expect(cents[1]).toBeLessThan(110);
    expect(overtones[0][0] - followTone([x], RATE, 110 * 2 ** (1 / 12), [0], { moments }).overtones[0][1]).toBeCloseTo(4 * 0.45 * 8.686, 0);
  });
});

describe('hits', () => {
  it('tells when a hit begins, where its weight is and how fast it goes', () => {
    const { channels, grid } = song({ bpm: 90, snare: { late: 0.012 }, hat: 0 }), times = Array.from({ length: 8 }, (_, bar) => secondOf(grid, bar + 1, 4));
    const shape = hitShape(channels, RATE, times);
    expect(shape.late).toBeGreaterThan(10); expect(shape.late).toBeLessThan(14);
    const at = (range, ms) => shape.level[shape.ranges.findIndex(([low]) => low === range)][shape.moments.indexOf(ms)];
    expect(at(4000, 20) - at(4000, 100)).toBeCloseTo(0.08 * 25 * 8.686, -1);
    expect(shape.tones.some(({ hz }) => Math.abs(hz - 200) < 7)).toBe(true); // beside the bass that goes on under it
  });
});

describe('notes', () => {
  it('reads the bass line', () => {
    const { channels, grid } = song({ bpm: 90, hat: 0 }), steps = stepNotes(soundMap(channels, RATE), grid, 1, 4);
    expect([2, 18, 34, 50].map((s) => notesOf(steps[s])[0].note)).toEqual([33, 36, 31, 29]);
  });
});
