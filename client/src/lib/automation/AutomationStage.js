import { holdParam, rampParam } from '../audio/utils/paramRamp.js';
import { originalOf } from '../audio/effects/make-room/settings.js';
import { rackLevelOf } from '../audio/rackLevel.js';
import { faderGain } from '../utils/levelScale.js';
import { getAutomationManager } from './AutomationManager';
import { NEUTRAL, partsNeeded, valuesAt } from './automationValues.js';

export const lanesOf = (patternId, instrumentId) => getAutomationManager().getLanes(originalOf(patternId), originalOf(instrumentId));

const GRID = 0.01; // seconds between two written values
const VIBRATO_HZ = 5.5;

/**
 * The last stretch of an instrument before the mixer, moved by its automation lanes.
 * The instrument's own level stays untouched, so nothing has to be restored afterwards.
 * The same stage is used live and while rendering.
 */
export class AutomationStage {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    this.panner = context.createStereoPanner();
    // Two channels all the way: a mono sound would lose 3 dB in the centre
    this.panner.channelCount = 2;
    this.panner.channelCountMode = 'explicit';
    this.output = context.createGain(); // free for mute
    this.input.connect(this.panner);
    this.panner.connect(this.output);
    this.filter = null;
    this.pitch = null; // voices add this to their detune, in cents
    this.tracks = { gain: this._track(this.input.gain), pan: this._track(this.panner.pan) };
    this.own = null; // volume and pan of the channel in the rack, built when it has any
    this.echoes = []; // stages behind one drum of this instrument alone, moved with it
  }

  /** A stage that makes the same moves for another way out of the instrument. */
  echo() {
    const stage = new AutomationStage(this.context);
    stage.input.gain.setValueAtTime(this.input.gain.value, this.context.currentTime);
    stage.panner.pan.setValueAtTime(this.panner.pan.value, this.context.currentTime);
    if (this.filter) stage.prepare({ filter: true });
    if (this.own) stage.setOwn(this.own.level, true);
    this.echoes.push(stage);
    return stage;
  }

  /** That way out is closed. */
  dropEcho(stage) {
    this.echoes = this.echoes.filter((echo) => echo !== stage);
    stage.output.disconnect();
  }

  /**
   * The channel's own volume and pan (see rackLevel.js), after what the lanes do and apart from it. Without any the way out
   * stays as it was, node by node. `atOnce`: before it sounds; else the change is smoothed.
   */
  setOwn(level, atOnce = false) {
    this.echoes.forEach((echo) => echo.setOwn(level, atOnce));
    const { context } = this, gain = faderGain(level.volume);
    if (!this.own) {
      if (!level.volume && !level.pan) return;
      const fader = context.createGain(), panner = context.createStereoPanner();
      panner.channelCount = 2;
      panner.channelCountMode = 'explicit';
      fader.connect(panner);
      panner.connect(this.output);
      this.panner.disconnect(this.output); // whoever else listens there stays
      this.panner.connect(fader);
      this.own = { fader, panner };
    }
    this.own.level = level;
    const now = context.currentTime;
    for (const [param, value] of [[this.own.fader.gain, gain], [this.own.panner.pan, level.pan]]) {
      if (atOnce) { param.setValueAtTime(value, now); continue; }
      // A ramp with an end: nodes rest while nothing sounds, and an open approach would only begin with the next hit, in its attack
      const from = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(from, now);
      param.linearRampToValueAtTime(value, now + 0.02);
    }
  }

  _track(param, scale = (v) => v) {
    return { param, scale, value: null, time: null, moving: false };
  }

  /** Build the parts that cost something. */
  prepare({ filter, pitch }) {
    const { context } = this;
    if (filter) this.echoes.forEach((echo) => echo.prepare({ filter })); // the voices are the same, and so is their pitch
    if (filter && !this.filter) {
      this.filter = context.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.input.disconnect();
      this.input.connect(this.filter);
      this.filter.connect(this.panner);
      this.tracks.cutoff = this._track(this.filter.frequency, (hz) => Math.min(hz, (context.sampleRate || 44100) / 2));
      this.tracks.resonance = this._track(this.filter.Q, (v) => v * 21 - 3); // dB, flat at zero
    }
    if (pitch && !this.pitch) {
      this.pitch = context.createGain();
      this.bend = context.createConstantSource();
      this.bend.offset.setValueAtTime(0, 0);
      this.vibrato = context.createOscillator();
      this.vibrato.frequency.setValueAtTime(VIBRATO_HZ, 0);
      this.vibratoDepth = context.createGain();
      this.vibratoDepth.gain.setValueAtTime(0, 0);
      this.bend.connect(this.pitch);
      this.vibrato.connect(this.vibratoDepth);
      this.vibratoDepth.connect(this.pitch);
      this.bend.start();
      this.vibrato.start();
      this.tracks.bend = this._track(this.bend.offset);
      this.tracks.vibrato = this._track(this.vibratoDepth.gain);
    }
  }

  _partsFor(values) {
    if (!this.filter && (values.cutoff !== NEUTRAL.cutoff || values.resonance)) this.prepare({ filter: true });
    if (!this.pitch && (values.bend || values.vibrato)) this.prepare({ pitch: true });
  }

  /** Be at these values now; whatever was planned is dropped. */
  begin(values, time) {
    this._partsFor(values);
    this.echoes.forEach((echo) => echo.begin(values, time));
    for (const [key, track] of Object.entries(this.tracks)) {
      const value = track.scale(values[key]);
      track.param.cancelScheduledValues(time);
      track.param.setValueAtTime(value, time);
      Object.assign(track, { value, time, moving: true });
    }
  }

  /** Reach these values at `time`, from the last written ones. */
  write(values, time) {
    this._partsFor(values);
    this.echoes.forEach((echo) => echo.write(values, time));
    for (const [key, track] of Object.entries(this.tracks)) {
      if (track.time !== null && time <= track.time) continue;
      const value = track.scale(values[key]);
      if (track.time === null) {
        track.param.setValueAtTime(value, time);
        track.moving = true;
      } else if (value !== track.value) {
        // A ramp starts at the previous event, so a flat stretch needs one at its end
        if (!track.moving) track.param.setValueAtTime(track.value, track.time);
        rampParam(track.param, value, time);
        track.moving = true;
      } else {
        track.moving = false;
      }
      track.value = value;
      track.time = time;
    }
  }

  /** The song stopped: neutral again, once the tail has gone. */
  rest(now) {
    this.echoes.forEach((echo) => echo.rest(now));
    for (const [key, track] of Object.entries(this.tracks)) {
      if (track.value === null) continue;
      holdParam(track.param, now, now);
      track.param.setTargetAtTime(track.scale(NEUTRAL[key]), now + 0.4, 0.02);
      Object.assign(track, { value: null, time: null, moving: false });
    }
  }

  dispose() {
    this.echoes.forEach((echo) => echo.dispose());
    this.bend?.stop();
    this.vibrato?.stop();
    [this.own?.fader, this.own?.panner, this.input, this.filter, this.panner, this.output, this.bend, this.vibrato, this.vibratoDepth, this.pitch]
      .forEach((n) => n?.disconnect());
  }
}

