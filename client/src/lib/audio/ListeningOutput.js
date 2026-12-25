/**
 * The last stop before the user's speakers, where the mix can be heard as other speakers would play
 * it. Meters, measurements and exports sit before it and never change.
 */
import { speakers } from '@/lib/audio/speakers';

const FADE_S = 0.012;

// Butterworth of the fourth order; Q of these two types is in dB
const steep = (type, frequency) => [-5.33, 2.32].map((Q) => ({ type, frequency, Q }));

/**
 * Roughly a phone lying on a table. Every phone differs: measured ones give little below 500 Hz and
 * stick out around 6 kHz.
 */
export const SPEAKERS = {
  normal: null,
  mono: [],
  phone: [...steep('highpass', 480), { type: 'peaking', frequency: 6000, Q: 1, gain: 4 }, { type: 'lowpass', frequency: 14000, Q: -3 }],
};

export function createSpeaker(context, name) {
  return SPEAKERS[name].map(({ type, frequency, Q, gain = 0 }) => {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = Q;
    filter.gain.value = gain;
    return filter;
  });
}

export class ListeningOutput {
  constructor(context) {
    this.context = context;
    this.speaker = 'normal';
    this.input = context.createGain();
    this.direct = context.createGain();
    this.input.connect(this.direct);
    this.direct.connect(speakers(context));
    this.path = null;
  }

  setSpeaker(name) {
    if (name === this.speaker || !(name in SPEAKERS)) return;
    this.speaker = name;
    this._close();
    if (name !== 'normal') this._open(name);
    this._fade(this.direct, name === 'normal' ? 1 : 0);
  }

  _open(name) {
    const { context } = this;
    const mono = context.createGain();
    mono.channelCount = 1;
    mono.channelCountMode = 'explicit';
    const out = context.createGain();
    out.gain.value = 0;
    const nodes = [mono, ...createSpeaker(context, name), out];
    [this.input, ...nodes, speakers(context)].reduce((a, b) => { a.connect(b); return b; });
    this.path = nodes;
    this._fade(out, 1);
  }

  _close() {
    const nodes = this.path;
    if (!nodes) return;
    this.path = null;
    this._fade(nodes[nodes.length - 1], 0);
    // Taken apart only when nothing is heard through it any more
    setTimeout(() => {
      try { this.input.disconnect(nodes[0]); } catch { /* the engine is gone */ }
      nodes.forEach((node) => node.disconnect());
    }, 200);
  }

  _fade({ gain }, to) {
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(to, this.context.currentTime, FADE_S);
  }
}
