/**
 * Only chosen notes echo: opens and closes the way into the line with the notes of the song.
 *
 * `turns`: [{ beat, open }] in order, where the choice changes: a chosen note opens, the next one that is not chosen closes. Null: everything
 * echoes. While the song stands nobody knows what is played, so everything echoes too: a keyboard is heard as it is set.
 */
import { SongClock } from '../song-clock.js';

const AHEAD = 0.006; // seconds: the way in has to be open when the note begins

export class NoteGate {
  constructor(rate) {
    this.rate = rate;
    this.song = new SongClock(rate);
    this.turns = null;
    this.jump = true;
    this.told = -1; // frame up to which the notes have been told; -1: look where the song is
  }

  know(turns) { this.turns = turns?.length ? turns : null; this.plan(); }

  clock(clock, tempo, now) {
    if (tempo !== undefined && tempo !== this.song.tempo) { this.song.setTempo(tempo, now); this.told = -1; }
    const old = this.song.clock;
    if (this.song.set(clock, now)) { this.jump = true; this.told = -1; }
    if (old?.start !== clock?.start || old?.end !== clock?.end) this.plan();
    else if (old?.bpm !== clock?.bpm && !this.song.tempo) this.told = -1;
  }

  // A rest at the loop start must not inherit the last note of the previous round.
  plan() {
    this.told = -1;
    this.list = this.turns;
    const { start = 0, end } = this.song.clock || {};
    if (!this.turns || !(end > start)) return;
    const i = this.turns.findIndex((turn) => turn.beat >= start);
    if (this.turns[i]?.beat === start) return;
    this.list = this.turns.slice();
    this.list.splice(i < 0 ? this.list.length : i, 0, { beat: start, open: this.at(start) });
  }

  /** Is the way in open at this beat? */
  at(beat) {
    let open = false;
    for (const turn of this.turns) { if (turn.beat > beat + 1e-6) break; open = turn.open; }
    return open;
  }

  /** Tells `echo` what turns in this block or just after it */
  tell(echo, now, frames) {
    const { turns, song, rate } = this, ahead = Math.ceil(AHEAD * rate);
    if (!turns || !song.clock) { if (echo.gates.length || !echo.toGate) echo.setGate(true); this.told = -1; return; }
    const end = now + frames + ahead;
    // Told anew, or woken from the silence between two notes
    if (this.told < now + ahead) {
      const frame = Math.round(song.clock.frame), open = this.at(song.beatAt(Math.max(now, song.clock.frame)));
      if (this.jump && frame > now) {
        // An announced jump lands at the anchor, not when the message happens to arrive.
        echo.setGate(echo.toGate);
        echo.turn(open, frame - now);
      } else echo.setGate(open, this.jump || this.told >= 0 || !echo.used);
      this.jump = false;
      this.told = now;
    }
    song.each(this.list, this.told, end, ({ open }, frame) => echo.turn(open, frame - now));
    this.told = end;
  }
}
