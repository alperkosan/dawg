import { describe, expect, it } from 'vitest';
import { isInKey, keyOf } from '@/lib/listening/key';
import { draftNotes, octaveFor } from '@/features/piano_roll_v7/hum/draft';

const BPM = 120, STEP = 15 / BPM;
/** [step, steps, note] as somebody sang it, `late` seconds after the beat */
const sung = (list, late = 0) => list.map(([at, length, pitch]) => ({ start: at * STEP + late, end: (at + length) * STEP + late, pitch, velocity: 90 }));
const short = (notes) => notes.map((n) => [n.startTime, n.length, n.pitch]);

describe('the draft of a hummed melody', () => {
  it('lies on the grid, notes that were sung on into each other touch', () => {
    expect(short(draftNotes(sung([[0.1, 1.7, 60], [2.1, 1.8, 62], [4, 3, 64]]), { bpm: BPM, grid: 1 }))).toEqual([[0, 2, 60], [2, 2, 62], [4, 3, 64]]);
  });
  it('takes back a delay that is the same for all notes', () => {
    expect(short(draftNotes(sung([[0, 2, 60], [2, 2, 62], [5, 2, 64], [8, 1, 65]], 0.45 * STEP), { bpm: BPM, grid: 1 })).map(([at]) => at)).toEqual([0, 2, 5, 8]);
  });
  it('stays as it was sung without a grid', () => {
    expect(draftNotes(sung([[0.3, 1.5, 60]]), { bpm: BPM, grid: 0, startStep: 16 })[0]).toMatchObject({ startTime: 16.3, length: 1.5 });
  });
  it('never puts two notes on one line', () => {
    const notes = draftNotes(sung([[0, 0.9, 60], [0.9, 0.9, 62], [1.8, 0.9, 64], [2.7, 0.9, 65]]), { bpm: BPM, grid: 2 });
    expect(new Set(notes.map((n) => n.startTime)).size).toBe(notes.length);
    notes.slice(1).forEach((n, i) => expect(n.startTime).toBeGreaterThanOrEqual(notes[i].startTime + notes[i].length));
  });
  it('a note sung before beat one begins on it', () => {
    expect(draftNotes(sung([[-0.5, 2, 60]]), { bpm: BPM, grid: 0 })[0].startTime).toBe(0);
  });
  it('moves by octaves and into a key, and leaves out what has no key on the piano', () => {
    const key = { root: 0, scaleType: 'major' };
    expect(short(draftNotes(sung([[0, 2, 61], [2, 2, 62]]), { bpm: BPM, grid: 1, octave: 1, key }))).toEqual([[0, 2, 72], [2, 2, 74]]);
    expect(draftNotes(sung([[0, 2, 120]]), { bpm: BPM, grid: 1, octave: 1 })).toEqual([]);
  });
  it('moves a strange note to the side of the key where the voice was', () => {
    const wish = { bpm: BPM, grid: 1, key: { root: 0, scaleType: 'major' } }, [note] = sung([[0, 2, 61]]);
    expect([60.8, 61.2].map((at) => draftNotes([{ ...note, sung: at }], wish)[0].pitch)).toEqual([60, 62]);
  });
  it('hears the key, or says nothing when there is too little', () => {
    const minor = sung([[0, 4, 57], [4, 2, 60], [6, 2, 64], [8, 2, 62], [10, 2, 60], [12, 2, 59], [14, 6, 57]]);
    expect(keyOf(minor)).toEqual({ root: 9, scaleType: 'minor' });
    expect(isInKey(61, keyOf(minor))).toBe(false);
    expect(keyOf(minor.slice(0, 3))).toBeNull();
  });
  it('comes to the octave the instrument already plays in', () => {
    expect(octaveFor(sung([[0, 1, 57], [1, 1, 60]]), [33, 36, 38])).toBe(-2);
    expect(octaveFor(sung([[0, 1, 57]]), [])).toBe(0);
  });
});
