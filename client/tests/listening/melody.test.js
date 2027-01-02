import { describe, expect, it } from 'vitest';
import { findNotes, trackPitch } from '@/lib/listening/melody';

const RATE = 44100;
/** A voice with overtones. `sung`: [begins, lasts, note, { from, shake }], sliding in from `from` and trembling by `shake` semitones */
function voice(sung, { off = 0, sink = 0, noise = 0.001 } = {}) {
  const x = new Float32Array(Math.round((Math.max(...sung.map(([a, d]) => a + d)) + 0.3) * RATE));
  let seed = 7, phase = 0;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  for (const [begins, lasts, note, { from = 0, shake = 0 } = {}] of sung) {
    for (let i = 0; i < lasts * RATE; i++) {
      const t = i / RATE, p = note + off + sink * (begins + t) + from * Math.exp(-t / 0.022) + shake * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, 4 * t);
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
  it('gives more notes when more detail is wished', () => {
    const track = trackPitch(voice([[0.2, 0.5, 57], [0.7, 0.07, 59], [0.77, 0.6, 57]]), RATE);
    expect(findNotes(track, { detail: 0 }).length).toBeLessThan(findNotes(track, { detail: 1 }).length);
  });
});
