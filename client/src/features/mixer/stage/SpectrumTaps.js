import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { BANDS, createBandMap, fftToBands, pairKey } from './mixAnalysis';

const READ_MS = 80;      // one FFT window; faster would read the same sound twice
const MEMORY_S = 6;      // how long the stage remembers what a channel sounds like
const SILENCE = 1e-9;
const AUDIBLE = 1e-6;

/**
 * Listens to every channel after its fader. The taps hang beside the signal path and
 * exist only while the stage is open.
 */
export class SpectrumTaps {
  constructor() {
    this.taps = new Map();   // id -> { node, source, live, shape, mean, power }
    this.shared = new Map(); // pairKey -> average of the weaker one, per band
    this.time = new Map();   // pairKey -> how much of the time both sound
    this.lastRead = 0;
    this.lastSync = 0;
    this.heard = false;
  }

  sync(ids, now) {
    const engine = AudioEngineGlobal.get();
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
        node.fftSize = 4096;
        node.smoothingTimeConstant = 0;
        const zeros = () => new Float32Array(BANDS);
        tap = { node, source, live: zeros(), shape: zeros(), mean: zeros(), power: 0 };
        this.taps.set(id, tap);
        this.map ||= createBandMap(node.frequencyBinCount, engine.audioContext.sampleRate);
        this.buffer ||= new Float32Array(node.frequencyBinCount);
      }
      // Routing a channel to a bus cuts everything behind it; connecting twice does nothing
      try { source.connect(tap.node); } catch { /* the insert is going away */ }
    });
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

    const k = 1 - Math.exp(-seconds / MEMORY_S);
    const sounding = [];
    for (const [id, tap] of this.taps) {
      const fresh = tap.shape.every((v) => v === 0) ? 1 : k;
      for (let i = 0; i < BANDS; i++) {
        tap.mean[i] += (tap.live[i] - tap.mean[i]) * k;
        // The shape is learned only while the channel sounds, so a pause does not blur it
        if (tap.power > SILENCE) tap.shape[i] += (tap.live[i] - tap.shape[i]) * fresh;
      }
      if (id !== 'master') sounding.push([id, tap]);
    }
    for (let a = 0; a < sounding.length; a++) {
      for (let b = a + 1; b < sounding.length; b++) {
        const [idA, A] = sounding[a];
        const [idB, B] = sounding[b];
        const key = pairKey(idA, idB);
        let both = this.shared.get(key);
        if (!both) {
          if (A.power < SILENCE || B.power < SILENCE) continue;
          this.shared.set(key, (both = new Float32Array(BANDS)));
        }
        const before = this.time.get(key) || 0;
        this.time.set(key, before + ((A.power > AUDIBLE && B.power > AUDIBLE ? 1 : 0) - before) * k);
        for (let i = 0; i < BANDS; i++) both[i] += (Math.min(A.live[i], B.live[i]) - both[i]) * k;
      }
    }
    return true;
  }

  get(id) { return this.taps.get(id); }

  _drop(id, tap) {
    try { tap.source.disconnect(tap.node); } catch { /* already gone */ }
    this.taps.delete(id);
    for (const key of this.shared.keys()) if (key.split('|').includes(id)) { this.shared.delete(key); this.time.delete(key); }
  }

  dispose() {
    for (const [id, tap] of [...this.taps]) this._drop(id, tap);
    this.shared.clear();
    this.time.clear();
  }
}
