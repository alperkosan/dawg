import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { BANDS, bandGains, createBandMap, fftToBands, peakOf } from './mixAnalysis';
import { MaskMeter } from './masking';
import { TimeTrail } from './TimeTrail';
import { bandsOf } from './stageActions';

const READ_MS = 30;      // often enough to tell one sixteenth from the next
const FFT_SIZE = 4096;
const LATE = FFT_SIZE / 8; // samples; a new sound shows in the spectrum about this long after it began
const NOTHING = new Float32Array(BANDS);
const MEMORY_S = 6;      // how long the stage remembers what a channel sounds like
const SILENCE = 1e-9;
const SETTLE_S = 4;      // the first seconds only look for the loudest sound
const SCALE_UP_DB = 10;  // beyond these the song has become another one, and the scale follows
const SCALE_DOWN_DB = -14;

/**
 * Listens to every channel after its fader. The taps hang beside the signal path and
 * exist only while the stage is open.
 */
export class SpectrumTaps {
  constructor() {
    this.taps = new Map();   // id -> { node, source, live, shape, sum, weight, power }
    this.masks = new MaskMeter();
    this.trail = new TimeTrail();
    this.pans = new Map();
    this.gains = new Map();  // id -> dB per band from fader and EQ
    this.lastForget = 0;
    this.buses = new Set();
    this.top = 0;
    this.age = 0;
    this.lastRead = 0;
    this.lastSync = 0;
    this.heard = false;
  }

  /** @param tracks [{ id, pan, type }] a bus carries sounds that are already here, so it covers nobody */
  sync(tracks, now) {
    const engine = AudioEngineGlobal.get();
    const ids = [...tracks.map((t) => t.id), 'master'];
    this.buses = new Set(tracks.filter((t) => t.type === 'bus').map((t) => t.id));
    const wanted = new Set(ids);
    this.lastSync = now;
    for (const [id, tap] of this.taps) if (!wanted.has(id)) this._drop(id, tap);
    if (!engine?.audioContext) return;
    ids.forEach((id) => {
      const source = id === 'master' ? engine.masterAnalyzer : engine.mixerInserts?.get(id)?.output;
      if (!source) return;
      let tap = this.taps.get(id);
      if (tap && tap.source !== source) { this._drop(id, tap); tap = null; }
      if (!tap) {
        const node = engine.audioContext.createAnalyser();
        node.fftSize = FFT_SIZE;
        node.smoothingTimeConstant = 0;
        const zeros = () => new Float32Array(BANDS);
        tap = { node, source, live: zeros(), shape: zeros(), sum: new Float64Array(BANDS), weight: 0, power: 0 };
        this.taps.set(id, tap);
        this.map ||= createBandMap(node.frequencyBinCount, engine.audioContext.sampleRate);
        this.buffer ||= new Float32Array(node.frequencyBinCount);
      }
      // Routing a channel to a bus cuts everything behind it; connecting twice does nothing
      try { source.connect(tap.node); } catch { /* the insert is going away */ }
    });
  }

  /** The mix as it is set now. A turned fader or EQ reshapes what is remembered at once, not after the next bars. */
  place(tracks, now = 0) {
    const sampleRate = AudioEngineGlobal.get()?.audioContext?.sampleRate;
    this.pans = new Map(tracks.map((t) => [t.id, t.pan || 0]));
    let changed = false;
    tracks.forEach((t) => {
      const bands = bandsOf(t);
      const before = this.gains.get(t.id);
      const volume = t.volume ?? 0;
      if (before && before.bands === bands && before.volume === volume && before.sampleRate === sampleRate) return;
      const eq = new Float32Array(BANDS);
      if (bands) bandGains(bands, eq, sampleRate);
      this.gains.set(t.id, { bands, volume, eq, sampleRate });
      const tap = this.taps.get(t.id);
      if (!before || !tap) return;
      changed = true;
      for (let i = 0; i < BANDS; i++) {
        const turned = 10 ** ((eq[i] - before.eq[i] + volume - before.volume) / 10);
        tap.sum[i] *= turned;
        tap.shape[i] *= turned;
      }
    });
    if (changed && now - this.lastForget > 500) { this.lastForget = now; this.masks.forget(); }
  }

  /**
   * Keeps the pen of the trail at the music, just far enough behind it that a hit is never seen in the
   * moment before it was played.
   */
  follow() {
    const engine = AudioEngineGlobal.get();
    const transport = engine?.transport;
    if (!transport?.isPlaying || !transport.getExactCurrentTick) return false;
    const { currentTime, sampleRate } = engine.audioContext;
    let tick = transport.getExactCurrentTick(currentTime - LATE / sampleRate);
    const { loopStartTick: from, loopEndTick: to } = transport;
    if (transport.loop && to > from && tick >= to) tick = from + ((tick - from) % (to - from));
    this.trail.setBar(transport.ticksPerBar / transport.ticksPerStep);
    this.trail.goTo(tick / transport.ticksPerStep);
    return true;
  }

  /** True when something was measured. */
  read(now) {
    if (now - this.lastRead < READ_MS || !this.map) return false;
    const seconds = Math.min(0.5, (now - this.lastRead) / 1000);
    this.lastRead = now;
    let total = 0;
    for (const tap of this.taps.values()) {
      tap.node.getFloatFrequencyData(this.buffer);
      tap.power = fftToBands(this.buffer, this.map, tap.live);
      total += tap.power;
    }
    if (total < SILENCE) return false;
    this.heard = true;

    const keep = Math.exp(-seconds / MEMORY_S);
    const sounds = [];
    for (const [id, tap] of this.taps) {
      // Loud moments teach the most, pauses nothing: a drum looks like its hits
      if (tap.power > SILENCE) {
        tap.weight = tap.weight * keep + tap.power * seconds;
        for (let i = 0; i < BANDS; i++) {
          tap.sum[i] = tap.sum[i] * keep + tap.live[i] * tap.power * seconds;
          tap.shape[i] = tap.sum[i] / tap.weight;
        }
      }
      if (id !== 'master' && !this.buses.has(id)) sounds.push({ id, pan: this.pans.get(id) || 0, live: tap.live, power: tap.power });
    }
    this.masks.update(sounds, seconds);
    if (this.follow()) {
      this.trail.write(sounds.map((s) => {
        const moment = s.power > SILENCE ? this.masks.moment(s.id) : null;
        return { id: s.id, power: s.power, live: s.live, covered: moment?.covered || NOTHING, by: moment?.by || null };
      }));
    }
    this._scale(sounds, seconds);
    return true;
  }

  /**
   * The size every body is measured against: the strongest band of the loudest channel. It holds still
   * while the user mixes, or turning one channel up would only make the others shrink.
   */
  _scale(sounds, seconds) {
    const loudest = sounds.reduce((top, s) => Math.max(top, peakOf(this.taps.get(s.id).shape)), 0);
    if (!(loudest > 0)) return;
    this.age += seconds;
    const off = 10 * Math.log10(loudest / (this.top || loudest));
    if (!this.top || off > SCALE_UP_DB || off < SCALE_DOWN_DB || (this.age < SETTLE_S && off > 0)) this.top = loudest;
  }

  get(id) { return this.taps.get(id); }

  _drop(id, tap) {
    try { tap.source.disconnect(tap.node); } catch { /* already gone */ }
    this.taps.delete(id);
    this.masks.drop(id);
    this.trail.drop(id);
  }

  dispose() {
    for (const [id, tap] of [...this.taps]) this._drop(id, tap);
  }
}
