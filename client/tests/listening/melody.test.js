import { describe, expect, it } from 'vitest';
import { findNotes, trackPitch } from '@/lib/listening/melody';

const RATE = 44100;
/** A voice with overtones. `sung`: [begins, lasts, note, { from, slow, fall, shake, stray }], sliding in from `from` within about `slow` seconds, sinking by `fall` at the end, trembling by `shake` and slowly straying by `stray` semitones */
function voice(sung, { off = 0, sink = 0, noise = 0.001 } = {}) {
  const x = new Float32Array(Math.round((Math.max(...sung.map(([a, d]) => a + d)) + 0.3) * RATE));
  let seed = 7, phase = 0;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  for (const [begins, lasts, note, { from = 0, slow = 0.022, fall = 0, shake = 0, stray = 0 } = {}] of sung) {
    for (let i = 0; i < lasts * RATE; i++) {
      const t = i / RATE, p = note + off + sink * (begins + t) + from * Math.exp(-t / slow) - fall * Math.max(0, 1 - (lasts - t) / 0.2) + shake * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, 4 * t) + stray * Math.sin(2 * Math.PI * 1.2 * t);
      phase += (2 * Math.PI * 440 * 2 ** ((p - 69) / 12)) / RATE;
      const loud = Math.min(1, t / 0.03, (lasts - t) / 0.03);
      for (let h = 1; h < 8; h++) x[Math.round(begins * RATE) + i] += (0.12 * loud * Math.sin(h * phase)) / h ** 1.2;
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * random();
  return x;
}
const notes = (x, wish) => findNotes(trackPitch(x, RATE), wish);
const TUNE = [[0.3, 0.45, 57], [0.8, 0.45, 60], [1.3, 0.2, 62], [1.55, 0.2, 60], [1.8, 0.8, 64]];

describe('a melody from a voice', () => {
  it('finds the notes and when they begin and end', () => {
    const found = notes(voice(TUNE));
    expect(found.map((n) => n.pitch)).toEqual([57, 60, 62, 60, 64]);
    found.forEach((n, i) => {
      expect(Math.abs(n.start - TUNE[i][0])).toBeLessThan(0.04);
      expect(Math.abs(n.end - TUNE[i][0] - TUNE[i][1])).toBeLessThan(0.06);
    });
  });
  it('takes a slide into a note and a vibrato for one note', () => {
    expect(notes(voice([[0.2, 0.8, 57, { from: -2, shake: 0.6 }], [1.2, 0.8, 61, { from: -1.5, shake: 0.6 }]])).map((n) => n.pitch)).toEqual([57, 61]);
  });
  it('follows a voice that is beside the piano and sinks', () => {
    expect(notes(voice(TUNE, { off: 0.3, sink: -0.08 })).map((n) => n.pitch)).toEqual([57, 60, 62, 60, 64]);
  });
  it('hears the same key sung again as another note', () => {
    expect(notes(voice([[0.2, 0.28, 57], [0.52, 0.28, 57], [0.84, 0.5, 57]])).map((n) => n.pitch)).toEqual([57, 57, 57]);
  });
  it('hears a low hum and a whistle where they are', () => {
    expect(notes(voice([[0.2, 0.5, 40], [0.8, 0.5, 43]])).map((n) => n.pitch)).toEqual([40, 43]);
    expect(notes(voice([[0.2, 0.5, 88], [0.8, 0.5, 91]])).map((n) => n.pitch)).toEqual([88, 91]);
  });
  it('makes no notes of silence or of a noisy room', () => {
    expect(notes(new Float32Array(RATE))).toEqual([]);
    expect(notes(voice([[0, 0.05, 57]], { noise: 0.05 }).slice(Math.round(0.06 * RATE)))).toEqual([]);
    expect(notes(new Float32Array(100))).toEqual([]);
  });
  // What people do, as heard in recordings of them
  it('takes a voice that wavers between two keys for one note', () => {
    expect(notes(voice([[0.2, 1.8, 57.5, { stray: 0.35 }], [2.1, 0.5, 60], [2.7, 0.5, 64], [3.3, 0.8, 57]]))).toHaveLength(4);
  });
  it('keeps the notes of a fast run apart', () => {
    const run = [48, 52, 55, 60, 55, 52, 48];
    expect(notes(voice(run.map((n, i) => [0.2 + 0.13 * i, 0.13, n]))).map((n) => n.pitch)).toEqual(run);
  });
  it('takes the end of a note that a headset cuts into pieces for the same note', () => {
    const x = voice([[0.2, 1.2, 57], [1.6, 0.5, 60]]);
    for (let i = 0; i < 1.5 * RATE; i++) { const t = i / RATE - 0.2; x[i] *= t > 0.5 && (t * 1000) % 200 < 40 ? 0 : Math.exp(-3 * Math.max(0, t)); }
    expect(notes(x).map((n) => n.pitch)).toEqual([57, 60]);
  });
  it('takes a long low note that is reached slowly and sinks at its end for one note', () => {
    const untrained = { from: -2, slow: 0.1, fall: 1.6 };
    expect(notes(voice([[0.2, 0.9, 45, untrained], [1.3, 0.9, 50, untrained], [2.4, 0.9, 47, untrained]])).map((n) => n.pitch)).toEqual([45, 50, 47]);
  });
  it('gives a note between two keys to the song, but leaves a clear one that is strange to it', () => {
    const song = (odd) => [60, 62, 64, 65, 67, odd, 64, 62, 60, 67, 60].map((n, i) => [0.2 + 0.5 * i, 0.4, n]);
    expect(notes(voice(song(65.6)))[5].pitch).toBe(65);
    expect(notes(voice(song(66)))[5].pitch).toBe(66);
  });
  it('hears a voice over a fan and leaves out a hiss far above the melody', () => {
    const x = voice([...TUNE, [2.75, 0.1, 93]]);
    for (let i = 0; i < x.length; i++) x[i] += 0.15 * Math.sin((2 * Math.PI * 50 * i) / RATE);
    expect(notes(x).map((n) => n.pitch)).toEqual([57, 60, 62, 60, 64]);
  });
  it('gives more notes when more detail is wished', () => {
    const track = trackPitch(voice([[0.2, 0.5, 57], [0.7, 0.07, 59], [0.77, 0.6, 57]]), RATE);
    expect(findNotes(track, { detail: 0 }).length).toBeLessThan(findNotes(track, { detail: 1 }).length);
  });
});
