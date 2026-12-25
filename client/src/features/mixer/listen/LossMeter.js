/** Finds the channels that other speakers would lose. */
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { createSpeaker } from '@/lib/audio/ListeningOutput';
import { kWeight } from '../reference/mixMeasure';

const FFT_SIZE = 2048;
const MEMORY_S = 8;
const SYNC_MS = 1000;
/** Quieter than this against the loudest channel is not missed when it goes, in dB. */
const FAINT = -30;
/**
 * How much more than the whole mix a channel has to lose before it is told, in dB. A sound that is
 * only wide loses 3 in mono; beyond that its sides cancel.
 */
const LOST = { mono: 5, phone: 8 };

const dB = (power) => 10 * Math.log10(power + 1e-20);

/** Loudness of one moment: as mixed, and out of the speaker. Spectra are in dB. */
export function momentOf(left, right, middle, weight, speaker) {
  let mixed = 0;
  let heard = 0;
  for (let i = 1; i < weight.length; i++) {
    mixed += weight[i] * (10 ** (left[i] / 10) + 10 ** (right[i] / 10));
    heard += weight[i] * speaker[i] * 2 * 10 ** (middle[i] / 10);
  }
  return { mixed, heard };
}

/**
 * Every speaker takes something from everything, and the listener turns the volume up for that. What
 * goes missing is what loses clearly more than the rest.
 * @param channels [{ id, mixed, heard }]
 */
export function findLost(channels, speaker) {
  const total = (key) => channels.reduce((sum, c) => sum + c[key], 0);
  if (!(total('mixed') > 0)) return [];
  const usual = dB(total('heard')) - dB(total('mixed'));
  const loudest = Math.max(...channels.map((c) => c.mixed));
  return channels
    .filter((c) => c.mixed > 0 && dB(c.mixed) - dB(loudest) > FAINT)
    .map((c) => ({ id: c.id, loss: Math.max(-40, dB(c.heard) - dB(c.mixed) - usual) }))
    .filter((c) => c.loss <= -LOST[speaker])
    .sort((a, b) => a.loss - b.loss);
}

export class LossMeter {
  constructor(speaker) {
    this.speaker = speaker;
    this.taps = new Map(); // id -> { source, nodes, mixed, heard }
    this.lastRead = 0;
    this.lastSync = 0;
    this.seconds = 0;      // of music heard so far
  }

  /** @param ids the channels that carry sounds of their own */
  read(ids, now) {
    const engine = AudioEngineGlobal.get();
    const context = engine?.audioContext;
    if (!context) return;
    if (!this.lastSync || now - this.lastSync > SYNC_MS) this._sync(engine, context, ids, now);

    const seconds = Math.min(0.5, (now - this.lastRead) / 1000);
    this.lastRead = now;
    const moments = [...this.taps.values()].map((tap) => {
      const [left, right, middle] = tap.nodes.analysers.map((node, i) => { node.getFloatFrequencyData(this.buffers[i]); return this.buffers[i]; });
      return [tap, momentOf(left, right, middle, this.weight, this.response)];
    });
    if (!moments.some(([, m]) => m.mixed > 1e-9)) return;
    this.seconds += seconds;
    const keep = Math.exp(-seconds / MEMORY_S);
    moments.forEach(([tap, m]) => {
      tap.mixed = tap.mixed * keep + m.mixed * seconds;
      tap.heard = tap.heard * keep + m.heard * seconds;
    });
  }

  lost() {
    return findLost([...this.taps].map(([id, { mixed, heard }]) => ({ id, mixed, heard })), this.speaker);
  }

  _sync(engine, context, ids, now) {
    this.lastSync = now;
    if (!this.weight) {
      const bins = FFT_SIZE / 2;
      const hz = Float32Array.from({ length: bins }, (_, i) => (i * context.sampleRate) / FFT_SIZE);
      this.weight = Float32Array.from(hz, (f) => kWeight(f, context.sampleRate));
      this.response = new Float32Array(bins).fill(1);
      const gain = new Float32Array(bins);
      const phase = new Float32Array(bins);
      createSpeaker(context, this.speaker).forEach((filter) => {
        filter.getFrequencyResponse(hz, gain, phase);
        gain.forEach((g, i) => { this.response[i] *= g * g; });
      });
      this.buffers = [0, 1, 2].map(() => new Float32Array(bins));
    }
    const wanted = new Set(ids);
    for (const [id, tap] of this.taps) {
      if (!wanted.has(id) || tap.source !== engine.mixerInserts?.get(id)?.output) this._drop(id, tap);
    }
    wanted.forEach((id) => {
      const source = engine.mixerInserts?.get(id)?.output;
      if (!source) return;
      if (!this.taps.has(id)) this.taps.set(id, { source, nodes: this._listen(context), mixed: 0, heard: 0 });
      // Routing a channel to a bus cuts everything behind it; connecting twice does nothing
      try { source.connect(this.taps.get(id).nodes.input); } catch { /* the insert is going away */ }
    });
  }

  _listen(context) {
    const input = context.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    const sides = context.createChannelSplitter(2);
    // An analyser on its own hears both sides mixed to one, which is the mono sum
    const analysers = [0, 1, 2].map(() => {
      const node = context.createAnalyser();
      node.fftSize = FFT_SIZE;
      node.smoothingTimeConstant = 0;
      return node;
    });
    input.connect(sides);
    sides.connect(analysers[0], 0);
    sides.connect(analysers[1], 1);
    input.connect(analysers[2]);
    return { input, sides, analysers };
  }

  _drop(id, { source, nodes }) {
    try { source.disconnect(nodes.input); } catch { /* already gone */ }
    nodes.input.disconnect();
    nodes.sides.disconnect();
    this.taps.delete(id);
  }

  dispose() {
    for (const [id, tap] of [...this.taps]) this._drop(id, tap);
  }
}
