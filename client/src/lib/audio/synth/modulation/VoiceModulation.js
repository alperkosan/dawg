import { mixSignals } from '../../offlineMix.js';
import { ADSREnvelope } from '../ADSREnvelope.js';

export const usable = (slots) => (Array.isArray(slots) ? slots : []).filter((s) => s?.enabled && s.source && s.destination);
const shapeOf = (slots) => usable(slots).map((s) => `${s.source}>${s.destination}>${s.curve || 'linear'}`).join();

/**
 * How far each played source is turned. Velocity has its middle at 64, so soft and hard notes pull in opposite
 * directions. The mod wheel and the pressure start at 0: at rest they must not change the sound.
 */
export function noteLevels(velocity, { aftertouch, modWheel } = {}) {
  const part = (x) => (x || 0) / 127;
  return { velocity: part(velocity) * 2 - 1, aftertouch: part(aftertouch), mod_wheel: part(modWheel) };
}

/** The same for the wheel and the pressure alone, as far as they are given. */
export function playedLevels({ aftertouch, modWheel }) {
  return {
    ...(aftertouch != null && { aftertouch: aftertouch / 127 }),
    ...(modWheel != null && { mod_wheel: modWheel / 127 })
  };
}

const SMOOTH = 0.015;
const POINTS = 257;
const curve = (f) => Float32Array.from({ length: POINTS }, (_, i) => f((2 * i) / (POINTS - 1) - 1));
const CURVES = {
  exponential: curve((x) => Math.sign(x) * x * x),
  's-curve': curve((x) => { const t = (x + 1) / 2; return t * t * (3 - 2 * t) * 2 - 1; }),
};

/**
 * A value that routes may push around but that stays within 0..1 where it lands.
 * Returns a ConstantSource: `offset` is both the value itself and the param to modulate.
 * `outputs` is a list of [param, curve]; the curve gives the result at -1, 0 and 1.
 */
export function clampedValue(context, value, time, outputs) {
  const source = context.createConstantSource();
  source.offset.setValueAtTime(value, time);
  for (const [param, shape] of outputs) {
    const shaper = context.createWaveShaper();
    shaper.curve = Float32Array.from(shape);
    param.cancelScheduledValues(0);
    param.setValueAtTime(0, 0);
    source.connect(shaper);
    shaper.connect(param);
  }
  source.start(time);
  return source;
}

/**
 * The routes of one voice, built from audio nodes: source -> amount -> param.
 * Runs in the audio thread, so it is smooth, adds to envelopes instead of replacing them,
 * and an exported song moves exactly like the one you hear.
 */
export class VoiceModulation {
  /**
   * @param targets  { 'filter.cutoff': { params: [AudioParam], depth: 4800 } }  depth = what 100% adds
   * @param levels   see noteLevels
   */
  constructor(context, { time, slots, lfos, envelopes, levels, velocity, targets }) {
    this.context = context;
    this.shape = shapeOf(slots);
    this.sources = new Map();
    this.nodes = [];

    const list = usable(slots);
    for (const { source } of list) if (!this.sources.has(source)) this._addSource(source, { time, lfos, envelopes, levels, velocity });

    const routes = new Map();
    this.amounts = list.map((slot) => {
      const source = this.sources.get(slot.source);
      const rate = slot.destination.match(/^lfo\.(\d)\.rate$/);
      const target = rate
        ? { params: [this.sources.get(`lfo_${rate[1]}`)?.node.frequency].filter(Boolean), depth: 10 }
        : targets[slot.destination];
      const amount = context.createGain();
      amount.gain.value = slot.amount || 0;
      this.nodes.push(amount);
      if (!source || !target?.params.length) return amount;
      source.node.connect(amount);
      let out = amount;
      if (CURVES[slot.curve]) {
        const shaper = context.createWaveShaper();
        shaper.curve = CURVES[slot.curve];
        out.connect(shaper);
        this.nodes.push(shaper);
        out = shaper;
      }
      const depth = context.createGain();
      depth.gain.value = target.depth;
      out.connect(depth);
      for (const param of target.params) {
        if (!routes.has(param)) routes.set(param, []);
        routes.get(param).push(depth);
      }
      this.nodes.push(depth);
      return amount;
    });

    // AudioParam sums its automated base value and connected signals. Even two
    // routes can round differently. Give it one ordered sum during export.
    for (const [param, inputs] of routes) {
      if (inputs.length > 1 && typeof context.startRendering === 'function') {
        const sum = context.createGain();
        this.nodes.push(sum);
        mixSignals(inputs, sum);
        sum.connect(param);
      } else {
        for (const input of inputs) input.connect(param);
      }
    }
  }

  _addSource(name, { time, lfos, envelopes, levels, velocity }) {
    const [kind, n] = name.split('_');
    if (kind === 'lfo') {
      const lfo = lfos[n - 1];
      if (!lfo) return;
      const node = this.context.createOscillator();
      node.type = lfo.waveform;
      node.frequency.value = lfo.frequency;
      node.start(time);
      this.sources.set(name, { node });
      return;
    }
    const node = this.context.createConstantSource();
    const source = { node };
    if (kind === 'env' && envelopes[name]) {
      source.settings = envelopes[name];
      source.envelope = new ADSREnvelope(this.context);
      source.envelope.setParams(source.settings.getParams());
      source.envelope.trigger(node.offset, time, 1, velocity);
    } else {
      node.offset.setValueAtTime(levels[name] ?? 0, time);
    }
    node.start(time);
    this.sources.set(name, source);
  }

  /** Same routes, perhaps other amounts? Then follow along; otherwise the next note picks them up. */
  setSlots(slots) {
    if (shapeOf(slots) !== this.shape) return false;
    usable(slots).forEach((s, i) => this.amounts[i].gain.setTargetAtTime(s.amount || 0, this.context.currentTime, SMOOTH));
    return true;
  }

  /** A sounding note follows the hand. */
  setLevels(levels) {
    for (const [name, value] of Object.entries(levels)) {
      this.sources.get(name)?.node.offset.setTargetAtTime(value, this.context.currentTime, SMOOTH);
    }
  }

  setLfo(index, lfo) {
    const node = this.sources.get(`lfo_${index + 1}`)?.node;
    if (!node) return;
    node.type = lfo.waveform;
    node.frequency.setTargetAtTime(lfo.frequency, this.context.currentTime, SMOOTH);
  }

  /** The next note of a mono voice. */
  retrigger(time, velocity, levels) {
    for (const [name, { node, envelope, settings }] of this.sources) {
      if (envelope) {
        envelope.setParams(settings.getParams());
        envelope.trigger(node.offset, time, 1, velocity);
      } else if (name in levels) node.offset.setValueAtTime(levels[name], time);
    }
  }

  release(time) {
    for (const { node, envelope } of this.sources.values()) envelope?.release(node.offset, time);
  }

  stop(time) {
    for (const { node } of this.sources.values()) node.stop(time);
  }

  disconnect() {
    for (const { node } of this.sources.values()) {
      node.stop();
      node.disconnect();
    }
    this.nodes.forEach((node) => node.disconnect());
    this.sources.clear();
    this.nodes = [];
  }
}
