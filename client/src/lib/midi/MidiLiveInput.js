/**
 * Plays the connected MIDI keyboards on one instrument, whether or not the song runs
 * or is being recorded. Knows nothing about stores or the engine: both are handed in.
 */
const WHEEL = 1;
const SUSTAIN = 64;
const SILENCE = new Set([120, 123]); // all sound off, all notes off

export class MidiLiveInput {
  /**
   * @param {object} deps
   * @param {MIDIDeviceManager} deps.manager
   * @param {() => string|null} deps.getTarget instrument for the next note
   * @param {(instrumentId: string, pitch: number, velocity: number, params?: object) => void} deps.noteOn velocity 0-1
   * @param {(instrumentId: string, pitch: number) => void} deps.noteOff
   * @param {(instrumentId: string, values: object) => void} [deps.express] wheel or pressure moved, 0-127
   */
  constructor({ manager, getTarget, noteOn, noteOff, express }) {
    Object.assign(this, { manager, getTarget, noteOn, noteOff, express });
    this.wheel = 0;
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
    else if (event.type === 'controlChange' && event.controller === WHEEL) {
      this.wheel = event.value;
      this._express({ modWheel: event.value });
    } else if (event.type === 'channelAftertouch' || event.type === 'polyAftertouch') this._express({ aftertouch: event.pressure });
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
    this.noteOn(instrumentId, pitch, velocity, ...(this.wheel ? [{ modWheel: this.wheel }] : []));
  }

  _express(values) {
    new Set([...this.sounding.values()].map((note) => note.instrumentId)).forEach((id) => this.express?.(id, values));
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
