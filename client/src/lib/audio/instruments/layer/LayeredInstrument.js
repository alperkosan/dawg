import { holdParam, rampParam } from '../../utils/paramRamp.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { backLead, backPatch, canHaveBack, usable } from './back.js';
import { BackSynth } from './RecordedSynth.js';
import { SampledBack } from './SampledBack.js';

const SMOOTH = 0.02;
const HAND_OVER = 0.09; // the old sound fades while the new one takes its notes
const TAIL_MS = 900;
const linear = (db) => 10 ** (db / 20);

/**
 * A recording with a sound behind it, played as one instrument: a synth, or other recordings.
 *
 *   front ─────────┐
 *   back ── gate ──┴─ mix ── AutomationStage ── mixer
 *
 * The recording sounds when it is asked to. The synth is asked a little earlier, by its own delay, so both
 * fall on the beat; played by hand there is no earlier, and its slow start hides the few milliseconds.
 * Recordings behind have no delay, and are asked at the same time.
 */
export class LayeredInstrument extends BaseInstrument {
  /** @param {Map} [buffers] the recordings of the back, when they have been loaded */
  constructor(front, back, buffers = null) {
    super(front.data, front.audioContext);
    this.front = front;
    this.back = null;
    this.next = null; // the back that is getting ready to take over: { settings, back, gate }
    this.notes = []; // what the channel plays, see prepare
    this.settled = Boolean(front.automation); // it has been playing without a back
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
    this.setBack(back, buffers);
    this.settled = true;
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
  get arriving() { return this.front.arriving; }
  /** Does it still play a sound that has been changed for another one? */
  get settling() { return Boolean(this.next || this.arriving); }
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

  /**
   * Another sound, or the same one in another place. A new one takes over, keys that are down included, once its
   * notes are recorded or loaded; that takes a moment, in which the sound before it goes on. When the recordings in
   * front are changing too (see MultiSampleInstrument), both change together.
   */
  setBack(settings, buffers = null) {
    this.wanted = settings;
    if (this.next && !sameSound(this.next.settings, settings)) this._drop();
    const last = this.next || this;
    if (last.back && sameSound(last.settings, settings)) {
      if (last === this && this.front.arriving) {
        this._arrived().then(() => this.wanted === settings && this.setBack(settings));
        return;
      }
      last.settings = settings;
      last.back.updateParameters(moving(backPatch(settings)));
      if (last === this) this._levels();
      return;
    }
    const next = this._make(settings, buffers);
    if (!this.settings) this.settings = settings;
    // An instrument that was just made has nothing to go on with
    if (!(next.ready || this.front.arriving) || !this.settled) return this._takeOver(next);
    this.next = next;
    const ready = Promise.all([next.ready, next.back.prepare(this._keysBehind([...this.activeNotes.keys(), ...this.notes], settings))]);
    if (this.front.arriving) this.front.company = ready;
    ready.then(() => this._arrived()).then(() => this.next === next && this._takeOver(next));
  }

  /** Resolves when the recordings in front are the ones that were asked for last. */
  async _arrived() {
    while (this.front.arriving) await this.front.arriving;
  }

  _make(settings, buffers) {
    const { audioContext: context } = this;
    const { presetName, voicing, recording, fit } = settings;
    const patch = backPatch(settings);
    const back = recording
      ? new SampledBack({ id: this.id, recording, ...patch }, context, buffers)
      : new BackSynth({ id: this.id, name: presetName, type: 'zenith', presetName, voicing, ...patch }, context);
    back.initialize();
    if (back.effects) settleTone(back.effects.eq, patch.effects.eq, context.currentTime);
    const gate = context.createGain();
    gate.gain.value = 0;
    back.output.connect(gate);
    gate.connect(this.mix);
    return { settings, back, gate, ready: back.record(fit.home + 12 * fit.octave) };
  }

  _takeOver({ settings, back, gate }) {
    const { audioContext: context } = this;
    const old = this.back && { back: this.back, gate: this.gate };
    this.next = null;
    Object.assign(this, { settings, back, gate, lead: backLead(settings, context.sampleRate) / context.sampleRate });
    if (this.polyphony) back.setMaxPolyphony(this.polyphony);
    if (this.lowLoad) back.setLowLoadMode(true);
    back.automation = this.automation;
    gate.gain.value = this._backGain();
    this._levels();

    const now = context.currentTime;
    const { fit } = settings;
    const down = [...this.activeNotes].filter(([, { velocity }]) => velocity !== undefined);
    for (const [note, { startTime, velocity }] of down) {
      const attack = Math.max(0.05, fit.attack - Math.max(0, now - startTime));
      back.updateParameters(moving(backPatch({ ...settings, fit: { ...fit, attack } })));
      if (this._backGain()) this._playBehind(note, velocity, Math.max(now + 0.01, startTime - this.lead));
    }
    if (down.length) back.updateParameters(moving(backPatch(settings)));
    if (old) fadeAway(old, now);
  }

  /** The sound that was to come is not wanted any more. */
  _drop() {
    if (!this.next) return;
    this.next.back.dispose();
    this.next.gate.disconnect();
    this.next = null;
  }

  /** The recording by itself again, for good: the synth fades and the sampler goes on. */
  release() {
    const { front, back, gate, audioContext: context } = this;
    this.wanted = null;
    this._drop();
    this.listenToFront(false);
    this.mix.gain.setTargetAtTime(1, context.currentTime, SMOOTH);
    if (back) fadeAway({ back, gate }, context.currentTime);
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
    this.gate?.gain.setTargetAtTime(this._backGain(), now, 0.008);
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
  _behind(midiNote, { fit } = this.settings) {
    return midiNote + 12 * fit.octave + Math.round(this.data.pitch || 0);
  }

  /** The keys of these notes, with or without a velocity: the synth is always played with the same. */
  _keysBehind(notes, settings) {
    return [...new Set(notes.map((note) => this._behind([note].flat()[0], settings)))];
  }

  /** Resolves when the synth can play these notes from recordings; until then it plays them live. */
  prepare(notes) {
    this.notes = notes;
    const { back, settings } = this.next || this;
    return back?.prepare(this._keysBehind(notes, settings));
  }

  _playBehind(midiNote, velocity, time, extendedParams) {
    this.behind.set(midiNote, this._behind(midiNote));
    this.back.noteOn(this.behind.get(midiNote), velocity, time, extendedParams);
  }

  noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
    const now = this.audioContext.currentTime;
    const time = startTime ?? now;
    if (this.data.cutItself === true) this.back?.activeNotes.forEach((_, note) => this.back.noteOff(note, Math.max(now, time - this.lead)));
    this.front.noteOn(midiNote, velocity, time, extendedParams);
    if (this.back && this.settings.amount > 0) this._playBehind(midiNote, velocity, Math.max(now, time - this.lead), extendedParams);
  }

  passNote(midiNote, velocity) {
    this.front.passNote?.(midiNote, velocity);
    if (this.back && this.settings.amount > 0) this.back.passNote?.(this._behind(midiNote), velocity);
  }

  noteOff(midiNote = null, stopTime = null, releaseVelocity = null) {
    const now = this.audioContext.currentTime;
    const time = stopTime ?? now;
    this.front.noteOff(midiNote, time, releaseVelocity);
    const behind = midiNote === null ? null : this.behind.get(midiNote);
    if (behind !== undefined) this.back?.noteOff(behind, Math.max(now, time - this.lead), releaseVelocity);
  }

  allNotesOff(time = null, fadeTime = null) {
    this.front.allNotesOff(time, fadeTime);
    this.back?.allNotesOff(time);
  }

  stopAll() {
    this.front.stopAll();
    this.back?.stopAll();
  }

  choke(time) {
    this.front.choke(time);
    this.back?.noteOff(null, time);
  }

  setMute(isMuted) {
    this.isMuted = Boolean(isMuted);
    this.front.setMute(isMuted);
    this._levels();
  }

  setMaxPolyphony(maxVoices) {
    this.polyphony = maxVoices;
    this.front.setMaxPolyphony(maxVoices);
    this.back?.setMaxPolyphony(maxVoices);
  }

  setLowLoadMode(enabled) {
    this.lowLoad = Boolean(enabled);
    this.back?.setLowLoadMode(enabled);
  }

  setExpression(values) { this.back?.setExpression(values); }
  updateBPM(bpm) { [this, this.next].forEach((x) => x?.back?.updateBPM(bpm)); }
  onLoopRestart(time, step) { this.back?.onLoopRestart(time, step); }
  disposeFinishedVoices(time) { [this.front, this.back].forEach((x) => x?.disposeFinishedVoices?.(time)); }

  /** The recording's own settings. A change of the back goes through `withBack`. */
  updateParameters(params) {
    if (this.alone) this.listenToFront(false);
    this.front.updateParameters(params);
    if (!this.front.arriving && ['envelopeEnabled', 'attack', 'decay', 'sustain'].some((key) => params[key] !== undefined)) this._reshape();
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
    this.wanted = null;
    this.automation = null; // or each of the two would take it down
    this._drop();
    this.back?.dispose();
    this.gate?.disconnect();
    this.front.dispose();
    this.mix.disconnect();
    stage?.dispose();
    this._isInitialized = false;
  }
}

const sameSound = (a, b) => a.presetName === b.presetName && a.voicing === b.voicing && a.recording === b.recording && a.fit.octave === b.fit.octave;

/** What the handle moves. The rest is in the recordings. */
const moving = ({ amplitudeEnvelope, effects }) => ({ amplitudeEnvelope, effects });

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
 * The instrument with this back: the same one when nothing has to change, one with a sound behind it, or
 * the recording alone again. Whoever holds the instrument keeps what is returned.
 */
export function withBack(instrument, back, buffers) {
  const layered = instrument instanceof LayeredInstrument;
  if (!usable(back)) return layered ? instrument.release() : instrument;
  if (!layered) return instrument.toneFilter && canHaveBack(instrument.data) ? new LayeredInstrument(instrument, back, buffers) : instrument;
  instrument.setBack(back);
  return instrument;
}
