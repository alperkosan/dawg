/**
 * The tempo of the song when an automation clip moves it, and with it the way from beats to seconds and back.
 *
 * Everything else in the studio counts in beats. Whoever needs seconds asks this map, live and in a render, so that a
 * file is as long as what was heard and no two parts of the studio can disagree about where the song is.
 *
 * The tempo goes in small steps of a constant tempo each. Within a step beats and seconds are proportional, so the way
 * there and back is exact and nothing drifts, however long the song is.
 *
 * The project keeps its own tempo: it counts before the first clip and wherever no song plays. After a clip its last
 * value stays, as with every other control.
 */
import { laneValueAt } from './songAutomation';

export const TEMPO_TARGET_ID = 'song:bpm';
export const SLOWEST = 10;
export const FASTEST = 999; // the server saves up to this
const PER_BEAT = 24; // steps of a tempo that moves

const inRange = (bpm) => Math.min(FASTEST, Math.max(SLOWEST, bpm));

/** Half to twice the tempo of the project: its own tempo lies in the middle, and halves and doubles at the edges. */
export function tempoTarget(bpm, label = 'BPM') {
  const tenth = (value) => Math.round(value * 10) / 10;
  return {
    kind: 'song', key: 'bpm', owner: '', label, unit: 'bpm', curve: 'log', step: 0.1,
    min: tenth(Math.max(SLOWEST, bpm / 2)), max: tenth(Math.min(FASTEST, bpm * 2))
  };
}

export class TempoMap {
  /** @param pieces [{ beat, bpm }] in order: from that beat on, this tempo. `base` counts before the first one. */
  constructor(base, pieces = []) {
    this.base = base;
    this.beats = pieces.map(({ beat }) => beat);
    this.tempos = pieces.map(({ bpm }) => bpm);
    this.seconds = [];
    let from = 0;
    let at = 0;
    let bpm = base;
    pieces.forEach((piece, i) => {
      at += ((piece.beat - from) * 60) / bpm;
      from = piece.beat;
      bpm = piece.bpm;
      this.seconds[i] = at;
    });
  }

  /** The same moves on another tempo of the project. */
  withBase(base) { return new TempoMap(base, this.beats.map((beat, i) => ({ beat, bpm: this.tempos[i] }))); }

  get moves() { return this.beats.length > 0; }

  /** The last piece that begins at or before `value`, -1 before all of them. */
  _piece(list, value) {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle] <= value) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  bpmAt(beat) {
    const i = this._piece(this.beats, beat + 1e-9);
    return i < 0 ? this.base : this.tempos[i];
  }

  /** Seconds from the beginning of the song to a beat. */
  secondsAt(beat) {
    const i = this._piece(this.beats, beat);
    return i < 0 ? (beat * 60) / this.base : this.seconds[i] + ((beat - this.beats[i]) * 60) / this.tempos[i];
  }

  /** The beat that sounds so many seconds after the beginning. */
  beatAt(seconds) {
    const i = this._piece(this.seconds, seconds);
    return i < 0 ? (seconds * this.base) / 60 : this.beats[i] + ((seconds - this.seconds[i]) * this.tempos[i]) / 60;
  }

  // A tempo that stands still is counted as it always was, to the last digit: old songs render sample for sample the same
  secondsBetween(from, to) { return this.moves ? this.secondsAt(to) - this.secondsAt(from) : (to - from) * (60 / this.base); }

  /** The beat that sounds `seconds` after `beat`. */
  beatAfter(beat, seconds) { return this.moves ? this.beatAt(this.secondsAt(beat) + seconds) : beat + seconds / (60 / this.base); }

  /** Every change of tempo in [from, to): [{ beat, bpm }], beginning with the tempo at `from`. */
  changes(from, to) {
    const list = [{ beat: from, bpm: this.bpmAt(from) }];
    for (let i = this._piece(this.beats, from + 1e-9) + 1; i < this.beats.length && this.beats[i] < to; i++) {
      list.push({ beat: this.beats[i], bpm: this.tempos[i] });
    }
    return list;
  }
}

/** The map of a part that is taken out of a song: `pieces` as in `changes`. Null where all of it keeps the tempo `base`. */
export function mapOfPart(base, pieces) {
  const kept = [];
  for (const piece of pieces) if (Math.abs((kept.at(-1)?.bpm ?? base) - piece.bpm) > 1e-6) kept.push(piece);
  return kept.length ? new TempoMap(base, kept) : null;
}

const STEP = 1 / 4; // beats
const mean = (map, from, to) => ((to - from) * 60) / map.secondsBetween(from, to);

/**
 * For parts that count on by themselves with one tempo, like a synced delay: the sixteenth a beat lies in and the tempo
 * that brings them exactly to the next one. Between two of these they are at most a fraction of a sample away.
 */
export function stepAt(map, beat) {
  const start = Math.floor(beat / STEP + 1e-6) * STEP;
  return { beat: start, end: start + STEP, bpm: mean(map, start, start + STEP) };
}

/** The same for a whole stretch: [{ beat, seconds, bpm }], seconds from `from`. */
export function stepsOf(map, from, to) {
  const list = [];
  for (let beat = from; beat < to - 1e-9;) {
    const end = stepAt(map, beat).end;
    list.push({ beat, seconds: map.secondsBetween(from, beat), bpm: mean(map, beat, end) });
    beat = end;
  }
  return list;
}

/** The map of a song: `plan` from `automationPlan`, `bpm` the tempo of the project. */
export function tempoMapOf(plan, bpm) {
  const lane = plan?.get?.(TEMPO_TARGET_ID);
  if (!lane) return new TempoMap(bpm);
  // Between two of these the tempo runs without a corner or a jump
  const corners = new Set();
  for (const { startTime, duration, offset = 0, points } of lane.clips) {
    corners.add(startTime).add(startTime + duration);
    for (const { time } of points) {
      const beat = startTime + time - offset;
      if (beat > startTime && beat < startTime + duration) corners.add(beat);
    }
  }
  const beats = [...corners].filter(Number.isFinite).sort((a, b) => a - b);
  const pieces = [];
  const from = (beat, value) => {
    const tempo = inRange(value);
    if (!pieces.length || Math.abs(pieces.at(-1).bpm - tempo) > 1e-9) pieces.push({ beat, bpm: tempo });
  };
  beats.forEach((beat, i) => {
    const end = beats[i + 1];
    if (end === undefined) { from(beat, laneValueAt(lane, beat)); return; }
    if (end - beat < 1e-6) return;
    const steps = Math.max(1, Math.ceil((end - beat) * PER_BEAT - 1e-6));
    const width = (end - beat) / steps;
    for (let k = 0; k < steps; k++) from(beat + k * width, laneValueAt(lane, beat + (k + 0.5) * width));
  });
  return new TempoMap(bpm, pieces);
}
