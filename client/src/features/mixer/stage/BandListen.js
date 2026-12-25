import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

const HALF_WIDTH = Math.SQRT2; // an octave in all
const FADE_S = 0.012;
const MAKE_UP = 1.55;          // the filters take 4 dB from their own middle

/**
 * Lets only one region of frequencies through to the speakers while it is held. It sits behind
 * everything else, so meters, the stage and an export never notice.
 */
export class BandListen {
  constructor() { this.path = null; }

  start(freq) {
    const path = this._open(freq);
    if (!path) return;
    clearTimeout(path.closing);
    this.move(freq);
    this._fade(path, 0, MAKE_UP);
  }

  move(freq) {
    if (!this.path) return;
    const { ctx, filters } = this.path;
    filters.forEach((f) => f.frequency.setTargetAtTime(this._edge(f, freq), ctx.currentTime, 0.02));
  }

  stop() {
    const { path } = this;
    if (!path) return;
    this._fade(path, 1, 0);
    clearTimeout(path.closing);
    // The filters go only when nothing is heard through them any more
    path.closing = setTimeout(() => {
      this.path = null;
      try { path.from.disconnect(path.filters[0]); } catch { /* the engine is gone */ }
      [...path.filters, path.band].forEach((n) => n.disconnect());
    }, 400);
  }

  _open(freq) {
    if (this.path) return this.path;
    const engine = AudioEngineGlobal.get();
    const from = engine?.masterAnalyzer;
    const monitor = engine?.mixerService?.monitor;
    const ctx = engine?.audioContext;
    const speakers = engine?.mixerService?.listening?.input;
    if (!from || !monitor || !ctx || !speakers) return null;
    const filters = ['highpass', 'highpass', 'lowpass', 'lowpass'].map((type) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = -3.01; // in dB for these two types; more than this lifts the edges
      return f;
    });
    const band = ctx.createGain();
    band.gain.value = 0;
    this.path = { ctx, from, filters, band, monitor, closing: 0 };
    filters.forEach((f) => { f.frequency.value = this._edge(f, freq); });
    [from, ...filters, band, speakers].reduce((a, b) => { a.connect(b); return b; });
    return this.path;
  }

  _fade({ ctx, band, monitor }, whole, part) {
    [[monitor.gain, whole], [band.gain, part]].forEach(([gain, to]) => {
      gain.cancelScheduledValues(ctx.currentTime);
      gain.setTargetAtTime(to, ctx.currentTime, FADE_S);
    });
  }

  _edge(filter, freq) {
    const edge = filter.type === 'highpass' ? freq / HALF_WIDTH : freq * HALF_WIDTH;
    return Math.max(10, Math.min(edge, this.path.ctx.sampleRate / 2 - 100));
  }
}
