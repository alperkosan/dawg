/**
 * METER SERVICE
 *
 * Centralized, high-performance metering system
 *
 * INNOVATION:
 * - Single requestAnimationFrame loop for ALL meters (not per-component)
 * - Batch processing: Read all analyzers once per frame
 * - Shared state: Subscribers get cached values (no redundant calculations)
 * - Lazy evaluation: Only process meters that have subscribers
 * - One pair of buffers for all channels
 * - Peaks in full precision over every sample since the last frame, left and right apart
 *
 * PERFORMANCE:
 * - 1 RAF loop vs N RAF loops (N = number of channels)
 * - O(1) analyzer reads per frame vs O(N)
 * - Zero React setState in loop (callbacks only when needed)
 */

import { AudioContextService } from './AudioContextService';
import { AudioEngineGlobal } from '../core/AudioEngineGlobal';
import { idleDetector } from '../utils/IdleDetector.js';

const WINDOW = 4096; // samples an analyser keeps: 93 ms, so a slow frame loses nothing
const RMS = 2048;
const toDb = (x) => (x > 0.001 ? 20 * Math.log10(x) : -60);

/**
 * Peak and RMS in dBFS of the two sides. A peak above 0 is shown as it is: a channel does not clip there, the master does.
 * @param {Float32Array[]} sides left and right, the newest sample last
 * @param {number} fresh how many of them came since the last look
 */
