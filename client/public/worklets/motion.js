import { fastTanh } from './fast-tanh.js';

export const finite = x => Number.isFinite(x) ? x : 0;
export const glide = frames => 1 - Math.exp(-frames / (0.006 * sampleRate));
export const bassPole = rate => 1 - Math.exp(-2 * Math.PI * 150 / rate);

// The host ramps even selectors. An integer crossed during a ramp lasts at most one block.
export class Selector {
  constructor(fallback = 0) {
    this.fallback = fallback;
    this.value = null;
    this.last = null;
  }

  read(param) {
    const v = param[0];
    const whole = Number.isInteger(v) && v === param[param.length - 1];
    if (whole && (this.value === null || v === this.last)) this.value = v;
    this.value ??= this.fallback;
    this.last = v;
    return this.value;
  }
}

/** Seconds of the song before a part of it that is rendered to stand in its place: a free sweep has turned that long. */
export const secondsBefore = (options) => options?.processorOptions?.sync?.before || 0;

/** Places in the song that are told before they come: the one that counts now, or null. See songTempo.js. */
export class Coming {
  constructor(options) { this.list = [...(options?.processorOptions?.sync?.later || [])]; }

  /** @returns {boolean} is it still to come? Anything else that is told makes what was to come worthless. */
  hear(message) {
    if (!message.then) this.list.length = 0;
    else this.list.push(message);
    return Boolean(message.then);
  }

  take() {
    let due = null;
    while (this.list.length && this.list[0].time <= currentTime + 1e-9) due = this.list.shift();
    return due;
  }
}

const BEATS = [1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3];

export class SweepClock {
  beats = 0;
  division = new Selector(3);
  enabled = new Selector();

  constructor(options) {
    this.sync = options?.processorOptions?.sync;
  }

  // Apply a timestamp once. A later tempo change must not retime the beats already played.
  advance(frames, bpm, enabled, division) {
    const bps = bpm / 60;
    if (this.sync) {
      this.beats = this.sync.beats + (currentTime - this.sync.time) * bps;
      this.sync = null;
    }
    const note = BEATS[this.division.read(division)];
    const cycles = this.beats / note;
    this.phase = cycles - Math.floor(cycles);
    this.beats += frames * bps / sampleRate;
    return this.enabled.read(enabled) ? bps / note : 0;
  }
}

export function sweptHz(hz, modulation, sweep) {
  const ratio = sweep ? 2 ** (3 * modulation) : 1 + modulation * 0.5;
  return Math.max(20, Math.min(20000, hz * ratio));
}

export function phaserDry(g, feedback) {
  return 1 / Math.sqrt(1 + g * g / (1 - feedback * feedback));
}

export function holdSamples(setting, rate, level) {
  // The first position disables sample holding, including in high-rate projects.
  if (setting === 1) return 1;
  return level ? Math.max(1, setting * rate / 48000) : Math.floor(setting);
}

export function crusherDrive(crush, scale, level) {
  // Give coarse quantizers enough input to reach the first code on a quiet loop.
  const minimum = level && scale <= 2 ? 4.5 / scale : 1;
  return minimum + crush * (10 - minimum);
}

export function crushSample(x, scale, drive, gain, level) {
  const driven = drive === 1 ? x : fastTanh(x * drive);
  if (!level) return Math.round(driven * gain * scale) / scale;
  // Signed PCM has one fewer positive code. At one bit keep both polarities and exact silence.
  const code = Math.round(driven * scale);
  return Math.max(-scale, Math.min(Math.max(1, scale - 1), code)) / scale * gain;
}
