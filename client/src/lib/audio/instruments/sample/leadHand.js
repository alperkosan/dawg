/**
 * What a guitarist's left hand does to a recorded note: a note that is reached while the last one still sounds is not picked
 * again but slid into, and a held one starts to move after a moment. In cents, as one curve per note, so that the
 * studio and an export play the same.
 */
import { noteRandom } from '../../synth/noteRandom.js';

export const STEP = 0.005; // seconds between two points of the curve
const LONGEST = 12; // seconds; what is held longer stays where it is
const SLIDE = 0.045; // seconds
const FARTHEST = 3; // semitones the hand reaches without a new pick
const PICKED = 0.1; // seconds of a recording until its pick is over
const TOGETHER = 0.03; // seconds between the notes of one chord

/** Who played last decides how the next note begins. */
export class LeadHand {
  constructor() {
    this.count = 0; // notes since the song started, see noteRandom
    this.last = null; // { note, start, end, chord }
  }

  /** A note of the song that is not part of this render. */
  pass() { this.count++; }

  /** @returns {{ curve: Float32Array, skip: number }} the movement, and how much of the recording's start is left out */
  play(note, time, { vibrato = 0, legato = false }) {
    const random = noteRandom(this.count++, note);
    const { last } = this;
    const chord = Boolean(last) && Math.abs(time - last.start) < TOGETHER;
    const interval = last ? note - last.note : 0;
    const slid = legato && last && !chord && !last.chord && time > last.start && last.end > time - TOGETHER
      && interval !== 0 && Math.abs(interval) <= FARTHEST;
    this.last = { note, start: time, end: Infinity, chord };
    const curve = movement(vibrato, slid ? Math.max(-2, Math.min(2, interval)) * -100 : 0, random);
    return { curve, skip: slid ? PICKED + 0.02 * random() : 0 };
  }

  release(note, time) {
    if (note === null) this.last = null;
    else if (this.last?.note === note && time >= this.last.start) this.last.end = time;
  }

  stop() {
    this.last = null;
    this.count = 0;
  }
}

/** From `from` cents to the note, then a vibrato that sets in late, bends more up than down and never repeats itself. */
function movement(vibrato, from, random) {
  const depth = vibrato * (0.6 + 0.8 * random()), sets = 0.35 + 0.3 * random();
  const slow = 4.6 + 0.5 * random(), fast = 5.2 + 0.7 * random(), drift = 0.6 + 0.5 * random();
  const curve = new Float32Array(vibrato ? LONGEST / STEP + 1 : Math.ceil(SLIDE / STEP) + 1);
  let phase = 0;
  for (let i = 0; i < curve.length; i++) {
    const t = i * STEP;
    const slide = from * Math.max(0, 1 - t / SLIDE);
    phase += 2 * Math.PI * STEP * (slow + (fast - slow) * Math.min(1, t / 1.8) + 0.55 * Math.sin(2 * Math.PI * drift * t));
    const held = Math.max(0, t - sets);
    const swing = held < 0.8 ? held / 0.8 : Math.max(0.6, 1 - (held - 0.8) / 3);
    curve[i] = slide + depth * (0.8 * Math.min(1, held / 0.8) + swing * Math.sin(phase));
  }
  return curve;
}