export function levelsOf(sides, fresh) {
  const [left, right] = sides.map((x) => {
    let peak = 0, sum = 0;
    for (let i = Math.max(0, x.length - fresh); i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
    for (let i = Math.max(0, x.length - RMS); i < x.length; i++) sum += x[i] * x[i];
    return { peak: toDb(peak), rms: toDb(Math.sqrt(sum / Math.min(RMS, x.length))) };
  });
  return { left: left.peak, right: right.peak, peak: Math.max(left.peak, right.peak), rms: Math.max(left.rms, right.rms) };
}
const SILENT = { left: -60, right: -60, peak: -60, rms: -60 };
const BARS = Object.keys(SILENT);

class MeterService {
  constructor() {
    this.subscribers = new Map(); // trackId -> Set of callback functions
    this.meterCache = new Map();  // trackId -> { peak, rms, timestamp }
    this.isRunning = false;
    this.rafId = null;
    this.lastUpdate = 0;

    // ⚡ IDLE OPTIMIZATION
    this.isIdle = false;
    this.pausedDueToIdle = false;

    // Performance settings
    this.UPDATE_INTERVAL = 16; // 60fps
    this.FALLOFF_RATE = 30;    // dB per second

    this.taps = new Map(); // trackId -> what listens behind its fader, see _tap
    this.buffers = [new Float32Array(WINDOW), new Float32Array(WINDOW)]; // for all of them, one after the other

    // ⚡ IDLE OPTIMIZATION: Setup idle detection
    this._setupIdleDetection();
  }

  /**
   * ⚡ IDLE OPTIMIZATION: Pause meters when idle (no playback and no user activity)
   */
  _setupIdleDetection() {
    idleDetector.onIdle(() => {
      // Only pause if not playing audio
      const audioEngine = AudioEngineGlobal.get();
      const isPlaying = audioEngine?.transport?.state === 'started';

      if (!isPlaying && this.isRunning) {
        this.pausedDueToIdle = true;
        this.stop();
        console.log('😴 MeterService: Paused (idle, not playing)');
      }
    });

    idleDetector.onActive(() => {
      // Resume if was paused due to idle and still have subscribers
      if (this.pausedDueToIdle && this.subscribers.size > 0) {
        this.pausedDueToIdle = false;
        this.start();
        console.log('👁️ MeterService: Resumed (active)');
      }
    });
  }

  /**
   * Subscribe a component to meter updates
   * @param {string} trackId - Channel ID
   * @param {Function} callback - Called with { peak, rms, left, right } in dB, and `now`, the peak before it is smoothed, when values change
   * @returns {Function} Unsubscribe function
   */
  subscribe(trackId, callback) {
    if (!this.subscribers.has(trackId)) {
      this.subscribers.set(trackId, new Set());
    }

    this.subscribers.get(trackId).add(callback);

    // Start the loop if this is the first subscriber
    if (!this.isRunning) {
      this.start();
    }

    // Return unsubscribe function
    return () => {
      const subs = this.subscribers.get(trackId);
      if (subs) {
        subs.delete(callback);

        // Clean up if no more subscribers for this track
        if (subs.size === 0) {
          this.subscribers.delete(trackId);
          this.meterCache.delete(trackId);
          this._untap(trackId);
        }

        // Stop the loop if no more subscribers
        if (this.subscribers.size === 0) {
          this.stop();
        }
      }
    };
  }

  /**
   * Start the centralized meter loop
   */
  start() {
    if (this.isRunning) return;

    this.isRunning = true;
    this.lastUpdate = performance.now();
    this.rafId = requestAnimationFrame(this.update.bind(this));

    console.log('🎚️ MeterService started');
  }

  /**
   * Stop the meter loop
   */
  stop() {
    if (!this.isRunning) return;

    this.isRunning = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    console.log('🎚️ MeterService stopped');
  }

  /**
   * Main update loop - processes ALL meters in a single pass
   */
  update(timestamp) {
    if (!this.isRunning) return;

    // Throttle to target FPS
    const elapsed = timestamp - this.lastUpdate;
    if (elapsed < this.UPDATE_INTERVAL) {
      this.rafId = requestAnimationFrame(this.update.bind(this));
      return;
    }

    const deltaTime = elapsed / 1000; // seconds
    this.lastUpdate = timestamp;

    // Get audio engine once (not in loop)
    const audioEngine = AudioEngineGlobal.get();
    if (!audioEngine) {
      this.rafId = requestAnimationFrame(this.update.bind(this));
      return;
    }

    // ✅ BATCH PROCESSING: Process all subscribed channels in one pass
    for (const [trackId, callbacks] of this.subscribers.entries()) {
      if (callbacks.size === 0) continue; // Skip if no active subscribers

      const levels = this._read(trackId, audioEngine);
      if (!levels) continue;

      // Up at once, down at an even pace
      const cached = this.meterCache.get(trackId) || SILENT;
      const fall = this.FALLOFF_RATE * deltaTime, shown = { now: levels.peak }; // the sound itself, the rest is for the eye
      for (const name of BARS) shown[name] = Math.max(levels[name], cached[name] - fall, -60);
      this.meterCache.set(trackId, shown);

      // Notify subscribers (only if values changed significantly)
      if (BARS.some((name) => Math.abs(shown[name] - cached[name]) > 0.1 || (shown[name] === -60 && cached[name] > -60))) {
        for (const callback of callbacks) callback(shown);
      }
    }

    // Schedule next frame
    this.rafId = requestAnimationFrame(this.update.bind(this));
  }

  /**
   * Listens to both sides of a channel behind its fader, pan and mute. Nothing in the channel is changed for it.
   * A channel can be made anew under the same id.
   */
  _tap(trackId, { audioContext, mixerInserts }) {
    const source = mixerInserts?.get(trackId)?.output;
    let tap = this.taps.get(trackId);
    if (tap && tap.source !== source) { this._untap(trackId); tap = null; }
    if (!source || !audioContext) return null;
    if (!tap) {
      const splitter = audioContext.createChannelSplitter(2);
      const sides = [0, 1].map((side) => {
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = WINDOW;
        splitter.connect(analyser, side);
        return analyser;
      });
      tap = { source, splitter, sides, seen: audioContext.currentTime };
      source.connect(splitter);
      this.taps.set(trackId, tap);
    }
    return tap;
  }

  _untap(trackId) {
    const tap = this.taps.get(trackId);
    if (!tap) return;
    try { tap.source.disconnect(tap.splitter); } catch { /* that channel is gone */ }
    tap.splitter.disconnect();
    this.taps.delete(trackId);
  }

  _read(trackId, engine) {
    const tap = this._tap(trackId, engine);
    if (!tap) return null;
    const { currentTime, sampleRate } = engine.audioContext;
    // A little more than has passed: the clock of the sound moves in blocks
    const fresh = Math.min(WINDOW, Math.ceil((currentTime - tap.seen) * sampleRate) + 256);
    if (currentTime <= tap.seen) return SILENT; // it sleeps: nothing new was heard
    tap.seen = currentTime;
    tap.sides.forEach((analyser, side) => analyser.getFloatTimeDomainData(this.buffers[side]));
    return levelsOf(this.buffers, fresh);
  }

  /**
   * Get current meter value (synchronous, from cache)
   * @param {string} trackId
   * @returns {{ peak: number, rms: number, left: number, right: number, now?: number }}
   */
  getCurrentValue(trackId) {
    return this.meterCache.get(trackId) || SILENT;
  }

  /**
   * Clear all subscribers and stop (cleanup)
   */
  destroy() {
    this.stop();
    this.subscribers.clear();
    this.meterCache.clear();
    for (const trackId of [...this.taps.keys()]) this._untap(trackId);
  }
}

// Singleton instance
export const meterService = new MeterService();

// Auto-cleanup on page unload
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    meterService.destroy();
  });
}
