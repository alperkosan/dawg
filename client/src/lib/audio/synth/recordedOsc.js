/* global WeakRef */
/**
 * A recording in place of a wave, in one of the four slots of Nova: `{ waveform: 'recording', recording: 'harp', start, hold }`.
 * It goes where an oscillator goes, so the filter, the envelopes, the routes and the glide work on it as on any other.
 */
import { recordingById } from '../../../config/layers.js';
import { recordingCorrection } from '../../../config/recordingCorrections.js';
import { holdParam, rampParam } from '../utils/paramRamp.js';
import { SampleLoader } from '../instruments/loaders/SampleLoader.js';

export const RECORDING = 'recording';
export const isRecorded = (osc) => osc?.waveform === RECORDING && Boolean(recordingById(osc.recording));

const FULL = 0.8; // the loudest recording of an instrument peaks here, like a wave at full level
const HELD = 0.16; // RMS of a held moment, whatever was left of the sound there
// The loudest sample of each recording, for a listen with a few of its keys only; the whole recording is measured itself
export const PEAKS = {
  'concert-grand-piano': 0.445, 'rhodes-mk1': 0.84, 'spanish-guitar': 0.84, vibraphone: 0.821, 'electric-guitar': 0.864, 'distorted-guitar': 1, 'driven-guitar': 0.469,
  'upright-bass': 0.84, 'finger-bass': 0.841, wurlitzer: 0.777, 'choir-ah': 0.63, 'choir-oh': 0.547, flute: 0.53, 'alto-flute': 0.587, cello: 0.632,
  'vocal-chop': 0.496, 'spiccato-strings': 0.777, harp: 0.841, marimba: 0.841, 'studio-strings': 0.471, 'velvet-rhodes-mk1': 0.86,
  'acoustic-nylon-guitar': 0.86, 'cinematic-ensemble-strings': 0.84,
};
const LOOP = 1.6; // seconds of a held moment
const LAST = 0.9; // `start` at 100% still leaves this much of the way unplayed
const AS_IT_IS = { pitch: 0, gain: 1, startAt: 0 };
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

/*
 * Like AudioBufferPool, this only remembers. Who plays a recording holds what `loadRecordings` gave; once nobody does,
 * the recording leaves the memory by itself.
 */
const decoded = new Map(); // recording id -> WeakRef of { samples: [{ midiNote, buffer, ... }], gain }
const loading = new Map();

export const recordingNow = (id) => decoded.get(id)?.deref() || null;

/** The recordings a sound needs, to be held as long as it plays. Without one its slot is silent, the others play. */
export function loadRecordings(oscillators, context) {
  const ids = [...new Set((oscillators || []).filter((osc) => osc?.enabled && isRecorded(osc)).map(({ recording }) => recording))];
  return Promise.all(ids.map((id) => {
    const there = recordingNow(id);
    if (there) return there;
    if (!loading.has(id)) loading.set(id, fetchRecording(id, context)
      .catch((error) => { console.error(`Recording ${id} could not be loaded:`, error); return null; })
      .finally(() => loading.delete(id)));
    return loading.get(id);
  }));
}

/**
 * Only what `events` ([{ note, vel }]) need, to listen before a sound is taken: a whole piano takes seconds to arrive.
 * @returns {Map} recording id -> recording, for `voice.recordings`
 */
export async function loadForListening(oscillators, context, events) {
  const needed = new Map(); // id -> samples
  for (const osc of (oscillators || []).filter((o) => o?.enabled && isRecorded(o))) {
    const { multiSamples } = recordingById(osc.recording);
    const samples = needed.get(osc.recording) || new Set();
    events.forEach(({ note, vel }, number) => samples.add(sampleFor({ samples: multiSamples }, note + 12 * (osc.octave || 0) + (osc.semitone || 0), vel, number)));
    needed.set(osc.recording, samples);
  }
  const loaded = await Promise.all([...needed].map(async ([id, samples]) => {
    try {
      return [id, recordingNow(id) || await fetchRecording(id, context, [...samples])];
    } catch (error) {
      console.error(`Recording ${id} could not be loaded:`, error);
      return null;
    }
  }));
  return new Map(loaded.filter(Boolean));
}

