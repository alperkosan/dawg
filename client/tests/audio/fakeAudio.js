/** An audio context that only remembers what was asked of it: params keep their events, nodes their connections. */
export class FakeParam {
  constructor(value) { this.now = value; this.events = []; }
  get value() { return this.now; }
  set value(x) { this.now = x; this.events.push(['value', x]); }
  setValueAtTime(x, t) { this.now = x; this.events.push(['set', x, t]); }
  linearRampToValueAtTime(x, t) { this.now = x; this.events.push(['line', x, t]); }
  exponentialRampToValueAtTime(x, t) { this.now = x; this.events.push(['curve', x, t]); }
  setTargetAtTime(x, t) { this.now = x; this.events.push(['target', x, t]); }
  setValueCurveAtTime(curve, t, length) { this.now = curve[curve.length - 1]; this.events.push(['shape', this.now, t + length]); }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); }
  cancelAndHoldAtTime(t) { this.events.push(['hold', t]); }
}

const PARAMS = {
  Gain: { gain: 1 }, Oscillator: { frequency: 440, detune: 0 }, BiquadFilter: { frequency: 350, detune: 0, Q: 1, gain: 0 }, ConstantSource: { offset: 1 },
  StereoPanner: { pan: 0 }, Delay: { delayTime: 0 }, WaveShaper: {}, BufferSource: { playbackRate: 1, detune: 0 }, Convolver: {},
  DynamicsCompressor: { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 },
};

export function fakeContext(currentTime = 0) {
  const context = { currentTime, sampleRate: 44100, made: [], waves: [] };
  for (const [kind, params] of Object.entries(PARAMS)) {
    context[`create${kind}`] = () => {
      const node = {
        kind, outputs: new Set(), started: null, stopped: null,
        connect(to) { this.outputs.add(to); return to; },
        disconnect(to) { if (to) this.outputs.delete(to); else this.outputs.clear(); },
        start(t = 0) { this.started = t; }, stop(t = 0) { this.stopped = t; }, setPeriodicWave(wave) { this.wave = wave; },
      };
      for (const [name, value] of Object.entries(params)) node[name] = Object.assign(new FakeParam(value), { of: node });
      context.made.push(node);
      return node;
    };
  }
  context.createPeriodicWave = (real, imag) => { const wave = { real, imag }; context.waves.push(wave); return wave; };
  context.createBuffer = (channels, length, sampleRate) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (c) => data[c] };
  };
  return context;
}

/** Everything of one kind that was made, in order. */
export const madeOf = (context, kind) => context.made.filter((node) => node.kind === kind);
