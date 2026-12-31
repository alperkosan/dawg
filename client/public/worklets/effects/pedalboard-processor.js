/**
 * Pedalboard: see ../pedalboard/board.js
 *
 * While a window watches ({ type: 'watch', on }) it posts { type: 'cables', cables: { input, [kind]: { wave, peak } } } every
 * 8 blocks: what leaves each pedal. { type: 'sync' } is the place in the song, see songTempo.js.
 */
import { gated } from '../idle-gate.js';
import { Board } from '../pedalboard/board.js';
import { PARAMS } from '../pedalboard/params.js';

const REPORT = 8;
const NAMES = PARAMS.map(([name]) => name);

class PedalboardProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      ...PARAMS.map(([name, defaultValue, minValue, maxValue]) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' })),
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    this.board = new Board(sampleRate);
    this.values = {};
    this.beats = 0;
    this.bpm = 120;
    this.sync = options?.processorOptions?.sync || null;
    this.block = 0;
    this.port.onmessage = ({ data }) => {
      if (data?.type === 'sync' && !data.then) this.sync = data;
      if (data?.type === 'watch') this.board.watch = data.on ? {} : null;
    };
  }

  process(inputs, outputs, parameters) {
    const [input] = inputs, [output] = outputs;
    if (!input?.[0] || !output?.[0]) return true;
    for (let i = 0; i < NAMES.length; i++) this.values[NAMES[i]] = parameters[NAMES[i]][0];
    this.bpm = parameters.bpm[0];
    const perSample = this.bpm / 60 / sampleRate, n = output[0].length;
    if (this.sync) { this.beats = this.sync.beats + (currentTime - this.sync.time) * this.bpm / 60; this.sync = null; }
    this.board.process(input, output, this.values, { beats: Math.max(0, this.beats), perSample, bpm: this.bpm }, n);
    this.beats += n * perSample;
    if (this.board.watch && ++this.block >= REPORT) {
      this.block = 0;
      this.port.postMessage({ type: 'cables', cables: this.board.watch });
      for (const cable of Object.values(this.board.watch)) cable.peak = 0;
    }
    return true;
  }

  slept(seconds) { this.beats += seconds * this.bpm / 60; this.board.slept(seconds); }
}

registerProcessor('pedalboard-processor', gated(PedalboardProcessor, { hold: 4 }));
