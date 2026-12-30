import { roundToSample } from '../../../core/utils/SampleAccurateTime.js';
import { playedLevels, usable, VoiceModulation } from '../../synth/modulation/VoiceModulation.js';
import { noteRandom } from '../../synth/noteRandom.js';
import { ZenithSynth } from '../../synth/ZenithSynth.js';
import { ZenithSynthInstrument } from '../synth/ZenithSynthInstrument.js';
import { backStrength } from './back.js';
import { canRecord, filterRoutes, openBank, oscillatorsOf, PLAYED, toneOf, toneRoutes } from './noteBank.js';

const HAND_OVER = 0.06; // seconds from the recording to the oscillators
const QUIET_MS = 700; // without a turn of a dial, and the sound is recorded again
const WORTH = 6; // oscillators a note needs to have before recording it saves anything to speak of
const RISE = Float32Array.from({ length: 33 }, (_, i) => Math.sin((i / 32) * (Math.PI / 2)));
const FALL = RISE.slice().reverse();

/** Does a route do anything at these levels? One that rests is not built: it would cost a third of the voice. */
const heard = (levels) => ({ source, amount }) => amount && levels[source] !== 0;

/** The routes of the filter and those of the oscillators, each from when there is something for them to do. */
class Routes {
  filter = null;
  tone = null;

  _both(name, ...args) {
    this.filter?.[name](...args);
    this.tone?.[name](...args);
  }

  setSlots(slots) {
    this.filter?.setSlots(filterRoutes(slots));
    return this.tone ? this.tone.setSlots(toneRoutes(slots)) : true;
  }

  setLevels(levels) { this._both('setLevels', levels); }
  setLfo(index, lfo) { this._both('setLfo', index, lfo); }
  release(time) { this._both('release', time); }
  stop(time) { this._both('stop', time); }
  disconnect() { this._both('disconnect'); }
}

/**
 * A Nova voice whose oscillators are a recording; everything from the filter on is Nova's own. Once something is moved
 * that is in the recording, real oscillators take over in the middle of the note.
 */
class RecordedVoice extends ZenithSynth {
  constructor(context, recording) {
    super(context);
    this.recording = recording;
  }

  _makeTone(time, note) {
    if (!this.recording) return super._makeTone(time, note);
    const { context, recording: { buffer, loopStart, loopEnd } } = this;
    const source = context.createBufferSource();
    Object.assign(source, { buffer, loop: true, loopStart, loopEnd });
    const speed = 2 ** ((this.currentNote - this.recording.note + this._drift / 100) / 12);
    source.playbackRate.value = speed; // see SingleSampleInstrument
    source.playbackRate.setValueAtTime(speed, time);
    const gain = context.createGain();
    source.connect(gain);
    source.start(roundToSample(context, time));
    this.oscillators = [source, null, null, null];
    this.oscillatorGains = [gain];
    this.sound = this._tone();
    this.begun = { ...note, time };
  }

  _driveInto(filter, routed) {
    if (!this.recording) return super._driveInto(filter, routed);
    this.oscillatorGains[0].connect(filter);
    // Once in 128 samples is often enough for a filter that takes its time, and half the price
    for (const param of [this.filter, this.filter2].flatMap((f) => (f ? [f.frequency, f.detune, f.Q, f.gain] : []))) {
      try { param.automationRate = 'k-rate'; } catch { /* then as it was */ }
    }
  }

  _modulationTargets() {
    const targets = super._modulationTargets();
    return this.recording ? Object.fromEntries(Object.entries(targets).filter(([name]) => name === 'filter.cutoff' || name === 'filter.resonance')) : targets;
  }

  _startRoutes(time, { levels }) {
    this.levels = levels;
    this._modulation = new Routes();
    this._wakeFilter();
  }

  /** What the recording was made from, as far as this voice knows. */
  _tone() {
    const { voicing, oscillatorSettings: oscillators, filterSettings: filter, modSlots: modulation, _lfos } = this;
    return toneOf({ voicing, oscillators, filter, modulation, lfos: _lfos?.map((lfo) => lfo.getSettings()) });
  }

  /** The oscillators of this note, from now on: the recording fades while they come up. */
  _goLive() {
    const { context, begun } = this;
    const [source] = this.oscillators;
    const [gain] = this.oscillatorGains;
    const time = Math.max(context.currentTime, begun.time);
    const end = time + HAND_OVER;
    const random = noteRandom(this.number, this.currentNote);
    random(); // the first one is the drift
    this.recording = null;
    this.oscillators = [null, null, null, null];
    this.oscillatorGains = [];
    const routed = new Set(usable(this.modSlots).map((slot) => slot.destination));
    this._makeTone(time, { ...begun, routed, random, age: time - begun.time });

    const coming = context.createGain();
    coming.gain.setValueAtTime(0, 0);
    coming.connect(this.filter);
    this._driveInto(coming, routed);
    const slots = toneRoutes(this.modSlots);
    if (slots.length) {
      const both = this._modulation;
      super._startRoutes(time, { velocity: this.currentVelocity, levels: this.levels, routed, slots });
      both.tone = this._modulation;
      this._modulation = both;
    }
    this._pitch.join(this.oscillators.flatMap((osc) => osc?.oscillators || (osc?.detune ? [osc] : [])).concat(this.fmOsc || []).map((osc) => osc.detune));
    coming.gain.setValueCurveAtTime(RISE, time, HAND_OVER);
    gain.gain.setValueCurveAtTime(FALL, time, HAND_OVER);
    source.stop(end);
    this.leaving = [source, gain, coming];
  }

