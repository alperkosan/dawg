/**
 * De-esser: see ../deesser/ess.js
 *
 * Posts { type: 'ess', over, taken, level } every 8 blocks: how far the strongest S in them stood over the voice (dB, null without
 * one), the most that was taken from it (dB), and the loudest sample that came in.
 * Takes { type: 'hear', on }: only what is taken away is heard. Only a window asks for it, so no file ever holds it.
 */
import { gated } from '../idle-gate.js';
import { DeEsser } from '../deesser/ess.js';

const REPORT = 8;

class DeEsserProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'amount', defaultValue: 0.7, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'freq', defaultValue: 5500, minValue: 3000, maxValue: 10000, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.ess = new DeEsser(globalThis.sampleRate || 48000);
    this.hear = false;
    this.block = 0;
    this.port.onmessage = ({ data }) => { if (data?.type === 'hear') this.hear = Boolean(data.on); };
  }

  process(inputs, outputs, parameters) {
    const [input] = inputs, [output] = outputs;
    if (!input?.[0] || !output?.[0]) return true;
    this.ess.process(input, output, { amount: parameters.amount[0], freq: parameters.freq[0], hear: this.hear });
    if (++this.block === REPORT) {
      this.block = 0;
      this.port.postMessage({ type: 'ess', ...this.ess.report() });
    }
    return true;
  }
}

registerProcessor('deesser-processor', gated(DeEsserProcessor, { hold: 0.5 }));
