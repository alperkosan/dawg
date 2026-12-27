/**
 * Where the song is, for a processor that is told its notes in beats. Tempo, loop and tempo map as followInsert() and
 * renderSong() of src/lib/audio/effects/songTempo.js give them; the maths is that of effects/bugu-processor.js.
 */
const NEAR = 0.002; // seconds between two words about the clock that say the same

/** Index of the last value that is not above `x`, or -1. */
function lastUpTo(list, x) {
  let low = 0, high = list.length;
  while (low < high) { const mid = (low + high) >> 1; if (list[mid] <= x) low = mid + 1; else high = mid; }
  return low - 1;
}
/** Index of the first note that is not before the beat `x`. */
function firstFrom(list, x) {
  let low = 0, high = list.length;
  while (low < high) { const mid = (low + high) >> 1; if (list[mid].beat < x) low = mid + 1; else high = mid; }
  return low;
}

export class SongClock {
  constructor(rate) { this.rate = rate; this.clock = null; this.tempo = null; }

  /** clock: { beats, time, bpm, start, end } or null while the song stands. Returns true when the song has jumped. */
  set(clock, now) {
    const old = this.clock;
    if (!clock) { this.clock = null; return Boolean(old); }
    const next = { ...clock, frame: clock.time * this.rate }, expected = old && this.beatAt(now);
    this.clock = next;
    if (!old || Math.abs(expected - this.beatAt(now)) * ((this.rate * 60) / next.bpm) >= this.rate * NEAR) return true;
    // The loop comes round as announced: nothing has moved. The old anchor stays, so nothing is rounded twice either.
    const same = (this.tempo || old.bpm === next.bpm) && old.start === next.start && old.end === next.end;
    Object.assign(next, same ? { frame: old.frame, beats: old.beats } : { frame: now, beats: expected });
    return false;
  }

  /** Another map of the tempo: { base, beats, tempos, seconds }, or null. The song goes on from the beat it is at. */
  setTempo(tempo, now) {
    if (this.clock) this.clock = { ...this.clock, beats: this.beatAt(now), frame: now };
    this.tempo = tempo;
  }

  secondsTo(beat) {
    if (!this.tempo) return (beat * 60) / this.clock.bpm;
    const { base, beats, tempos, seconds } = this.tempo, i = lastUpTo(beats, beat);
    return i < 0 ? (beat * 60) / base : seconds[i] + ((beat - beats[i]) * 60) / tempos[i];
  }

  beatAfter(time) {
    if (!this.tempo) return (time * this.clock.bpm) / 60;
    const { base, beats, tempos, seconds } = this.tempo, i = lastUpTo(seconds, time);
    return i < 0 ? (time * base) / 60 : beats[i] + ((time - seconds[i]) * tempos[i]) / 60;
  }

  /** In seconds: where the song stood when the clock was set, how long until its loop ends, the loop's begin and length */
  way() {
    const { beats, start, end } = this.clock, from = this.secondsTo(beats), back = this.secondsTo(start || 0), loops = end !== null && end !== undefined && end > (start || 0) && beats < end;
    return { from, back, until: loops ? this.secondsTo(end) - from : Infinity, round: loops ? this.secondsTo(end) - back : Infinity };
  }

  beatAt(frame) {
    const { from, back, until, round } = this.way(), passed = (frame - this.clock.frame) / this.rate;
    return this.beatAfter(passed < until ? from + passed : back + ((passed - until) % round));
  }

  /** Calls back with every note of `list` (in order, with `beat`) that falls on the frames from..to, loop included: (note, frame). */
  each(list, from, to, visit) {
    const { clock } = this;
    if (!clock || !list.length) return;
    const { from: zero, back, until, round } = this.way(), frame = Math.max(from, Math.ceil(clock.frame - 0.5)), first = (frame - 1 - clock.frame) / this.rate, last = (to - clock.frame) / this.rate;
    for (let turn = first < until ? 0 : 1 + Math.floor((first - until) / round); ; turn++) {
      const begin = turn ? until + (turn - 1) * round : 0, shift = begin - (turn ? back : zero);
      if (begin > last) return;
      for (let i = firstFrom(list, Math.max(this.beatAfter(first - shift), turn ? clock.start || 0 : -Infinity) - 1e-9); i < list.length; i++) {
        const { beat } = list[i];
        if (until < Infinity && beat >= clock.end - 1e-9) break;
        const at = Math.round(clock.frame + (this.secondsTo(beat) + shift) * this.rate);
        if (at >= to) return;
        if (at >= frame) visit(list[i], at);
      }
      if (until === Infinity) return;
    }
  }
}
