import { holdParam, rampParam } from '../../utils/paramRamp.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { ZenithSynthInstrument } from '../synth/ZenithSynthInstrument.js';
import { backLead, backPatch, canHaveBack, usable } from './back.js';

const SMOOTH = 0.02;
const HAND_OVER = 0.09; // the old sound fades while the new one takes its notes
const TAIL_MS = 900;
const linear = (db) => 10 ** (db / 20);

/**
 * A recording with a synth behind it, played as one instrument.
 *
 *   front ─────────┐
 *   back ── gate ──┴─ mix ── AutomationStage ── mixer
 *
 * The recording sounds when it is asked to. The synth is asked a little earlier, by its own delay, so both
 * fall on the beat; played by hand there is no earlier, and its slow start hides the few milliseconds.
 */
export class LayeredInstrument extends BaseInstrument {
  constructor(front, back) {
    super(front.data, front.audioContext);
    this.front = front;
    this.back = null;
    this.lead = 0; // seconds
    this.alone = false;
    this.lowLoad = false;
    this.activeNotes = front.activeNotes;
    this.behind = new Map(); // key -> the note the synth plays for it
    this.isMuted = Boolean(front.isMuted);
    this.mix = this.audioContext.createGain();
    // A running instrument keeps its place in the mixer; only what leads up to its stage changes
    const stage = front.automation;
    front.toneFilter.disconnect();
    front.toneFilter.connect(this.mix);
    if (stage) this.mix.connect(stage.input);
    this.output = stage ? stage.output : this.mix;
    this.automation = stage;
    this._isInitialized = true;
    this.setBack(back);
  }

  /** Shared by both, so the pitch wheel bends them together. */
  get automation() { return this._stage; }
  set automation(stage) {
    this._stage = stage;
    if (this.front) this.front.automation = stage;
    if (this.back) this.back.automation = stage;
  }

  /* What the studio looks up on a sampler is the recording's */
  get multiSamples() { return this.front.multiSamples; }
  get sampleBuffers() { return this.front.sampleBuffers; }
  get voicePool() { return this.front.voicePool; }
  get velocityCurveType() { return this.front.velocityCurveType; }
  set velocityCurveType(x) { this.front.velocityCurveType = x; }
  get timeStretcher() { return this.front.timeStretcher; }
  set timeStretcher(x) { this.front.timeStretcher = x; }
  get timeStretchEnabled() { return this.front.timeStretchEnabled; }
  set timeStretchEnabled(x) { this.front.timeStretchEnabled = x; }
  get capabilities() { return this.front.capabilities; }
  getSampleInfo(note) { return this.front.getSampleInfo(note); }

  /** The tails that Stop has to clear are the synth's. */
  get effects() { return this.back?.effects; }
  get isPlaying() { return this.front.isPlaying || Boolean(this.back?.isPlaying); }

  /** Another sound, or the same one in another place. A new sound takes over the keys that are down. */
  setBack(settings) {
    const before = this.settings;
    this.settings = settings;
    const patch = backPatch(settings);
    if (this.back && before.presetName === settings.presetName && before.voicing === settings.voicing && before.fit.octave === settings.fit.octave) {
      this.back.updateParameters(moving(patch));
      return this._levels();
    }
    const old = this.back && { back: this.back, gate: this.gate };
    const { audioContext: context } = this;
    const { presetName, voicing, fit } = settings;
    const back = new ZenithSynthInstrument({ id: this.id, name: presetName, type: 'zenith', presetName, voicing, ...patch }, context);
    back.initialize();
    settleTone(back.effects.eq, patch.effects.eq, context.currentTime);
    if (this.polyphony) back.setMaxPolyphony(this.polyphony);
    if (this.lowLoad) back.setLowLoadMode(true);
    back.automation = this.automation;
    this.back = back;
    this.lead = backLead(settings, context.sampleRate) / context.sampleRate;
    this.gate = context.createGain();
    this.gate.gain.value = this._backGain();
    back.output.connect(this.gate);
    this.gate.connect(this.mix);
    this._levels();

    const now = context.currentTime;
    const down = [...this.activeNotes].filter(([, { velocity }]) => velocity !== undefined);
    for (const [note, { startTime, velocity }] of down) {
      const attack = Math.max(0.05, fit.attack - Math.max(0, now - startTime));
      back.updateParameters(moving(backPatch({ ...settings, fit: { ...fit, attack } })));
      if (this._backGain()) back.noteOn(this._behind(note), velocity, Math.max(now + 0.01, startTime - this.lead));
    }
    if (down.length) back.updateParameters(moving(patch));
    if (old) fadeAway(old, now);
  }

