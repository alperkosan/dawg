/**
 * Multiband compressor: see ../multiband/bands.js. (The three fixed bands of Hyperdrive are multiband-compressor-processor.js.)
 *
 * Posts { type: 'bands', bands: [{ level, taken }] } every 8 blocks: for each part its loudest sample in them and the most that was taken (dB).
 * Takes { type: 'hear', band }: only that part is heard, -1 for all. Only a window asks for it, so no file ever holds it.
 */
import { gated } from '../idle-gate.js';
import { MOST_BANDS, Multiband } from '../multiband/bands.js';

const REPORT = 8;
const ALL = [['count', 3, 2, 4], ['cut1', 150, 30, 16000], ['cut2', 2500, 30, 16000], ['cut3', 7000, 30, 16000], ['knee', 6, 0, 24], ['wet', 1, 0, 1], ['output', 0, -24, 24]];
const EACH = [['On', 1, 0, 1], ['Threshold', -24, -60, 0], ['Ratio', 2, 1, 20], ['Attack', 15, 0.1, 200], ['Release', 150, 5, 2000], ['Gain', 0, -18, 18]];
const PARAMETERS = [...ALL, ...Array.from({ length: MOST_BANDS }, (_, i) => EACH.map(([name, ...rest]) => [`band${i + 1}${name}`, ...rest])).flat()];

class MultibandProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return PARAMETERS.map(([name, defaultValue, minValue, maxValue]) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' }));
  }

  constructor() {
    super();
    this.multiband = new Multiband(globalThis.sampleRate || 48000);
    this.settings = { cuts: [0, 0, 0], hear: -1, bands: Array.from({ length: MOST_BANDS }, () => ({})) };
    this.block = 0;
    this.port.onmessage = ({ data }) => { if (data?.type === 'hear') this.settings.hear = data.band ?? -1; };
  }

  process(inputs, outputs, p) {
    const [input] = inputs, [output] = outputs, { settings } = this;
    if (!input?.[0] || !output?.[0]) return true;
    settings.count = p.count[0]; settings.knee = p.knee[0]; settings.wet = p.wet[0]; settings.output = p.output[0];
    for (let i = 0; i < 3; i++) settings.cuts[i] = p[`cut${i + 1}`][0];
    for (let i = 0; i < MOST_BANDS; i++) {
      const band = settings.bands[i], name = `band${i + 1}`;
      band.on = p[`${name}On`][0] >= 0.5; band.threshold = p[`${name}Threshold`][0]; band.ratio = p[`${name}Ratio`][0];
      band.attack = p[`${name}Attack`][0]; band.release = p[`${name}Release`][0]; band.gain = p[`${name}Gain`][0];
    }
    this.multiband.process(input, output, settings);
    if (++this.block === REPORT) {
      this.block = 0;
      this.port.postMessage({ type: 'bands', bands: this.multiband.report() });
    }
    return true;
  }
}

registerProcessor('multiband-processor', gated(MultibandProcessor, { hold: 2.5 }));
