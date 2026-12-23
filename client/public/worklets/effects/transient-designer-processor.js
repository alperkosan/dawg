/**
 * Transient designer
 *
 * Tells the attack of a sound from its sustain and gives each its own gain.
 * Works on the whole sound, or on one band (low, mid, high) and leaves the rest alone.
 *
 * Posts { type: 'shape', level, gain }: for each of the last 8 blocks, the peak that
 * came in (linear, of the band being shaped) and the gain applied to it.
 */
import { gated } from '../idle-gate.js';

const { abs, exp, floor, max, min, pow, sin, PI } = Math;
const RISE = 0.02; // level detector: share of the distance covered per sample when rising
const FALL = 0.9995;
const REPORT = 8; // blocks per message

const db = (name) => ({ name, defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' });

class TransientDesignerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      db('attack'),
      db('sustain'),
      { name: 'mix', defaultValue: 1.0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'frequencyTargeting', defaultValue: 0, minValue: 0, maxValue: 3, automationRate: 'k-rate' }, // 0 whole sound, 1 low, 2 mid, 3 high
      db('lowAttack'),
      db('lowSustain'),
      db('midAttack'),
      db('midSustain'),
      db('highAttack'),
      db('highSustain'),
      { name: 'lowCrossover', defaultValue: 200, minValue: 50, maxValue: 1000, automationRate: 'k-rate' },
      { name: 'highCrossover', defaultValue: 5000, minValue: 2000, maxValue: 15000, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.state = [0, 1].map(() => ({ envelope: 0, gain: 1, low: 0, high: 0 }));
    // One gain for both stages, so moving from attack to sustain never clicks
    this.toAttack = 1 - exp(-1 / (this.sampleRate * 0.0005));
    this.toSustain = 1 - exp(-1 / (this.sampleRate * 0.02));
    this.level = new Float32Array(REPORT);
    this.gain = new Float32Array(REPORT);
    this.block = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const p = (name) => parameters[name][0];
    const target = floor(p('frequencyTargeting'));
    const [attackName, sustainName] = [['attack', 'sustain'], ['lowAttack', 'lowSustain'], ['midAttack', 'midSustain'], ['highAttack', 'highSustain']][target];
    const attackGain = pow(10, p(attackName) / 20);
    const sustainGain = pow(10, p(sustainName) / 20);
    const mix = min(1, max(0, p('mix')));
    const coeff = (hz) => 2 * sin(PI * min(hz, this.sampleRate / 2.2) / this.sampleRate);
    const lowCoeff = coeff(p('lowCrossover'));
    const highCoeff = coeff(p('highCrossover'));
    const { toAttack, toSustain } = this;

    let peak = 0;
    let peakGain = 1;
    const channels = min(input.length, output.length, 2);
    for (let ch = 0; ch < channels; ch++) {
      const from = input[ch];
      const to = output[ch];
      const s = this.state[ch];
      let { envelope, gain, low, high } = s;

      for (let i = 0; i < from.length; i++) {
        const x = from[i];
        low += lowCoeff * (x - low);
        const top = x - high;
        high += highCoeff * top;
        const part = target === 0 ? x : target === 1 ? low : target === 2 ? x - low - top : top;

        const level = abs(part);
        const before = envelope;
        if (level > envelope) envelope += (level - envelope) * RISE;
        else envelope *= FALL;

        const rise = envelope - before;
        const attacking = rise > 0.001 * (1 + envelope * 2) || rise > 0.3 * max(0.001, before);
        if (attacking) gain += (attackGain - gain) * toAttack;
        else gain += (sustainGain - gain) * toSustain;

        const applied = 1 + (gain - 1) * mix;
        to[i] = x + part * (applied - 1);
        if (level > peak) { peak = level; peakGain = applied; }
      }

      s.envelope = envelope < 1e-20 ? 0 : envelope;
      s.gain = gain;
      s.low = abs(low) < 1e-20 ? 0 : low;
      s.high = abs(high) < 1e-20 ? 0 : high;
    }

    this.level[this.block] = peak;
    this.gain[this.block] = peakGain;
    if (++this.block === REPORT) {
      this.block = 0;
      this.port.postMessage({ type: 'shape', level: this.level, gain: this.gain });
    }
    return true;
  }
}

registerProcessor('transient-designer-processor', gated(TransientDesignerProcessor));
