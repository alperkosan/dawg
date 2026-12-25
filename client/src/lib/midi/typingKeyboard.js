import { FIRST_PAD } from '@/lib/audio/instruments/sample/pads';

/**
 * The computer keyboard as a piano: two rows, laid out like the keys of a real one.
 * By position (`event.code`), so it is the same on a Turkish keyboard.
 * Knows nothing about stores or the engine: both are handed in.
 */
const ROWS = [
  'KeyZ KeyS KeyX KeyD KeyC KeyV KeyG KeyB KeyH KeyN KeyJ KeyM Comma KeyL Period Semicolon Slash',
  'KeyQ Digit2 KeyW Digit3 KeyE KeyR Digit5 KeyT Digit6 KeyY Digit7 KeyU KeyI Digit9 KeyO Digit0 KeyP'
];
const SEMITONES = Object.fromEntries(ROWS.flatMap((row, octave) => row.split(' ').map((code, i) => [code, octave * 12 + i])));

/** On a drum kit the left of the keyboard is the pads: four rows of four, laid out as on screen. */
const PADS = Object.fromEntries(['KeyZ KeyX KeyC KeyV', 'KeyA KeyS KeyD KeyF', 'KeyQ KeyW KeyE KeyR', 'Digit1 Digit2 Digit3 Digit4']
  .flatMap((row, y) => row.split(' ').map((code, x) => [code, FIRST_PAD + y * 4 + x])));

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9]
};

export class TypingKeyboard {
  /**
   * @param {object} deps
   * @param {() => string|null} deps.getTarget instrument for the next note
   * @param {() => {baseOctave: number, scale: string}} deps.getSettings
   * @param {(instrumentId: string) => boolean} [deps.hasPads] is it a drum kit?
   * @param {(instrumentId: string, pitch: number) => void} deps.noteOn
   * @param {(instrumentId: string, pitch: number) => void} deps.noteOff
   */
  constructor({ getTarget, getSettings, hasPads = () => false, noteOn, noteOff }) {
    Object.assign(this, { getTarget, getSettings, hasPads, noteOn, noteOff });
    this.held = new Map(); // key -> { instrumentId, pitch }
  }

  _pitch(code) {
    const { baseOctave = 4, scale } = this.getSettings();
    let semitone = SEMITONES[code];
    // A key outside the scale plays the note below it
    while (SCALES[scale] && !SCALES[scale].includes(semitone % 12)) semitone--;
    return Math.min(127, (baseOctave + 1) * 12 + semitone);
  }

  /** @returns {boolean} whether the key was a piano key */
  keyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const instrumentId = this.getTarget();
    const pads = instrumentId && this.hasPads(instrumentId);
    if (!(e.code in SEMITONES) && !(pads && e.code in PADS)) return false;
    e.preventDefault();
    if (e.repeat || this.held.has(e.code) || !instrumentId || (pads && !(e.code in PADS))) return true;
    const note = { instrumentId, pitch: pads ? PADS[e.code] : this._pitch(e.code) };
    this.held.set(e.code, note);
    this.noteOn(note.instrumentId, note.pitch);
    return true;
  }

  keyUp(e) {
    const note = this.held.get(e.code);
    if (!note) return false;
    this.held.delete(e.code);
    this.noteOff(note.instrumentId, note.pitch);
    return true;
  }

  releaseAll() {
    [...this.held.keys()].forEach((code) => this.keyUp({ code }));
  }
}
