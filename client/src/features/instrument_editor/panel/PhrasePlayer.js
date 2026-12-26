const AHEAD = 0.15; // seconds: how early a note is handed over
const TICK = 30; // ms

/**
 * Plays a phrase on a running instrument, note by note as the studio would, once from the moment it is asked.
 * Asked again while it plays, the music goes on where it is, so the sounds under it can be compared.
 *
 * @param instrument  () => the instrument now, or null when it is gone: it is replaced while it plays
 */
export class PhrasePlayer {
  constructor({ context, instrument, onEnd }) {
    Object.assign(this, { context, instrument, onEnd, ends: [] });
  }

  get playing() { return Boolean(this.timer); }

  /** @param phrase { seconds, notes: [{ t, d, n, v }] } */
  play({ notes, seconds }) {
    const now = this.context.currentTime;
    const tune = JSON.stringify(notes);
    if (this.playing && tune === this.tune) {
      this.until = now + seconds;
      return;
    }
    this.ends.splice(0).forEach(({ n }) => this.instrument()?.noteOff(n, now));
    Object.assign(this, { tune, notes, seconds, start: now + 0.05, next: 0 });
    this.until = this.start + seconds;
    this.timer ||= setInterval(() => this._run(), TICK);
    this._run();
  }

  stop() {
    if (!this.playing) return;
    this.instrument()?.stopAll();
    this._end();
  }

  _run() {
    const instrument = this.instrument();
    if (!instrument) return this._end();
    const horizon = this.context.currentTime + AHEAD;
    for (;;) {
      const note = this.notes[this.next % this.notes.length];
      const at = this.start + Math.floor(this.next / this.notes.length) * this.seconds + note.t;
      const over = at >= this.until - 0.001;
      const [end] = this.ends;
      if (end && (over || end.at <= at)) {
        if (end.at >= horizon) return undefined;
        instrument.noteOff(end.n, end.at);
        this.ends.shift();
      } else if (over) {
        return this._end();
      } else {
        if (at >= horizon) return undefined;
        const held = this.ends.findIndex(({ n }) => n === note.n);
        if (held >= 0) instrument.noteOff(this.ends.splice(held, 1)[0].n, at); // the key goes up before it goes down again
        instrument.noteOn(note.n, note.v, at);
        this.ends.push({ n: note.n, at: at + note.d });
        this.ends.sort((a, b) => a.at - b.at);
        this.next++;
      }
    }
  }

  _end() {
    clearInterval(this.timer);
    this.timer = null;
    this.ends = [];
    this.onEnd?.();
  }
}

/** The same phrase without the bars of rest before its first note. */
export function fromFirstNote({ notes, seconds }) {
  const first = Math.min(...notes.map(({ t }) => t));
  return { seconds: Math.max(1, seconds - first), notes: notes.map((note) => ({ ...note, t: note.t - first })) };
}
