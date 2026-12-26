import { ENGINES } from './capture-start.js';
import '../effects/halftime-processor.js?bugu';
import '../effects/pitch-shifter-processor.js?bugu';
import '../effects/saturator-processor.js?bugu';
import '../effects/vinyl-processor.js?bugu';
import '../effects/stardust-chorus-processor.js?bugu';
import '../effects/vortex-phaser-processor.js?bugu';
import '../effects/tidal-filter-processor.js?bugu';
import '../effects/arcade-crusher-processor.js?bugu';
import '../effects/modern-delay-processor.js?bugu';
import '../effects/modern-reverb-processor.js?bugu';
import './capture-end.js';

export const BLOCK = 128;
const defaults = {};
export const stereo = (n = BLOCK) => [new Float32Array(n), new Float32Array(n)];

/** One engine with its values, run block by block. */
export class Unit {
  constructor(name, values, sync = null) {
    this.name = name;
    defaults[name] ??= Object.fromEntries(ENGINES[name].parameterDescriptors.map((p) => [p.name, p.defaultValue]));
    const all = { ...defaults[name], ...values };
    // quick: sines from the sample before, and no oversampling where the repeats are too dark to need it. 80 dB under the sound.
    this.node = new ENGINES[name]({ processorOptions: { settings: all, sync, quick: true } });
    this.values = Object.fromEntries(Object.entries(all).map(([key, value]) => [key, [Math.fround(value)]]));
    this.out = stereo();
    this.inputs = [null];
    this.outputs = [this.out];
  }

  /** Values not named go back to their default: the unit may come from another sound. */
  set(values) {
    for (const key in this.values) this.values[key][0] = Math.fround(values[key] ?? defaults[this.name][key]);
  }

  tell(data) { this.node.port.onmessage?.({ data }); }

  /** Forget the past at once, not by a fade. */
  clear() {
    if (typeof this.node.reset === 'function') this.node.reset();
    else if (typeof this.node.clear === 'function') this.node.clear();
    else this.tell({ type: 'reset' });
  }

  /** A block of silence that is not worked out. The gate of the engine (idle-gate.js) counts it all the same. */
  rest() { this.node._quietFrames += BLOCK; }

  run(input) {
    this.out[0].fill(0);
    this.out[1].fill(0);
    this.inputs[0] = input;
    this.node.process(this.inputs, this.outputs, this.values);
    return this.out;
  }
}
