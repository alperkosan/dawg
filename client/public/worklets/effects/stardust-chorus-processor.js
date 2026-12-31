/**
 * StardustChorus Processor
 * Lush chorus effect with multiple modulated delay lines
 */
import { gated } from '../idle-gate.js';
import { bassPole, finite, glide, secondsBefore, Selector } from '../motion.js';

function hermite(buffer, mask, position) {
  const i = position | 0;
  const t = position - i;
  const a = buffer[(i - 1) & mask], b = buffer[i & mask];
  const c = buffer[(i + 1) & mask], d = buffer[(i + 2) & mask];
  const slope = (c - a) * 0.5;
  const cubic = 1.5 * (b - c) + 0.5 * (d - a);
  return b + t * (slope + t * (c - b - slope + (t - 1) * cubic));
}

class StardustChorusProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 the sweep goes on while the channel is silent, so it has its place in the song. 0 it waits, as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'rate', defaultValue: 0.6, minValue: 0.1, maxValue: 10 },
      { name: 'delayTime', defaultValue: 8, minValue: 1, maxValue: 20 },
      { name: 'depth', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'voices', defaultValue: 3, minValue: 1, maxValue: 5 },
      { name: 'stereoWidth', defaultValue: 0.8, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 0.4, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.before = secondsBefore(options);
    this.steady = new Selector(1);
    this.phase = 0;
    this.untilPost = 0;
    this.voices = new Selector(3);
    const length = 2 ** Math.ceil(Math.log2(0.05 * sampleRate + 128));
    this.channels = [0, 1].map(() => ({
      buffer: new Float32Array(length), write: 0, bass: 0,
      offset: new Float64Array(5), delay: new Float64Array(5).fill(-1), gain: new Float64Array(5)
    }));
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
      if (data.type === 'reset' || data.type === 'flush') {
        for (const c of this.channels) {
          c.buffer.fill(0);
          c.bass = 0;
        }
      }
    };
  }

  rests(p, n) {
    if (!this.steady.value) return;
    this.rate += (p.rate[0] - this.rate) * glide(n);
    this.phase = (this.phase + this.rate * n / sampleRate) % 1;
  }

  slept() {
    if (!this.steady.value) return;
    for (const c of this.channels) c.delay.fill(-1); // where the sweep is now
  }

  process([input], [output], p) {
    const n = input[0].length;
    this.steady.read(p.steady);
    const voices = this.voices.read(p.voices);
    const wet = this.bypassed ? 0 : p.wet[0];
    const level = 1 / Math.sqrt((1 - wet) ** 2 + 0.5 * wet * wet);
    const dry = (1 - wet) * level;
    const copies = wet * level;
    // Only the last 5% releases the bass for full vibrato.
    const anchor = Math.min(1, 20 * (1 - wet));
    const pole = bassPole(sampleRate);
    const ease = glide(n);
    const first = this.dry === undefined;
    this.dry ??= dry;
    this.anchor ??= anchor;
    this.base ??= p.delayTime[0];
    this.width ??= p.stereoWidth[0];
    this.depth ??= p.depth[0];
    if (this.rate === undefined) {
      this.rate = p.rate[0];
      if (this.steady.value) this.phase = (this.rate * this.before) % 1;
    }
    this.base += (p.delayTime[0] - this.base) * ease;
    this.width += (p.stereoWidth[0] - this.width) * ease;
    this.depth += (p.depth[0] - this.depth) * ease;
    this.rate += (p.rate[0] - this.rate) * ease;
    const swing = this.depth * Math.min(15, this.base - 0.5);
    this.phase = (this.phase + this.rate * n / sampleRate) % 1;
    if ((this.untilPost -= n) <= 0) {
      this.untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase: this.phase, time: currentTime + n / sampleRate });
    }

    for (let ch = 0; ch < output.length; ch++) {
      const from = input[ch] || input[0];
      const to = output[ch];
      const c = this.channels[ch];
      const { buffer, write, delay, gain } = c;
      const mask = buffer.length - 1;
      for (let i = 0; i < n; i++) {
        const sample = finite(from[i]);
        c.bass += (sample - c.bass) * pole;
        const t = (i + 1) * ease / n;
        const still = c.bass * (this.anchor + (anchor - this.anchor) * t);
        buffer[(write + i) & mask] = sample - still;
        to[i] = still + (this.dry + (dry - this.dry) * t) * (sample - still);
      }
      c.write = (write + n) & mask;

      for (let v = 0; v < 5; v++) {
        const active = v < voices;
        if (!active && gain[v] < 1e-5) {
          gain[v] = 0;
          delay[v] = -1;
          continue;
        }
        const pan = voices > 1 ? v / (voices - 1) - 0.5 : 0;
        const angle = (1 + pan * this.width) * Math.PI / 4;
        const target = active ? copies * (ch ? Math.sin(angle) : Math.cos(angle)) / Math.sqrt(voices) : 0;
        if (first) gain[v] = target;
        const slope = (target - gain[v]) * ease / n;
        // New voices start in place. Only the voices already playing need to move.
        if (delay[v] < 0) c.offset[v] = v / voices;
        else if (active) c.offset[v] += (v / voices - c.offset[v]) * ease;
        const phase = (this.phase + ch * this.width * 0.25 + c.offset[v]) % 1;
        const tri = 1 - Math.abs(4 * Math.abs(phase - 0.75) - 2);
        const lfo = Math.sin(phase * 2 * Math.PI) * 0.7 + tri * 0.3;
        const end = active ? (this.base + c.offset[v] * 3 + lfo * swing) * sampleRate / 1000 : delay[v];
        const start = delay[v] < 0 ? end : delay[v];
        const step = 1 - (end - start) / n;
        // Start one past the write head to preserve the original delay convention.
        let position = write + buffer.length + 1 - start;
        let volume = gain[v];
        for (let i = 0; i < n; i++, position += step) {
          volume += slope;
          to[i] += volume * hermite(buffer, mask, position);
        }
        gain[v] = volume;
        delay[v] = end;
      }
    }
    this.dry += (dry - this.dry) * ease;
    this.anchor += (anchor - this.anchor) * ease;
    return true;
  }
}

registerProcessor('stardust-chorus-processor', gated(StardustChorusProcessor));
