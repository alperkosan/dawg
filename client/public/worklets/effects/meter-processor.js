/**
 * For the plugins that only show something: Spectrum, Spectrogram, Loudness, Stereo field and Scope. The sound goes through untouched,
 * bit for bit. While a window is open (`watch`) it is given the samples; Loudness measures on while its window is closed.
 *
 * Posts { type: 'sound', data, used, frame, sides }: `sides` parts of data.length / sides samples each, left and right, then the
 * second input when a channel is laid over this one. Loudness also posts { type: 'loudness', ...read() }.
 */
import { LoudnessMeter } from '../meter/loudness.js';

const BATCH = 1024, READ = 0.05, KEEP = 3600; // samples, seconds, half seconds of history

class MeterProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { effectType, offline } = options?.processorOptions || {};
    this.meter = effectType === 'Loudness' && !offline ? new LoudnessMeter(sampleRate) : null;
    this.silence = new Float32Array(128);
    this.watched = false; this.used = 0; this.sides = 2; this.untilRead = 0; this.untilKept = 0; this.history = [];
    this.port.onmessage = ({ data }) => {
      if (data.type === 'watch') {
        this.watched = Boolean(data.on); this.used = 0; this.data = null;
        if (this.watched && this.meter) this.port.postMessage({ type: 'history', values: this.history, every: 0.5 });
      } else if (data.type === 'resetLoudness' && this.meter) { this.meter.reset(); this.history = []; this.port.postMessage({ type: 'history', values: [], every: 0.5 }); }
    };
  }

  process([input, key], [output]) {
    const count = output[0]?.length || 128, left = input?.[0], right = input?.[1] || left;
    if (left) output.forEach((channel, side) => channel.set(input[side] || left));
    if (this.meter) this.measure(left || this.silence, right || this.silence, count);
    if (this.watched) this.show(left, right, key, count);
    return true;
  }

  measure(left, right, count) {
    this.meter.push(left, right, count);
    this.untilKept -= count; this.untilRead -= count;
    if (this.untilKept <= 0) { this.untilKept += sampleRate / 2; this.history.push(Math.max(-70, this.meter.shortTerm)); if (this.history.length > KEEP) this.history.shift(); this.fresh = true; }
    if (this.watched && this.untilRead <= 0) { this.untilRead = sampleRate * READ; this.port.postMessage({ type: 'loudness', ...this.meter.read(), ...(this.fresh && { kept: this.history[this.history.length - 1] }) }); this.fresh = false; }
  }

  show(left, right, key, count) {
    const sides = key?.length ? 4 : this.data ? this.sides : 2;
    if (this.data && sides !== this.sides) this.send();
    if (!this.data) { this.sides = sides; this.data = new Float32Array(BATCH * sides); this.frame = currentFrame; this.used = 0; }
    if (left) { this.data.set(left, this.used); this.data.set(right, BATCH + this.used); }
    if (this.sides === 4 && key?.length) { this.data.set(key[0], 2 * BATCH + this.used); this.data.set(key[1] || key[0], 3 * BATCH + this.used); }
    this.used += count;
    if (this.used + count > BATCH) this.send();
  }

  send() {
    if (this.used) this.port.postMessage({ type: 'sound', data: this.data, used: this.used, frame: this.frame, sides: this.sides }, [this.data.buffer]);
    this.data = null; this.used = 0;
  }
}

registerProcessor('meter-processor', MeterProcessor);