async function fetchRecording(id, context, some = null) {
  const multiSamples = some || recordingById(id).multiSamples;
  const buffers = await SampleLoader.preloadInstrument({ name: id, multiSamples }, context);
  const samples = multiSamples.filter(({ url }) => buffers.get(url)).map((sample) => ({ ...sample, buffer: buffers.get(sample.url), put: recordingCorrection(sample.url) || AS_IT_IS }));
  if (!samples.length) throw new Error(`No recording of ${id} could be loaded`);
  let peak = (some && PEAKS[id]) || 0;
  if (!peak) for (const { buffer } of samples) for (const x of buffer.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
  const recording = { samples, gain: FULL / Math.max(peak, 1e-3) };
  if (!some) decoded.set(id, new WeakRef(recording));
  return recording;
}

/** The recording for a key: the nearest one, of those made with about this strength. Takes go round with `number`. */
export function sampleFor({ samples }, note, velocity, number = 0) {
  const fits = samples.filter(({ velocityRange: r }) => !r || (velocity >= r.min && velocity <= r.max));
  const from = fits.length ? fits : samples;
  const nearest = from.reduce((best, { midiNote }) => (Math.abs(midiNote - note) < Math.abs(best - note) ? midiNote : best), Infinity);
  const takes = from.filter(({ midiNote }) => midiNote === nearest);
  return takes[number % takes.length];
}

/** Seconds into the recording at which it begins. */
export const startOf = ({ buffer }, start = 0) => Math.max(0, Math.min(1, start)) * LAST * buffer.duration;

const held = new WeakMap(); // buffer -> Map(start -> loop)

/**
 * The moment at `start`, as a loop: brought to one level, because a string dies away and a loop of it would pump,
 * and its end laid over its beginning where the two are most alike.
 */
function heldMoment(context, sample, start) {
  const { buffer } = sample;
  const key = Math.round(start * 100);
  if (!held.has(buffer)) held.set(buffer, new Map());
  const loops = held.get(buffer);
  if (loops.has(key)) return loops.get(key);

  const rate = buffer.sampleRate;
  const period = rate / hz(sample.midiNote - sample.put.pitch);
  const room = Math.max(1, buffer.length - Math.round(0.02 * rate));
  const length = Math.round(Math.min(LOOP * rate, room * 0.45));
  const seam = Math.round(length * 0.4);
  const from = Math.max(0, Math.min(Math.round(startOf(sample, start) * rate), room - length - seam - Math.ceil(period)));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));

  const part = 2048;
  const loud = [];
  for (let at = from; at < from + length + seam + period; at += part) {
    let sum = 0;
    let n = 0;
    for (const data of channels) for (let i = at; i < Math.min(at + part, data.length); i++, n++) sum += data[i] ** 2;
    loud.push(Math.sqrt(sum / Math.max(1, n)) + 1e-5);
  }
  const level = (i) => { // between the middles of the parts
    const x = Math.max(0, Math.min(loud.length - 1, (i - from) / part - 0.5));
    const k = Math.min(loud.length - 1, Math.floor(x) + 1);
    return loud[Math.floor(x)] * (1 - (x % 1)) + loud[k] * (x % 1);
  };

  let best = 0;
  let most = -Infinity;
  for (let shift = 0; shift < period; shift++) {
    let alike = 0;
    for (let i = 0; i < seam; i += 7) alike += channels[0][from + i] * channels[0][from + length + shift + i];
    if (alike > most) [most, best] = [alike, shift];
  }
  const total = length + best;
  const loop = context.createBuffer(channels.length, total, rate);
  channels.forEach((data, c) => {
    const out = loop.getChannelData(c);
    for (let i = 0; i < total; i++) {
      const x = data[from + i] / level(from + i);
      const k = i / seam;
      out[i] = HELD * (k < 1 ? x * k + (data[from + total + i] / level(from + total + i)) * (1 - k) : x);
    }
  });
  if (loops.size >= 4) loops.delete(loops.keys().next().value); // while `start` is being dragged
  loops.set(key, loop);
  return loop;
}

export class RecordedOsc {
  /** @param recording what `recordingNow` gives */
  constructor(context, frequency, { recording, start = 0, hold = false, velocity = 100, detune = 0, number = 0 }) {
    const note = 69 + 12 * Math.log2(frequency / 440);
    const sample = sampleFor(recording, note, velocity, number);
    this.context = context;
    this.pitch = hz(sample.midiNote - sample.put.pitch);
    this.source = context.createBufferSource();
    this.source.buffer = hold ? heldMoment(context, sample, start) : sample.buffer;
    this.source.playbackRate.value = frequency / this.pitch;
    this.source.detune.value = detune;
    this.output = context.createGain();
    this.output.gain.value = hold ? 1 : recording.gain * sample.put.gain;
    this.source.connect(this.output);
    this.offset = hold ? 0 : Math.max(startOf(sample, start), sample.put.startAt);
    const loop = sample.sustainLoop;
    if (hold) this.source.loop = true;
    else if (loop && this.offset < loop.end) Object.assign(this.source, { loop: true, loopStart: loop.start, loopEnd: loop.end });
    this.soft = !hold && start > 0; // begins in the middle of a wave
  }

  /** What is inside, for pitch bends and the routes. */
  get oscillators() { return [this.source]; }

  start(time) {
    if (this.soft) {
      const { gain } = this.output;
      const full = gain.value;
      gain.setValueAtTime(0, time);
      gain.linearRampToValueAtTime(full, time + 0.004);
    }
    this.source.start(time, this.offset);
  }

  setFrequency(frequency, time, glide = 0) {
    const { playbackRate } = this.source;
    const rate = frequency / this.pitch;
    if (!(glide > 0.001)) return playbackRate.setValueAtTime(rate, time);
    holdParam(playbackRate, time, this.context.currentTime);
    return rampParam(playbackRate, rate, time + glide, true);
  }

  setDetune(_, detune) { this.source.detune.setTargetAtTime(detune, this.context.currentTime, 0.015); }

  stop(time) { this.source.stop(time); }

  disconnect() {
    this.source.disconnect();
    this.output.disconnect();
  }
}
