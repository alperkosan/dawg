/**
 * Dalgakıran in a mixer insert: input 0 is the bass, input 1 the sum of the kicks it makes room for, input 2 those of them
 * that play on this very channel: they are taken out of input 0 and put back untouched. All the work is in make-room/room.js,
 * which the solver and the picture run too. No latency.
 */
import { DEFAULTS, Room } from '../make-room/room.js';

const BLOCK = 128;
const QUIET = 1e-7;
const loud = (input) => { for (const x of input) for (let i = 0; i < x.length; i++) if (x[i] > QUIET || x[i] < -QUIET) return true; return false; };

class MakeRoomProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'depth', defaultValue: 0, minValue: 0, maxValue: 24, automationRate: 'k-rate' }];
  }

  constructor(options) {
    super();
    const { settings, known } = options.processorOptions || {};
    this.room = new Room(sampleRate);
    this.settings = { ...DEFAULTS };
    this.flipped = 1; // -1 while the bass is turned upside down
    this.dry = 0; // 1 while what came in is heard instead
    this.gain = 1;
    this.sum = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    this.rest = [new Float32Array(BLOCK), new Float32Array(BLOCK)]; // the channel without its own kicks
    this.both = [new Float32Array(BLOCK), new Float32Array(BLOCK)]; // every kick it listens to
    this.count = 0;
    this.still = 1e9; // samples since anything was heard
    this.take({ settings, known });
    this.flipped = this.settings.flip ? -1 : 1;
    this.port.onmessage = ({ data }) => this.take(data);
  }

  take({ type, settings, known, on, gain }) {
    if (settings) Object.assign(this.settings, settings);
    if (known !== undefined) this.room.know(known || []);
    if (type === 'before') { this.before = on; if (on) this.gain = gain ?? 1; }
    else if (type === 'watch') this.watched = on;
    else if (type === 'reset') this.room.reset();
    else if (type === 'remove') this.gone = true;
  }

  process(inputs, outputs, { depth }) {
    if (this.gone) return false;
    const out = outputs[0], n = out[0].length, { room, settings, sum } = this, own = inputs[0].length && inputs[2]?.length ? inputs[2] : null;
    let [bass, key] = inputs;
    if (own) {
      const { rest, both } = this, level = settings.level ?? 1;
      for (let c = 0; c < 2; c++) {
        const x = bass[c] || bass[0], y = own[c] || own[0], z = key[c] || key[0];
        for (let i = 0; i < n; i++) { rest[c][i] = x[i] - y[i]; both[c][i] = y[i] * level + (z ? z[i] : 0); }
      }
      bass = rest;
      key = both;
    }
    if (loud(bass) || loud(key)) this.still = 0; else this.still += n;
    if (!bass.length || this.still > sampleRate) { // two loud things meet here; without either there is nothing to do
      if (this.still > sampleRate) return true;
      for (const x of sum) x.fill(0);
    } else {
      const to = settings.flip ? -1 : 1, step = 2 / (0.012 * sampleRate);
      let f = this.flipped;
      for (let c = 0; c < 2; c++) {
        const x = bass[c] || bass[0], y = sum[c];
        f = this.flipped;
        if (f === 1 && to === 1) y.set(x);
        else for (let i = 0; i < n; i++) { if (f !== to) f = to > f ? Math.min(to, f + step) : Math.max(to, f - step); y[i] = x[i] * f; }
      }
      this.flipped = f;
    }
    settings.depth = depth[0];
    room.process(sum, key, out, settings, n);
    if (this.before || this.dry > 0) {
      const step = 1 / (0.015 * sampleRate);
      let d = this.dry;
      for (let c = 0; c < out.length; c++) {
        const x = bass[c] || bass[0], y = out[c];
        d = this.dry;
        for (let i = 0; i < n; i++) { d = this.before ? Math.min(1, d + step) : Math.max(0, d - step); y[i] += ((x ? x[i] * this.gain : 0) - y[i]) * d; }
      }
      this.dry = d;
    }
    if (own) for (let c = 0; c < out.length; c++) { const y = own[c] || own[0]; for (let i = 0; i < n; i++) out[c][i] += y[i]; }
    if (this.watched && ++this.count % 6 === 0) {
      this.port.postMessage({ type: 'state', time: currentTime, since: (room.frame - room.at[room.voice]) / sampleRate, hits: room.count });
    }
    return true;
  }
}

registerProcessor('make-room-processor', MakeRoomProcessor);
