/**
 * Plays the connected MIDI keyboards on one instrument, whether or not the song runs
 * or is being recorded. Knows nothing about stores or the engine: both are handed in.
 */
const SUSTAIN = 64;
const SILENCE = new Set([120, 123]); // all sound off, all notes off

export class MidiLiveInput {
  /**
   * @param {object} deps
   * @param {MIDIDeviceManager} deps.manager
   * @param {() => string|null} deps.getTarget instrument for the next note
   * @param {(instrumentId: string, pitch: number, velocity: number) => void} deps.noteOn velocity 0-1
   * @param {(instrumentId: string, pitch: number) => void} deps.noteOff
   */
  constructor({ manager, getTarget, noteOn, noteOff }) {
    Object.assign(this, { manager, getTarget, noteOn, noteOff });
    this.sounding = new Map(); // pitch -> { instrumentId, held }
    this.pedal = false;
    this.unsubscribe = null;
  }

  start() {
    this.unsubscribe ??= this.manager.subscribe((event) => this._handle(event));
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.releaseAll();
  }

  releaseAll() {
    this.pedal = false;
    [...this.sounding.keys()].forEach((pitch) => this._end(pitch));
  }

  _handle(event) {
    if (event.type === 'noteOn' && event.velocity > 0) this._press(event.note, event.velocity / 127);
    else if (event.type === 'noteOn' || event.type === 'noteOff') this._lift(event.note);
    else if (event.type === 'controlChange' && event.controller === SUSTAIN) this._setPedal(event.value >= 64);
    else if (event.type === 'controlChange' && SILENCE.has(event.controller)) this.releaseAll();
    // An unplugged keyboard never sends its note offs
    else if (event.type === 'deviceStateChange' && event.device.state === 'disconnected') this.releaseAll();
  }

  _press(pitch, velocity) {
    this._end(pitch);
    const instrumentId = this.getTarget();
    if (!instrumentId) return;
    this.sounding.set(pitch, { instrumentId, held: true });
    this.noteOn(instrumentId, pitch, velocity);
  }

  _lift(pitch) {
    const note = this.sounding.get(pitch);
    if (!note) return;
    note.held = false;
    if (!this.pedal) this._end(pitch);
  }

  _setPedal(down) {
    this.pedal = down;
    if (down) return;
    [...this.sounding].forEach(([pitch, note]) => { if (!note.held) this._end(pitch); });
  }

  /** On the instrument it started on, even if another one is chosen by now */
  _end(pitch) {
    const note = this.sounding.get(pitch);
    if (!note) return;
    this.sounding.delete(pitch);
    this.noteOff(note.instrumentId, pitch);
  }
}