  /** After a change: a note that sounds follows it, with oscillators if it has to. */
  _keepUp() {
    if (this.recording && this.isPlaying && this._tone() !== this.sound) this._goLive();
  }

  setOscillator(index, settings) {
    if (!this.recording) return super.setOscillator(index, settings);
    Object.assign(this.oscillatorSettings[index], settings);
    this._keepUp();
  }

  setFilter(settings) {
    super.setFilter(settings);
    this._keepUp();
  }

  setLFO(index, settings) {
    super.setLFO(index, settings);
    this._keepUp();
  }

  setRoutes(slots) {
    super.setRoutes(slots);
    if (!this.isPlaying) return;
    this._wakeFilter();
    this._keepUp();
  }

  setExpression(values) {
    if (!this.isPlaying) return super.setExpression(values);
    const levels = playedLevels(values);
    if (this.recording && toneRoutes(this.modSlots).some(({ source, amount }) => amount && levels[source])) this._goLive();
    const from = this.levels;
    this.levels = { ...from, ...levels };
    this._wakeFilter(from);
    super.setExpression(values);
  }

  /** The routes of the filter, once one of them stops resting. */
  _wakeFilter(levels = this.levels) {
    const slots = filterRoutes(this.modSlots);
    if (this._modulation.filter || !slots.some(heard(this.levels))) return;
    this._modulation.filter = new VoiceModulation(this.context, {
      time: Math.max(this.context.currentTime, this.begun.time),
      slots, levels, velocity: this.currentVelocity, lfos: this.lfos,
      envelopes: { env_1: this.filterEnvelope, env_2: this.amplitudeEnvelope },
      targets: this._modulationTargets()
    });
  }

  updateBPM(bpm) {
    super.updateBPM(bpm);
    this._keepUp();
  }

  cleanup() {
    super.cleanup();
    this.leaving?.forEach((node) => node.disconnect());
    this.leaving = null;
  }
}

/**
 * Nova, played from recordings wherever there is one, and live wherever there is none: while they are being made, while
 * a dial that is in them is turning, and for the sounds noteBank.js leaves alone.
 */
export class RecordedSynth extends ZenithSynthInstrument {
  notes = [];

  /** Is it worth it for this sound? */
  _records() {
    // A loop groups nearby keys and velocities and rounds unison frequencies to close the seam.
    // Reserve that approximation for the expensive wide unison stacks and explicit low-load playback.
    return (this.lowLoadMode || this._hasWideUnison()) && !this._isOfflineContext()
      && canRecord(this.preset) && oscillatorsOf(this.preset) >= WORTH;
  }

  setLowLoadMode(enabled) {
    super.setLowLoadMode(enabled);
    this._changed();
  }

  /** Which notes the channel plays: keys, or [key, velocity]. Resolves when they will be played from recordings. */
  prepare(notes) {
    this.notes = notes;
    if (this.sound === undefined) this._follow();
    return this.bank?.prepare(notes);
  }

  /** The recordings that belong to the sound as it is now, once it has been like this for a while. */
  _follow(patience = 0) {
    const sound = this._records() ? toneOf(this.preset) : null;
    if (sound === this.sound) return;
    this.sound = sound;
    this.bank?.release();
    this.bank = null;
    clearTimeout(this.quiet);
    const open = () => {
      this.bank = openBank(this.preset, this.audioContext.sampleRate);
      this.bank.prepare(this.notes);
    };
    if (sound && patience) this.quiet = setTimeout(open, patience);
    else if (sound) open();
  }

  /** Only an instrument whose notes are known records: a sound that is just tried out does not. */
  _changed() {
    if (this.sound !== undefined) this._follow(QUIET_MS);
  }

  updateParameters(updates) {
    super.updateParameters(updates);
    this._changed();
  }

  setPreset(presetName) {
    super.setPreset(presetName);
    this._changed();
  }

  updateBPM(bpm) {
    super.updateBPM(bpm);
    this._changed();
  }

  _newVoice(midiNote, velocity, params) {
    const { modWheel, aftertouch } = params || {};
    const pressed = toneRoutes(this.preset.modulation).some(({ source, amount }) => amount && { mod_wheel: modWheel, aftertouch }[source]);
    const recording = pressed ? null : this.bank?.find(midiNote, velocity);
    return recording ? new RecordedVoice(this.audioContext, recording) : super._newVoice(midiNote);
  }

  dispose() {
    clearTimeout(this.quiet);
    this.bank?.release();
    this.bank = null;
    super.dispose();
  }
}

/** The synth behind a recording. How hard a key is hit moves its level and not its colour, so one strength does for all. */
export class BackSynth extends RecordedSynth {
  _records() {
    return canRecord(this.preset);
  }

  /** Once the sound has been set. `home` is the key around which it will be played. Resolves when that is recorded. */
  record(home) {
    this._follow();
    return this.bank && !this._isOfflineContext() ? this.bank.prepareAround(home) : null;
  }

  _newVoice(midiNote, velocity, params) {
    const voice = super._newVoice(midiNote, PLAYED, params);
    if (!this.sound) return voice;
    const { noteOn } = voice;
    voice.noteOn = (note, _, time, ...rest) => {
      noteOn.call(voice, note, PLAYED, time, ...rest);
      voice.masterGain.gain.setValueAtTime(voice.masterVolume * (backStrength(velocity) / backStrength(PLAYED)), time ?? voice.context.currentTime);
    };
    return voice;
  }
}
