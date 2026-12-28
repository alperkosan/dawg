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
    this.told = -1; // frame up to which the notes have been told; -1: look where the song is
  }

  know(turns) { this.turns = turns?.length ? turns : null; this.told = -1; }

  clock(clock, tempo, now) {
    if (tempo !== undefined && tempo !== this.song.tempo) { this.song.setTempo(tempo, now); this.told = -1; }
    if (this.song.set(clock, now)) this.told = -1;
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
    if (!turns || !song.clock) { if (this.told !== -1 || !echo.toGate) echo.setGate(true); this.told = -1; return; }
    const end = now + frames + ahead;
    // Told anew, or woken from the silence between two notes
    if (this.told < now + ahead) { echo.setGate(this.at(song.beatAt(Math.max(now, song.clock.frame) + ahead))); this.told = now + ahead; }
    song.each(turns, this.told, end, ({ open }, frame) => echo.turn(open, frame - now));
    this.told = end;
  }
}