/**
 * Write `valuesFor(time)` from `from` to `to`; returns where to go on.
 * Every value is written one grid step early: a jump between two notes has then
 * happened when the second one starts, instead of eating into its attack.
 */
export function writeSpan(stage, valuesFor, from, to) {
  let time = from;
  for (; time < to; time += GRID) stage.write(valuesFor(time + GRID), time);
  return time;
}

/**
 * Move an instrument of a render along its lanes. Call before its first note.
 * @param {Array|undefined} segments from `patternPlan` or `songPlan`
 * @param {(time: number) => number} stepAt the step of the song at a time of the render
 * @returns {(until: number) => void} writes up to a time
 */
export function automateOffline(instrument, segments, instrumentId, stepAt) {
  const stage = instrument.automation;
  const parts = stage && segments && partsNeeded(segments, instrumentId, lanesOf);
  if (!parts?.any) return () => {};
  const valuesFor = (time) => valuesAt(segments, instrumentId, stepAt(time), lanesOf);
  stage.prepare(parts);
  stage.begin(valuesFor(0), 0);
  let at = 0;
  return (until) => { at = writeSpan(stage, valuesFor, at, until); };
}

/** Put a stage behind an instrument, at the volume and pan `data` gives its channel. Everything that connects its `output` then goes through it. */
export function attachAutomation(instrument, data) {
  const source = instrument?.output;
  if (!source) return instrument;
  if (!instrument.automation) {
    const stage = new AutomationStage(instrument.audioContext);
    source.connect(stage.input);
    instrument.output = stage.output;
    instrument.automation = stage;
  }
  instrument.automation.setOwn(rackLevelOf(data), true);
  return instrument;
}
