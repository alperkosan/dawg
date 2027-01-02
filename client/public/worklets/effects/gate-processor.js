/**
 * Gate and expander: see ../gate/gate.js. The second input is the channel in the effect's `scSourceId`.
 *
 * Posts { type: 'gate', came, heard, left, taken, open } every 8 blocks: the loudest sample that came in, was listened to and went out
 * in them, the most that was taken (dB) and whether it is open.
 * Takes { type: 'hear', on }: what it listens to is heard instead of the sound. Only a window asks for it, so no file ever holds it.
 */
import { gated } from '../idle-gate.js';
import { Gate } from '../gate/gate.js';

const REPORT = 8;
const PARAMETERS = [
  ['expand', 0, 0, 1], ['threshold', -40, -80, 0], ['hysteresis', 4, 0, 20], ['ratio', 2, 1, 10], ['range', 80, 0, 80],
  ['attack', 0.5, 0.05, 100], ['hold', 40, 0, 1000], ['release', 120, 5, 3000], ['lookahead', 2, 0, 10], ['low', 20, 20, 4000], ['high', 20000, 200, 20000],
];

class GateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return PARAMETERS.map(([name, defaultValue, minValue, maxValue]) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' }));
  }

  constructor(options) {
    super();
    this.gate = new Gate(globalThis.sampleRate || 48000);
    this.settings = { hear: false };
    // Chosen when the node is made; the mixer confirms it with a message, which can come after a render has started
    this.keyed = Boolean(options?.processorOptions?.keyed ?? options?.processorOptions?.settings?.scSourceId);
    this.block = 0;
    this.port.onmessage = ({ data }) => {
      if (data?.type === 'hear') this.settings.hear = Boolean(data.on);
      if (data?.type === 'sidechain') this.keyed = Boolean(data.connected);
    };
  }

  process(inputs, outputs, parameters) {
    const [input, key] = inputs, [output] = outputs;
    if (!input?.[0] || !output?.[0]) return true;
    for (const [name] of PARAMETERS) this.settings[name] = parameters[name][0];
    this.settings.expand = this.settings.expand >= 0.5;
    this.gate.process(input, this.keyed ? key || [] : null, output, this.settings);
    if (++this.block === REPORT) {
      this.block = 0;
      this.port.postMessage({ type: 'gate', ...this.gate.report() });
    }
    return true;
  }
}

registerProcessor('gate-processor', gated(GateProcessor, { hold: 4.2 }));
