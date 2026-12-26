import { SupersawOscillator } from './SupersawOscillator.js';
import { clampedValue } from './modulation/VoiceModulation.js';

/**
 * One oscillator that glides from one waveform to another. Both run at the same pitch and start together,
 * so mixing them gives every shape in between rather than two sounds side by side.
 * The second one starts when it is first heard; until then it costs nothing (`eager` starts it right away,
 * for when something has to be connected to both).
 */
export class MorphOscillator {
  constructor(context, frequency, { waveform, waveformB, morph = 0, moving = false, eager = moving, random = Math.random, ...options }) {
    this.context = context;
    this.frequency = frequency;
    this.voices = options.voices || 1;
    // The same tiny detuning on both sides keeps the pair in step
    this.options = { ...options, voices: this.voices, jitter: Array.from({ length: this.voices }, () => (this.voices > 1 ? (random() - 0.5) * 3 : 0)) };
    this.waveforms = [waveform, waveformB];
    this.morph = morph;
    this.moving = moving;
    this.eager = eager;
    this.parts = [];
    this.position = null;
    this.output = context.createGain();
    this.gains = [context.createGain(), context.createGain()];
    this.gains.forEach((gain) => gain.connect(this.output));
  }

  _add(index, time) {
    const part = new SupersawOscillator(this.context, this.frequency, { ...this.options, waveform: this.waveforms[index] });
    part.output.connect(this.gains[index]);
    part.start(time);
    this.parts[index] = part;
  }

  start(time) {
    this._add(0, time);
    if (this.eager || this.morph > 0) this._add(1, time);
    if (this.moving) {
      this.position = clampedValue(this.context, this.morph, time, [[this.gains[0].gain, [1, 1, 0]], [this.gains[1].gain, [0, 0, 1]]]);
    } else {
      this.gains[0].gain.setValueAtTime(1 - this.morph, time);
      this.gains[1].gain.setValueAtTime(this.morph, time);
    }
  }

  /** The oscillators inside, for pitch and FM. */
  get oscillators() {
    return this.parts.flatMap((part) => part.oscillators);
  }

  get cents() {
    return this.parts.flatMap((part) => part.cents);
  }

  setMorph(morph) {
    const now = this.context.currentTime;
    this.morph = morph;
    if (morph > 0 && !this.parts[1]) this._add(1, now);
    if (this.position) this.position.offset.setTargetAtTime(morph, now, 0.015);
    else this.gains.forEach((gain, i) => gain.gain.setTargetAtTime(i ? morph : 1 - morph, now, 0.015));
  }

  setFrequency(frequency, time, glide) {
    this.frequency = frequency;
    this.parts.forEach((part) => part.setFrequency(frequency, time, glide));
  }

  setDetune(detune, baseDetune) {
    Object.assign(this.options, { detune, baseDetune });
    this.parts.forEach((part) => part.setDetune(detune, baseDetune));
  }

  stop(time) {
    this.parts.forEach((part) => part.stop(time));
    this.position?.stop(time);
  }

  disconnect() {
    this.parts.forEach((part) => part.disconnect());
    this.position?.disconnect();
    this.gains.forEach((gain) => gain.disconnect());
    this.output.disconnect();
  }
}
