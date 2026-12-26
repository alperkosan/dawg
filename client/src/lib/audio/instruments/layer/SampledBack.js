import { recordingById } from '@/config/layers.js';
import { SampleLoader } from '../loaders/SampleLoader.js';
import { MultiSampleInstrument } from '../sample/MultiSampleInstrument.js';
import { backStrength } from './back.js';

const PLAYED = 100; // the strength at which a recording sounds as it was made
const VOICES = 24; // it lets go slowly, and a stolen voice would leave a hole behind the melody
const BEYOND = 5; // semitones a key may lie outside of what was recorded
const SMOOTH = 0.02;

/** What a back plays of a recording. One strength is enough: harder playing makes it louder, not another sound. */
const samplesBehind = (id) => recordingById(id).multiSamples
  .filter(({ velocityRange: r }) => !r || (r.min <= PLAYED && r.max >= PLAYED))
  .map(({ velocityRange, ...sample }) => sample); // eslint-disable-line no-unused-vars

/** [lowest, highest] key that was recorded. */
export function rangeOf(id) {
  const keys = recordingById(id).multiSamples.map(({ midiNote }) => midiNote);
  return [Math.min(...keys), Math.max(...keys)];
}

/** A choir has no bass: what lies too far outside is sung in the nearest octave that it has. */
export function withinRange(note, [low, high]) {
  if (note < low - BEYOND) return withinRange(note + 12, [low, high]);
  return note > high + BEYOND ? withinRange(note - 12, [low, high]) : note;
}

const nearest = (samples, note) => samples.reduce((best, { midiNote }) => (Math.abs(midiNote - note) < Math.abs(best - note) ? midiNote : best), Infinity);

/** The decoded recordings of a back, only those that `notes` need if they are known; null when it is no recording. */
export async function loadBack(back, context, notes = null) {
  if (!back?.recording) return null;
  let multiSamples = samplesBehind(back.recording);
  if (notes) {
    const range = rangeOf(back.recording);
    const used = new Set(notes.map((note) => nearest(multiSamples, withinRange(note + 12 * back.fit.octave, range))));
    multiSamples = multiSamples.filter(({ midiNote }) => used.has(midiNote));
  }
  return SampleLoader.preloadInstrument({ name: back.recording, multiSamples }, context);
}

/**
 * Recordings behind another recording, for LayeredInstrument to play as it plays a synth there.
 * Every key begins inside the part that is held, never at the start: the breath and the bow of the recording would
 * be a second beginning under the one in front. How it comes in is up to the envelope of the back alone.
 */
export class SampledBack extends MultiSampleInstrument {
  constructor({ id, recording, amplitudeEnvelope, effects }, context, buffers) {
    super({ id, name: recording, type: 'sample', multiSamples: samplesBehind(recording), envelopeEnabled: true, decay: 0, sustain: 100, releaseShape: 'natural' }, context, buffers || new Map());
    this.recording = recording;
    this.range = rangeOf(recording);
    this.ownPolyphony = VOICES;
    this.maxPolyphony = VOICES;
    this._shape(amplitudeEnvelope);
    this.tone = effects.eq;
  }

  async initialize() {
    super.initialize();
    const shelf = (type, gain, frequency) => {
      const filter = this.audioContext.createBiquadFilter();
      filter.type = type;
      filter.gain.value = gain;
      if (frequency) filter.frequency.value = frequency;
      return filter;
    };
    const { low, lowFreq, high, highFreq } = this.tone;
    this.low = shelf('lowshelf', low, lowFreq);
    this.high = shelf('highshelf', high, highFreq);
    this.output.connect(this.low).connect(this.high);
    this.output = this.high;
  }

  /** Resolves when the recordings are there; null when they already are. */
  record() {
    if (this.sampleBuffers.size) return null;
    return loadBack({ recording: this.recording }, this.audioContext).then((buffers) => {
      if (!this.voicePool) return; // gone meanwhile
      this.sampleBuffers = buffers;
      this.sampleMap = this._buildSampleMap();
    });
  }

  prepare() {}

  _mapTakes(samples, midiNote) {
    return super._mapTakes(samples, withinRange(midiNote, this.range));
  }

  /** Not every key begins in the same place of its loop, or a chord would sway as one. */
  _mapSample(sample, buffer, midiNote) {
    const { start, end } = sample.sustainLoop;
    return { ...super._mapSample(sample, buffer, midiNote), startAt: start + (end - start) * ((midiNote * 0.618034) % 1) };
  }

  _getSampleMapping(midiNote, velocity) {
    const mapping = super._getSampleMapping(midiNote, velocity);
    return mapping && { ...mapping, gain: mapping.gain * this.strength };
  }

  noteOn(midiNote, velocity = PLAYED, startTime = null, extendedParams = null) {
    this.strength = backStrength(velocity);
    // The wheel and the pressure belong to the recording in front
    super.noteOn(midiNote, PLAYED, startTime, extendedParams && { ...extendedParams, modWheel: undefined, aftertouch: undefined });
  }

  _shape({ attack, release }) {
    Object.assign(this.data, { attack: attack * 1000, release: release * 1000 });
  }

  /** What the handle moves: the envelope of the next notes, and the tone. */
  updateParameters({ amplitudeEnvelope, effects }) {
    this._shape(amplitudeEnvelope);
    const now = this.audioContext.currentTime;
    this.low.gain.setTargetAtTime(effects.eq.low, now, SMOOTH);
    this.high.gain.setTargetAtTime(effects.eq.high, now, SMOOTH);
  }

  dispose() {
    this.toneFilter?.disconnect();
    this.low?.disconnect();
    super.dispose();
  }

  /* Only a synth has these */
  setLowLoadMode() {}
  setExpression() {}
  updateBPM() {}
  disposeFinishedVoices() {}
}