  /** The recording by itself again, for good: the synth fades and the sampler goes on. */
  release() {
    const { front, back, gate, audioContext: context } = this;
    this.listenToFront(false);
    this.mix.gain.setTargetAtTime(1, context.currentTime, SMOOTH);
    fadeAway({ back, gate }, context.currentTime);
    front.isMuted = Boolean(this.isMuted);
    front.output = this.output; // it may have been made with the synth, and never had a way to the mixer of its own
    return front;
  }

  /** While held: only the recording, with its own envelope, exactly as loud as both are together. */
  listenToFront(on) {
    if (on === this.alone) return;
    this.alone = on;
    this.front.data = on ? { ...this.data, ...this.settings.front } : this.data;
    this._reshape();
    this._levels();
  }

  _backGain() {
    return this.settings.amount > 0 && !this.alone && !this.isMuted ? linear(this.settings.fit.level) : 0;
  }

  _levels() {
    const now = this.audioContext.currentTime;
    const { gain } = this.mix;
    if (now === 0) gain.value = linear(this.settings.fit.gain); // an export starts right away
    else gain.setTargetAtTime(this.alone ? 1 : linear(this.settings.fit.gain), now, SMOOTH);
    this.gate.gain.setTargetAtTime(this._backGain(), now, 0.008);
  }

  /** Keys that are down follow the envelope while it is being set, instead of from the next note on. */
  _reshape() {
    const now = this.audioContext.currentTime;
    const { envelopeEnabled, attack = 0, decay = 0, sustain = 100 } = this.front.data;
    const [rise, fall, rest] = envelopeEnabled ? [attack / 1000, decay / 1000, sustain / 100] : [0, 0, 1];
    const from = now + 0.03;
    this.front.voicePool.activeVoices.forEach((voices) => voices.forEach((voice) => {
      const age = from - voice.startTime - rise;
      if (!voice.isActive || voice.startTime > now || age <= 0) return;
      const { gain } = voice.envelopeGain;
      holdParam(gain, now, now);
      rampParam(gain, age < fall ? 1 - ((1 - rest) * age) / fall : rest, from);
      if (age < fall) rampParam(gain, rest, from + fall - age);
    }));
  }

  /** The synth follows the recording's Pitch, and keeps its own octave. */
  _behind(midiNote) {
    const note = midiNote + 12 * this.settings.fit.octave + Math.round(this.data.pitch || 0);
    this.behind.set(midiNote, note);
    return note;
  }

  noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
    const now = this.audioContext.currentTime;
    const time = startTime ?? now;
    if (this.data.cutItself === true) this.back.activeNotes.forEach((_, note) => this.back.noteOff(note, Math.max(now, time - this.lead)));
    this.front.noteOn(midiNote, velocity, time, extendedParams);
    if (this.settings.amount > 0) this.back.noteOn(this._behind(midiNote), velocity, Math.max(now, time - this.lead), extendedParams);
  }

  noteOff(midiNote = null, stopTime = null, releaseVelocity = null) {
    const now = this.audioContext.currentTime;
    const time = stopTime ?? now;
    this.front.noteOff(midiNote, time, releaseVelocity);
    const behind = midiNote === null ? null : this.behind.get(midiNote);
    if (behind !== undefined) this.back.noteOff(behind, Math.max(now, time - this.lead), releaseVelocity);
  }

  allNotesOff(time = null, fadeTime = null) {
    this.front.allNotesOff(time, fadeTime);
    this.back.allNotesOff(time);
  }

  stopAll() {
    this.front.stopAll();
    this.back.stopAll();
  }

  choke(time) {
    this.front.choke(time);
    this.back.noteOff(null, time);
  }

  setMute(isMuted) {
    this.isMuted = Boolean(isMuted);
    this.front.setMute(isMuted);
    this._levels();
  }

  setMaxPolyphony(maxVoices) {
    this.polyphony = maxVoices;
    this.front.setMaxPolyphony(maxVoices);
    this.back.setMaxPolyphony(maxVoices);
  }

  setLowLoadMode(enabled) {
    this.lowLoad = Boolean(enabled);
    this.back.setLowLoadMode(enabled);
  }

  setExpression(values) { this.back.setExpression(values); }
  updateBPM(bpm) { this.back.updateBPM(bpm); }
  onLoopRestart(time, step) { this.back.onLoopRestart(time, step); }
  disposeFinishedVoices(time) { this.back.disposeFinishedVoices(time); }

  /** The recording's own settings. A change of the back goes through `withBack`. */
  updateParameters(params) {
    if (this.alone) this.listenToFront(false);
    this.front.updateParameters(params);
    if (['envelopeEnabled', 'attack', 'decay', 'sustain'].some((key) => params[key] !== undefined)) this._reshape();
  }

  /** When the notes that sound now began, in seconds of the context. */
  soundingSince() {
    const now = this.audioContext.currentTime;
    const { activeVoices, releaseQueue } = this.front.voicePool;
    const ringing = [...activeVoices.values()].flatMap((voices) => [...voices]).filter((voice) => voice.isActive);
    return [...ringing, ...releaseQueue.filter(({ endTime }) => endTime > now).map(({ voice }) => voice)]
      .map(({ startTime }) => startTime).filter((start) => start <= now);
  }

  dispose() {
    this.stopAll();
    const stage = this.automation;
    this.automation = null; // or each of the two would take it down
    this.back.dispose();
    this.gate.disconnect();
    this.front.dispose();
    this.mix.disconnect();
    stage?.dispose();
    this._isInitialized = false;
  }
}

/** What the handle moves; the routes stay as the sound was made. */
const moving = ({ amplitudeEnvelope, filterEnvelope, effects }) => ({ amplitudeEnvelope, filterEnvelope, effects });

/** The tone controls glide to their place; a new sound has to start in it, or its first note clicks. */
function settleTone(eq, wanted, now) {
  for (const band of ['low', 'mid', 'high']) {
    for (const [param, value] of [[eq[band].gain, wanted[band]], [eq[band].frequency, wanted[`${band}Freq`]]]) {
      if (value === undefined) continue;
      param.cancelScheduledValues(now);
      param.setValueAtTime(value, now);
    }
  }
}

function fadeAway({ back, gate }, now) {
  gate.gain.cancelScheduledValues(now);
  gate.gain.setTargetAtTime(0, now, HAND_OVER);
  setTimeout(() => {
    back.automation = null; // still in use by the one that stays
    back.dispose();
    gate.disconnect();
  }, TAIL_MS);
}

/**
 * The instrument with this back: the same one when nothing has to change, one with a synth behind it, or
 * the recording alone again. Whoever holds the instrument keeps what is returned.
 */
export function withBack(instrument, back) {
  const layered = instrument instanceof LayeredInstrument;
  if (!usable(back)) return layered ? instrument.release() : instrument;
  if (!layered) return instrument.toneFilter && canHaveBack(instrument.data) ? new LayeredInstrument(instrument, back) : instrument;
  instrument.setBack(back);
  return instrument;
}
