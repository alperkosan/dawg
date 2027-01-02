/**
 * 🎬 RENDER ENGINE
 *
 * High-performance audio rendering system
 * Supports real-time and offline rendering of patterns and arrangements
 */

import { wavBlob } from './wavWriter.js';
import { measureRendering } from './renderTiming.js';
import { mixInput, timedMixInput } from './offlineMix.js';
import { attachAutomation, automateOffline } from '@/lib/automation/AutomationStage';
import { patternPlan, songPlan } from '@/lib/automation/automationValues';
import { STEP, SongMover, atTheirMost, movedSends } from '@/lib/automation/SongMover';
import { isAutomation } from '@/lib/automation/songAutomation';
import { tempoMapOf } from '@/lib/automation/tempoMap';
import { tempo } from './synth/LFO.js';
import { noteExpression, pressureAt } from './noteExpression.js';
import { AudioContextService } from '../services/AudioContextService';
import { AudioEngineGlobal } from '../core/AudioEngineGlobal';
import {
  getCurrentBPM,
  getCurrentSampleRate,
  stepsToBeat,
  beatsToSeconds,
  STEPS_PER_BEAT,
  BEATS_PER_BAR,
  RENDER_CONFIG,
  checkRenderSize,
  SYNTH_CONFIG,
  DEFAULT_BIT_DEPTH
} from './audioRenderConfig';
import { EffectFactory } from './effects';
import { busesFedBy, connectKeys, mixerTiming, renderOffsets, routeLatency, stereoChannels } from './mixerRoutes.js';
import { complete, withKeys } from './keyTracks.js';
import { heardPattern, heardPatterns } from './swing.js';
import { originalOf } from './effects/make-room/settings.js';
import { inParts, patternInParts } from './padRoutes.js';
import { onePass } from './rowCycles.js';
import { synthLatency } from './synth/synthLatency.js';
import { backLead, backPatch, usable } from './instruments/layer/back.js';
import { isSynth, readPatch } from './synth/synthPatch.js';
import { setRenderPosition } from './effects/songTempo.js';
import { readyForRender } from './effects/bugu/BuguEffect.js';
import { readyForRender as roomsReady } from './effects/make-room/MakeRoomEffect.js';
import { readyForRender as hitsReady } from './effects/transient/TransientEffect.js';
import { tailOf } from './effects/bugu/sounds.js';
import { readyForRender as notesReady } from './effects/NoteEffect.js';
import { tailOf as roomTail } from '../../../public/worklets/reverb/rules.js';
import { tailOf as echoTail } from '../../../public/worklets/delay/rules.js';
import { noteStarts, noteSteps } from '../utils/clipNotes';
import { patternSteps } from '../automation/automationValues';
import { calculatePatternLoopLength } from '../utils/patternUtils.js';
import {
  ensureEffectWorkletsLoaded,
  collectEffectTypesFromMixerTracks
} from './effects/workletRegistry';
// ✅ SYNC: Import AutomationManager for automation support in offline rendering
import { UnifiedMixerNode } from '../core/UnifiedMixerNode'; // ✅ NEW: Import for Wasm mixing
import { SampleLoader } from './instruments/loaders/SampleLoader';
import { audioAssetManager } from './AudioAssetManager';
import { MixerInsert } from '../core/MixerInsert';
import { roundToSample } from '@/lib/core/utils/SampleAccurateTime.js';
import { scheduleFades } from '@/lib/audio/clipFades.js';
import { passesEffects, playedParts } from './clipParts.js';
import { tapChannels } from './channelTaps.js';

/** Two channels, also while only a mono sound plays: a panner in the centre takes 3 dB from one channel and nothing from two. */
const inStereo = (node) => Object.assign(node, { channelCount: 2, channelCountMode: 'explicit' });

// The sender may be disposed first. Release sidechain taps while both ends still exist.
function disposeBuses(buses) {
  for (const { ghost } of buses.values()) {
    for (const id of ghost?.sidechainConnections?.keys() || []) ghost.updateSidechainSource(id, null);
  }
  for (const bus of buses.values()) {
    try { bus?.ghost?.dispose?.(); } catch { /* keep releasing the remaining channels */ }
  }
}

const BLOCK = 128; // samples
const SETTLING = 20; // seconds: longer than any effect goes on by itself before it sleeps, see idle-gate.js
const SETTLED = 1; // seconds, where there are no effects to wait for
const PLUGGED_AHEAD = 0.15; // seconds before it sounds that the studio connects a recording: the lookahead of ContinuousScheduler

/** A recording without a mixer channel plays through its track in the arrangement, as useArrangementStore sets it up live. */
const throughTrack = (id, { name = id, volume = 1, pan = 0 } = {}) => ({
  id: `arr-${id}`, name, type: 'track', gain: Math.max(0, Math.min(2, volume)), pan, output: 'master', insertEffects: []
});

// Only the paths before the master need relative scheduling offsets.
function delays(tracks, ids, rate, includeTracks, includeMaster, instruments) {
  const trackLatencies = new Map();
  const delayOf = (instrument = {}) => {
    const { type, mixerTrackId, preset = isSynth(type) ? readPatch(type, instrument) : null } = instrument;
    return (trackLatencies.get(mixerTrackId || 'master') || 0) + synthLatency(type, preset, rate);
  };
  let globalMaxLatencySamples = 0;
  if (includeTracks) {
    for (const id of ids) {
      const latency = routeLatency(id, tracks, rate, false);
      trackLatencies.set(id, latency);
      globalMaxLatencySamples = Math.max(globalMaxLatencySamples, latency);
    }
  }
  // A sound behind a recording is asked for before the beat, also on the first one
  for (const instrument of instruments) globalMaxLatencySamples = Math.max(globalMaxLatencySamples, delayOf(instrument) + backLead(instrument?.back, rate));
  const master = includeMaster ? routeLatency('master', tracks, rate) : 0;
  return { trackLatencies, delayOf, globalMaxLatencySamples, trim: globalMaxLatencySamples + master };
}

// How late the song reaches each insert, for effects that follow the beat. A stem has no master behind it.
const arrival = (tracks, rate, trim, master) => renderOffsets(master ? tracks : { ...tracks, master: undefined }, rate, trim);

const DELAY_BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3];

function insertTail(fx, bpm, timed) {
  const values = fx.settings || fx.parameters || {};
  const p = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value?.value ?? value]));
  if (fx.bypass || fx.enabled === false || p.wet === 0) return 0;
  const type = (fx.type || fx.effectType || '').toLowerCase();
  if (type === 'bugu') return tailOf(values, bpm);
  if (/^modern-?reverb$/.test(type) && p.engine >= 0.5) return timed(roomTail(p), true);
  if (type.includes('reverb') || type.includes('atmos')) {
    return (p.preDelay ?? 0.018) + (p.decay ?? 2.5) + 0.8;
  }
  if (!type.includes('delay')) return 0;
  if (p.engine >= 0.5) return timed(echoTail(p, bpm));

  const sync = p.tempoSync ? (DELAY_BEATS[p.noteDivision] ?? 1) * 60 / bpm : 0;
  const late = p.timing === 0 && p.diffusion > 0;
  const l = Math.min(6, sync || p.timeLeft || 0.375) + (late ? 0.0186 : 0);
  const r = Math.min(6, sync || p.timeRight || 0.5) + (late ? 0.0198 : 0);
  const a = p.feedbackLeft ?? 0.4, b = p.feedbackRight ?? 0.4;
  // First repeat plus enough trips around the loop to lose 60 dB.
  const repeats = f => f <= 0 ? 1 : f >= 1 ? Infinity : 1 + Math.ceil(-3 / Math.log10(f));
  if (p.pingPong === 1) {
    const pairs = repeats(0.81 * a * b);
    return Math.max(2.5, (l + r) * pairs);
  }
  if (p.pingPong > 0) return Math.max(2.5, Math.max(l, r) * repeats(Math.max(a, b) * (1 - 0.1 * p.pingPong)));
  return Math.max(2.5, l * repeats(a), r * repeats(b));
}

// Inserts in series add time. Parallel paths only need the longest tail.
function renderTail(tracks, ids, bpm, includeTracks, includeMaster, { release = 1.2, pattern = false, wrap = false } = {}) {
  // Include the release with either new engine. Keep the old lengths for other songs.
  let includeRelease = false;
  let longestRoom = 0;
  const timed = (seconds, room = false) => {
    includeRelease = true;
    if (room) longestRoom = Math.max(longestRoom, seconds);
    return seconds;
  };
  const chain = track => (track?.insertEffects || track?.effects || [])
    .reduce((seconds, fx) => seconds + insertTail(fx, bpm, timed), 0);
  const seen = new Set();
  const route = id => {
    if (!id) return 0;
    const track = tracks[id];
    if (!track || id === 'master' || seen.has(id) || track.muted || track.mute) return 0;
    seen.add(id);
    let longest = route(track.output || 'master');
    for (const send of Array.isArray(track.sends) ? track.sends : []) {
      if (send?.level > 0) longest = Math.max(longest, route(send.busId));
    }
    seen.delete(id);
    return chain(track) + longest;
  };
  let seconds = 0;
  if (includeTracks) for (const id of ids) seconds = Math.max(seconds, route(id));
  if (includeMaster) seconds += chain(tracks.master);
  if (pattern && !includeRelease) return 0;
  if (wrap && !longestRoom) return 0;
  // A 20 s room can still be above the file trim at the old ceiling.
  return Math.min(Math.max(20, longestRoom + release), seconds + (includeRelease ? release : 0));
}

// In the order they sound; at the same moment a note ends before the next begins. Mono voices glide, hold and
// let go by that order, live as in the file.
const inOrder = (events) => events.sort((a, b) => {
  const dt = a.time - b.time;
  if (Math.abs(dt) > 1e-6) return dt;
  return (a.type === 'off' ? 0 : 1) - (b.type === 'off' ? 0 : 1);
});

function playEvent(instrument, { type, midiNote, velocity, params, releaseVelocity }, time) {
  if (type === 'pass') instrument.passNote?.(midiNote, velocity);
  else if (type === 'on') instrument.noteOn?.(midiNote, velocity, time, params);
  else instrument.noteOff?.(midiNote, time, releaseVelocity);
}

const playNotes = ({ instrument, events = [] }) => inOrder(events).forEach((event) => playEvent(instrument, event, event.time));

/** Some instruments play from recordings of their notes, which have to be there before the first one. */
const prepared = (entries) => Promise.all([...entries].map(({ instrument, events = [] }) => instrument.prepare?.([...new Set(events.filter(({ type }) => type !== 'pass').map(({ midiNote }) => midiNote))])));

/** Effects that read the song get what they need before the first sample. */
// Not what the live knob stands at: a file made right after Stop would be as quiet as the fade
const masterLevelOf = (engine) => engine?.playbackFacade?.getPlaybackService?.()?.masterLevel ?? engine?.masterGain?.gain?.value ?? 0.8;

const effectsReady = (context) => Promise.all([readyForRender(context), roomsReady(context), hitsReady(context), notesReady(context)]);

async function renderAligned(context, trim) {
  await effectsReady(context);
  const raw = await measureRendering(context);
  if (!trim) return raw;
  const out = context.createBuffer(raw.numberOfChannels, raw.length - trim, raw.sampleRate);
  for (let ch = 0; ch < raw.numberOfChannels; ch++) out.getChannelData(ch).set(raw.getChannelData(ch).subarray(trim));
  return out;
}

export class RenderEngine {
  constructor() {
    this.isRendering = false;
    this.renderQueue = [];
    // ✅ SYNC: Auto-sync sample rate with real-time audio engine
    // Try to get sample rate immediately, fallback to default if audio engine not ready
    this.sampleRate = this._getSyncedSampleRate();

    // ✅ SYNC: Auto-update sample rate when audio engine becomes available
    this._setupSampleRateSync();

    // ✅ FIX: Silent initialization - don't log during module load
    // Will be logged when actually used
  }

  /**
   * ✅ SYNC: Get sample rate synced with real-time audio engine
   * @private
   */
  _getSyncedSampleRate() {
    try {
      const syncedRate = getCurrentSampleRate();
      if (syncedRate && syncedRate > 0) {
        return syncedRate;
      }
    } catch {
      // Audio engine not ready yet, use default
    }
    return 44100; // Default fallback
  }

  /**
   * ✅ SYNC: Setup automatic sample rate synchronization
   * @private
   */
  _setupSampleRateSync() {
    // Try to sync immediately
    this.updateSampleRate();

    // Also sync before each render to ensure accuracy
    // This will be called in renderPattern, renderArrangement, etc.
  }

  /**
   * ✅ SYNC: Update sample rate when audio engine becomes available
   * Now ensures sample rate matches real-time audio engine
   */
  updateSampleRate() {
    const newSampleRate = getCurrentSampleRate();
    if (newSampleRate !== this.sampleRate && newSampleRate > 0) {
      const oldRate = this.sampleRate;
      this.sampleRate = newSampleRate;
      console.log(`🎬 RenderEngine: Sample rate synced ${oldRate} → ${newSampleRate} (matches real-time engine)`);
    }
  }

  // =================== PATTERN RENDERING ===================

  /**
   * Render a pattern to audio buffer
   * @param {object} patternData - Pattern data with notes
   * @param {object} options - Render options
   * @returns {Promise<object>} Render result with audio buffer
   */
  async renderPattern(patternData, options = {}) {
    // ✅ SYNC: Ensure sample rate is synced before rendering
    this.updateSampleRate();

    const {
      sampleRate = this.sampleRate, // Use synced sample rate
      bitDepth = 16,
      includeEffects = true,
      includeTrackEffects = includeEffects,
      includeMasterEffects = true,
      applyMasterVolume = includeMasterEffects,
      fadeOut = true,
      length = null, // Auto-calculate if null
      startTime = 0,
      endTime = null
    } = options;

    // ✅ SYNC: Warn if sample rate doesn't match real-time engine
    const realTimeSampleRate = getCurrentSampleRate();
    if (sampleRate !== realTimeSampleRate && realTimeSampleRate > 0) {
      console.warn(`⚠️ RenderEngine: Sample rate mismatch! Render: ${sampleRate}Hz, Real-time: ${realTimeSampleRate}Hz`);
      console.warn(`   Using render sample rate: ${sampleRate}Hz (export may differ from live playback)`);
    }

    console.log(`🎬 Rendering pattern: ${patternData.name || patternData.id}`, {
      ...options,
      sampleRate: `${sampleRate}Hz (real-time: ${realTimeSampleRate}Hz)`,
      bitDepth,
      qualityPreset: options.quality ? 'Custom/Object' : 'Unknown'
    });

    try {
      this.isRendering = true;

      // 🕒 ADC PRE-CALCULATION: Determine latency before buffer creation
      patternData = complete(patternInParts(patternData));
      patternData = onePass(heardPattern(patternData, patternData.instruments));
      const tracks = patternData.mixerTracks || {};
      const mixerTracks = Array.isArray(tracks) ? Object.fromEntries(tracks.map(t => [t.id, t])) : tracks;
      const played = Object.keys(patternData.data || {}).map(id => patternData.instruments?.[id]).filter(Boolean);
      const adc = delays(mixerTracks, played.map(inst => inst.mixerTrackId || 'master'), sampleRate, includeTrackEffects, includeMasterEffects, played);
      let renderLength = length || await this._calculatePatternLength(patternData, { sampleRate, mixerTracks, includeTrackEffects, includeMasterEffects });

      console.log(`🎬 DEBUG: Calculated pattern length (with ADC): ${renderLength} frames`);
      console.log(`🎬 DEBUG: Pattern data:`, patternData);

      // SAFETY: Ensure minimum render length
      const minRenderLength = sampleRate * RENDER_CONFIG.MIN_RENDER_TIME;
      if (renderLength < minRenderLength) {
        console.warn(`🎬 Pattern too short (${renderLength} frames), using minimum length: ${minRenderLength}`);
        renderLength = minRenderLength;
      }

      // FINAL SAFETY: Absolute minimum
      if (renderLength <= 0) {
        console.error(`🎬 CRITICAL: Invalid render length ${renderLength}, forcing to minimum`);
        renderLength = sampleRate * RENDER_CONFIG.MIN_RENDER_TIME * 2; // 2x minimum as fallback
      }

      const renderDuration = renderLength / sampleRate;

      // ✅ WASM INTEGRATION: Check if we should use Wasm Mixer
      const audioEngine = AudioEngineGlobal.get();
      if (!audioEngine) {
        throw new Error('Audio engine not available');
      }
      const useWasmMixer = audioEngine.useWasmMixer;

      console.log(`🎬 Rendering with length: ${renderLength} frames (${renderDuration.toFixed(2)}s)`);
      if (useWasmMixer) {
        console.log('🚀 Using UnifiedMixerNode (Wasm) for offline rendering');
      }

      checkRenderSize(renderLength + adc.trim, sampleRate);
      const offlineContext = new OfflineAudioContext(2, renderLength + adc.trim, sampleRate);
      setRenderPosition(offlineContext, getCurrentBPM(), 0, arrival(mixerTracks, sampleRate, adc.trim, includeMasterEffects), {
        clips: [{ patternId: patternData.id, startTime: 0, duration: calculatePatternLoopLength(patternData) / 4, loop: true }],
        patterns: { [patternData.id]: patternData }, instruments: patternData.instruments, tracks: mixerTracks
      });

      // ✅ LOAD WORKLETS: Ensure all effect processors are loaded
      await this._loadEffectWorklets(
        offlineContext,
        collectEffectTypesFromMixerTracks(patternData.mixerTracks)
      );

      // Get audio engine for instrument data
      if (!audioEngine) {
        throw new Error('Audio engine not available');
      }

      // Create master bus (instruments will connect here instead of destination)
      const masterBus = offlineContext.createGain();
      masterBus.gain.setValueAtTime(1.0, offlineContext.currentTime);

      // ✅ WASM: Initialize offline mixer if needed
      let offlineMixer = null;
      let trackToChannelMap = new Map();

      if (useWasmMixer) {
        try {
          offlineMixer = await this._createOfflineUnifiedMixer(offlineContext, patternData.mixerTracks);
          console.log('✅ Offline UnifiedMixer initialized');

          // Connect mixer to master bus
          offlineMixer.connect(masterBus);

          // Create mapping for tracks
          this._mapTracksToOfflineChannels(offlineMixer, patternData.mixerTracks, trackToChannelMap);
        } catch (err) {
          console.error('❌ Failed to create offline Wasm mixer, falling back to legacy:', err);
          // Fallback happens automatically as 'offlineMixer' remains null
        }
      }

      // 🎚️ MIXER SETUP: Create offline buses and channels (Ghost Mixer)
      // Map<busId, { input: AudioNode, output: AudioNode, effects: Array, ... }>
      const offlineBuses = await this._createOfflineBuses(offlineContext, patternData.mixerTracks, masterBus, {
        ...options,
        includeTrackEffects, timing: mixerTiming(mixerTracks, sampleRate)
      });

      // Render each instrument's notes (pass master bus as destination)
      const ghostInstruments = await this._renderInstrumentNotes(
        patternData.data,
        offlineContext,
        audioEngine,
        {
          includeEffects: includeTrackEffects,
          mixerTracks, ...adc,
          automationData: options.automationData, // Pass automation data
          patternId: patternData.id,
          startTime,
          endTime,
          patternData,
          masterBus,
          offlineMixer,
          trackToChannelMap,
          // ✅ FIX: Provide function to get bus channel for sends
          getBusChannel: (busId) => offlineBuses.get(busId)
        }
      );

      // Apply master channel effects (OPTIONAL: disabled for 1:1 freeze/consolidation so Master FX aren't doubled!)
      const masterChannel = mixerTracks.master;

      let finalOutput = masterBus;

      if (includeMasterEffects && masterChannel) {
        console.log('🎛️ Applying master channel processing...');
        finalOutput = await this._createOfflineMixerChannel(offlineContext, masterBus, masterChannel);
      }

      // Apply master volume only when rendering full master mixdown (not 1:1 stem/clip consolidation)
      if (applyMasterVolume) {
        const masterVolume = masterLevelOf(audioEngine);
        if (masterVolume !== 1.0) {
          console.log(`🎚️ Applying master volume: ${masterVolume.toFixed(2)}`);
          const masterVolumeNode = offlineContext.createGain();
          masterVolumeNode.gain.setValueAtTime(masterVolume, offlineContext.currentTime);
          finalOutput.connect(masterVolumeNode);
          finalOutput = masterVolumeNode;
        }
      }

      // Connect to destination
      finalOutput.connect(offlineContext.destination);

      // Apply post-processing (fade out on final output)
      if (fadeOut) {
        this._applyFadeOut(finalOutput, RENDER_CONFIG.DEFAULT_FADE_OUT);
      }

      // Allow worklet port.postMessage (e.g. MultiBandEQ bands) to settle before offline render begins
      await new Promise(resolve => setTimeout(resolve, 20));

      // Render offline context
      const renderedBuffer = await renderAligned(offlineContext, adc.trim);

      // Cleanup offline ghost instances
      ghostInstruments.forEach(g => {
        try { g?.instrument?.dispose?.(); } catch { /* ignore */ }
      });
      disposeBuses(offlineBuses);

      const result = {
        audioBuffer: renderedBuffer,
        duration: renderedBuffer.duration,
        sampleRate: renderedBuffer.sampleRate,
        channels: renderedBuffer.numberOfChannels,
        patternId: patternData.id,
        patternName: patternData.name,
        renderTime: Date.now(),
        options: options
      };

      console.log(`🎬 Pattern rendered successfully: ${result.duration.toFixed(2)}s`);
      return result;

    } catch (error) {
      console.error('🎬 Pattern render failed:', error);
      throw error;
    } finally {
      this.isRendering = false;
    }
  }

  /**
   * Create and setup an offline UnifiedMixerNode
   * @private
   */
  async _createOfflineUnifiedMixer(offlineContext, mixerTracks) {
    const mixer = new UnifiedMixerNode(offlineContext, 32);

    // Initialize (loads Wasm)
    await mixer.initialize();

    // Map mixer tracks to channels and set params
    // We allocate channels sequentially 0..N
    let channelIdx = 0;

    // Helper to process a single track
    const configureTrack = (track) => {
      if (!track) return -1;
      if (channelIdx >= 32) return -1;

      const currentIdx = channelIdx++;

      // Apply parameters
      mixer.setChannelParams(currentIdx, {
        gain: track.volume ?? track.gain ?? 1.0,
        pan: track.pan ?? 0.0,
        mute: track.mute ?? false,
        solo: track.solo ?? false,
        eqActive: false,
        compActive: false
      });

      return currentIdx;
    };

    // If mixerTracks is array
    if (Array.isArray(mixerTracks)) {
      mixerTracks.forEach(track => {
        if (track.id !== 'master') configureTrack(track);
      });
    } else if (mixerTracks) {
      // If object
      Object.values(mixerTracks).forEach(track => {
        if (track.id !== 'master') configureTrack(track);
      });
    }

    return mixer;
  }

  /**
   * Map track IDs to allocated offline channels
   * @private
   */
  _mapTracksToOfflineChannels(offlineMixer, mixerTracks, map) {
    let channelIdx = 0;

    const mapTrack = (track) => {
      if (!track || track.id === 'master') return;
      if (channelIdx >= 32) return;
      map.set(track.id, channelIdx);
      channelIdx++;
    };

    if (Array.isArray(mixerTracks)) {
      mixerTracks.forEach(track => mapTrack(track));
    } else if (mixerTracks) {
      Object.values(mixerTracks).forEach(track => mapTrack(track));
    }
  }

  /**
   * 🚀 STREAMING RENDER: Render arrangement in a single pass
   * Replaces legacy pattern stitching with continuous signal path rendering
   */
  async renderArrangement(patternSequence, options = {}) {
    console.log(`🎬 Rendering arrangement with ${patternSequence.length} pattern occurrences (Streaming Mode)`);

    if (!patternSequence || patternSequence.length === 0) {
      throw new Error('Arrangement is empty');
    }

    patternSequence = patternSequence.map((part) => ({ ...part, patternData: onePass(heardPattern(part.patternData, part.patternData.instruments)) }));

    // 1. Pre-sync sample rate
    this.updateSampleRate();
    const sampleRate = options.sampleRate || this.sampleRate;
    const bpm = options.bpm || getCurrentBPM();

    try {
      this.isRendering = true;

      // 2. TIMELINE ANALYSIS: Find max duration and collect all required tracks/instruments
      let maxArrangementDuration = 0;
      const allEffectTypes = new Set();
      const allMixerTracks = new Map(); // id -> trackData
      const allInstruments = new Map(); // id -> instrumentData
      const playing = new Set();

      for (const { patternData, startTime, duration } of patternSequence) {
        // ✅ TIMING FIX: Convert beats/steps to seconds if they aren't already
        // In the arrangement, startTime is usually beats.
        const startTimeSeconds = beatsToSeconds(startTime, bpm);
        const durationSeconds = duration ? beatsToSeconds(duration, bpm) : 0;

        const endTimeSeconds = startTimeSeconds + durationSeconds;
        maxArrangementDuration = Math.max(maxArrangementDuration, endTimeSeconds);

        // Collect effect types for worklet pre-loading
        if (patternData.mixerTracks) {
          collectEffectTypesFromMixerTracks(patternData.mixerTracks).forEach(t => allEffectTypes.add(t));
          Object.entries(patternData.mixerTracks).forEach(([id, track]) => {
            const key = track?.id || id;
            if (!allMixerTracks.has(key)) allMixerTracks.set(key, track);
          });
        }

        for (const [id, notes] of Object.entries(patternData.data || {})) {
          if (Array.isArray(notes) && notes.some(note => note && !note.isMuted)) playing.add(id);
        }
        if (patternData.instruments) {
          Object.entries(patternData.instruments).forEach(([id, inst]) => {
            if (!allInstruments.has(id)) allInstruments.set(id, inst);
          });
        }
      }

      const tracks = Object.fromEntries(allMixerTracks);
      const includeEffects = options.includeEffects !== false;
      const ids = Array.from(playing, id => allInstruments.get(id))
        .filter(inst => !inst?.mute && !inst?.muted && !inst?.isMuted)
        .map(inst => inst?.mixerTrackId || 'master');
      const tail = renderTail(tracks, ids, bpm, includeEffects, includeEffects);
      const renderDurationSeconds = maxArrangementDuration + Math.max(5, tail);
      const renderLength = Math.ceil(renderDurationSeconds * sampleRate);

      console.log(`🎬 Arrangement Timeline: ${maxArrangementDuration.toFixed(2)}s. Rendering ${renderDurationSeconds.toFixed(2)}s with tails.`);

      // 3. CREATE OFFLINE CONTEXT
      const allIds = Array.from(allInstruments.values(), inst => inst.mixerTrackId || 'master');
      const adc = delays(tracks, allIds, sampleRate, includeEffects, includeEffects, allInstruments.values());
      checkRenderSize(renderLength + adc.trim, sampleRate);
      const offlineContext = new OfflineAudioContext(2, renderLength + adc.trim, sampleRate);
      setRenderPosition(offlineContext, bpm, 0, arrival(tracks, sampleRate, adc.trim, includeEffects), {
        clips: patternSequence.map(({ patternData, startTime, duration }) => ({ patternId: patternData.id, startTime, duration })),
        patterns: Object.fromEntries(patternSequence.map(({ patternData }) => [patternData.id, patternData])), instruments: Object.fromEntries(allInstruments), tracks
      });

      // 4. LOAD WORKLETS
      await this._loadEffectWorklets(offlineContext, Array.from(allEffectTypes));

      // 5. SETUP MIXER (GHOSTS)
      const masterBus = offlineContext.createGain();
      // The fader of the master stays, also without effects
      const master = includeEffects ? tracks.master : tracks.master && { ...tracks.master, insertEffects: [] };
      const output = master ? await this._createOfflineMixerChannel(offlineContext, masterBus, master) : masterBus;
      output.connect(offlineContext.destination);
      const ghostMixer = await this._createOfflineBuses(offlineContext, tracks, masterBus, { includeTrackEffects: includeEffects, timing: mixerTiming(tracks, sampleRate) });

      // 6. SETUP INSTRUMENTS (GHOSTS)
      const ghostInstruments = new Map(); // instrumentId -> { instrument, outputNode }
      // This will be populated lazily or upfront. For streaming, upfront is better for resource planning.

      // 7. MULTI-PASS SCHEDULING: Iterate sequence and schedule notes
      const plan = songPlan(
        patternSequence.map(({ patternData, startTime, duration }) => ({ patternId: patternData.id, startTime, duration })),
        Object.fromEntries(patternSequence.map(({ patternData }) => [patternData.id, patternData]))
      );
      const secondsPerStep = beatsToSeconds(stepsToBeat(1), bpm);

      for (const { patternData, startTime: patternStartTimeBeats } of patternSequence) {
        const patternStartTimeSeconds = beatsToSeconds(patternStartTimeBeats, bpm);
        const innerPatternData = patternData.data || {};

        for (const [instrumentId, notes] of Object.entries(innerPatternData)) {
          if (!notes || notes.length === 0) continue;

          const instrumentStore = allInstruments.get(instrumentId);
          const mixerTrackId = instrumentStore?.mixerTrackId || 'master';
          const ghostInsert = ghostMixer.get(mixerTrackId);
          const adcDelay = (adc.globalMaxLatencySamples - adc.delayOf(instrumentStore)) / sampleRate;
          const destination = ghostInsert ? ghostInsert.input : masterBus;

          // Lazy initialize instrument if not exists
          if (!ghostInstruments.has(instrumentId)) {
            const instrumentConfig = instrumentStore || { type: 'sample' };
            const instrument = await this._createGhostInstrument(offlineContext, instrumentConfig);
            if (instrument) {
              instrument.output.connect(mixInput(destination));
              ghostInstruments.set(instrumentId, instrument);
              automateOffline(instrument.instrument, plan.get(instrumentId), instrumentId, (time) => Math.max(0, time - adcDelay) / secondsPerStep)(renderDurationSeconds + adcDelay);
            }
          }

          const instrument = ghostInstruments.get(instrumentId);
          if (!instrument) continue;

          // Schedule each note with timeline offset
          for (const note of notes) {
            // ✅ FIX: Use unified scheduling that combines pattern offset + note local time
            const noteWithOffset = { ...note, startTimeSecondsOverride: patternStartTimeSeconds };
            await this._scheduleInstrumentNoteOnTimeline(instrument, noteWithOffset, offlineContext, { ...options, adcDelay, patternId: patternData.id, instrumentId });
          }
        }
      }

      await prepared(ghostInstruments.values());
      ghostInstruments.forEach(playNotes);

      // 8. RENDER
      const renderedBuffer = await renderAligned(offlineContext, adc.trim);
      this.isRendering = false;

      console.log(`🎬 Arrangement rendered successfully: ${renderedBuffer.duration.toFixed(2)}s`);
      return {
        audioBuffer: renderedBuffer,
        duration: renderedBuffer.duration,
        sampleRate: renderedBuffer.sampleRate,
        patterns: patternSequence.length,
        renderTime: Date.now()
      };

    } catch (error) {
      this.isRendering = false;
      console.error('🎬 Arrangement render failed:', error);
      throw error;
    }
  }

  /**
   * 🏗️ GHOST INSTRUMENT: Create a full 1:1 instrument instance for offline rendering
   * Uses the exact same Instrument classes as live playback (polyphony + SynthMasterFX + masterGain)
   * @private
   */
  async _createGhostInstrument(context, config) {
    const type = config.type || (config.audioBuffer || config.buffer ? 'sample' : 'unknown');

    try {
      if (type === 'vasynth' || type === 'synth') {
        const { VASynthInstrument } = await import('./instruments/synth/VASynthInstrument.js');
        const instrument = new VASynthInstrument(config, context);
        await instrument.initialize();
        return { instrument, type: 'vasynth', output: attachAutomation(instrument, config).output };
      }

      if (type === 'zenith') {
        const { ZenithSynthInstrument } = await import('./instruments/synth/ZenithSynthInstrument.js');
        const instrument = new ZenithSynthInstrument(config, context);
        await instrument.initialize();
        return { instrument, type: 'zenith', output: attachAutomation(instrument, config).output };
      }

      if (type === 'sample' || type === 'sampler') {
        const { InstrumentFactory } = await import('./instruments/InstrumentFactory.js');
        const audioEngine = AudioEngineGlobal.get();
        const liveInst = config.id ? audioEngine?.instruments?.get(config.id) : null;

        // Multi-sampled instrument: reuse already-decoded live sampleBuffers Map when available!
        const isMultiSampled = Array.isArray(config.multiSamples) && config.multiSamples.length > 0;
        // (not while the channel is changing to other recordings: those it has are the old ones)
        if (isMultiSampled && liveInst?.sampleBuffers instanceof Map && liveInst.sampleBuffers.size > 0 && !liveInst.arriving) {
          const instrument = await InstrumentFactory.createPlaybackInstrument({ ...config, type: 'sample' }, context, { sampleBuffers: liveInst.sampleBuffers });
          return { instrument, type: 'sample', output: instrument.output };
        }

        // ✅ ROBUST BUFFER LOOKUP: Reuse live engine buffer first (zero HTTP latency!), then caches
        let buffer = config.audioBuffer || config.buffer || liveInst?.sampleBuffer || liveInst?.buffer || (config.id ? audioEngine?.sampleBuffers?.get(config.id) : null);

        if (!buffer) {
          const assetKey = config.url ||
            (config.data && config.data.url) ||
            config.assetId ||
            (config.samples && config.samples[0] && config.samples[0].url);

          if (assetKey) {
            // Handle base64 data URLs (AI-generated instruments)
            if (assetKey.startsWith('data:')) {
              try {
                const response = await fetch(assetKey);
                const arrayBuffer = await response.arrayBuffer();
                buffer = await context.decodeAudioData(arrayBuffer);
              } catch (error) {
                console.error(`❌ Failed to decode base64 audio data:`, error);
              }
            } else {
              buffer = audioAssetManager.getAsset(assetKey)?.buffer
                || audioAssetManager.getAssetByUrl(assetKey)?.buffer
                || SampleLoader.getCached(assetKey);

              if (!buffer) {
                buffer = await audioAssetManager.loadAsset(assetKey);
              }
            }
          }
        }

        const instrument = await InstrumentFactory.createPlaybackInstrument(
          { ...config, type: 'sample' },
          context,
          { existingBuffer: buffer }
        );

        const output = instrument.output || instrument.masterGain || instrument.gainNode;
        return { instrument, type: 'sample', output };
      }

      console.warn(`🏗️ Ghost instrument for ${type} not fully implemented yet`);
    } catch (err) {
      console.error(`❌ Failed to create ghost instrument ${type}:`, err);
    }

    return null;
  }

  /**
   * 🎹 TIMELINE SCHEDULING: Put a note on the absolute timeline of its instrument, see playNotes
   * Unified for all instrument types
   * @private
   */
  async _scheduleInstrumentNoteOnTimeline(ghostEntry, note, context, options) {
    if (note.isMuted) return;
    const bpm = getCurrentBPM();

    // ✅ FIX: Calculate absolute start time (Timeline Offset + Note Local Offset)
    const timelineOffsetSeconds = note.startTimeSecondsOverride ?? 0;
    const noteLocalSteps = note.startTime ?? note.time ?? 0;
    const noteLocalSeconds = beatsToSeconds(stepsToBeat(noteLocalSteps), bpm);

    let timelineStartSeconds = timelineOffsetSeconds + noteLocalSeconds;

    // Apply ADC delay relative to the global render
    timelineStartSeconds += options.adcDelay || 0;

    // Duration
    const noteLength = beatsToSeconds(stepsToBeat(noteSteps(note)), bpm);

    // Pitch
    const pitchValue = note.pitch ?? note.note;
    let midiNote = 60;
    if (typeof pitchValue === 'string') {
      midiNote = this._noteNameToMidi(pitchValue);
    } else if (typeof pitchValue === 'number') {
      midiNote = pitchValue;
    }

    // Velocity: notes may be stored in MIDI 0-127 (default 100) OR normalized 0-1!
    // Never multiply 0-127 by 127 again (that caused +34 dB clipping on synths!).
    const rawVel = note.velocity ?? 100;
    const midiVelocity = rawVel > 1
      ? Math.max(1, Math.min(127, Math.round(rawVel)))
      : Math.max(1, Math.min(127, Math.round(rawVel * 127)));

    const { params, duration, releaseVelocity } = noteExpression(note, {
      secondsPerStep: beatsToSeconds(stepsToBeat(1), bpm),
      duration: noteLength,
      aftertouch: pressureAt(options.patternId, options.instrumentId, note.written ?? noteLocalSteps)
    });
    ghostEntry.events ??= [];
    ghostEntry.events.push(
      { type: 'on', time: timelineStartSeconds, midiNote, velocity: midiVelocity, params },
      { type: 'off', time: timelineStartSeconds + duration, midiNote, releaseVelocity }
    );
  }

  /**
   * Render an audio sample with effects to a new audio buffer
   * @param {AudioBuffer} sourceBuffer - Original audio buffer
   * @param {Object} options - Render options with effects, fade, gain, playback rate
   * @returns {Promise<AudioBuffer>} Rendered audio buffer
   */
  async renderSampleWithEffects(sourceBuffer, options = {}) {
    const {
      fadeIn = 0,           // in seconds
      fadeOut = 0,          // in seconds
      gain = 0,             // in dB
      playbackRate = 1.0,   // time stretch
      sampleOffset = 0,     // start offset in seconds
      duration = null,      // render duration (null = full length)
      effects = []          // array of effect processors
    } = options;

    console.log('🎬 Rendering sample with effects:', options);

    try {
      this.isRendering = true;

      // Calculate render length
      const sourceDuration = sourceBuffer.duration;
      const actualDuration = duration || (sourceDuration - sampleOffset);
      const renderDuration = actualDuration / playbackRate; // Adjust for playback rate
      const renderLength = Math.ceil(renderDuration * this.sampleRate);

      // Create offline context
      const offlineContext = new OfflineAudioContext(
        sourceBuffer.numberOfChannels,
        renderLength,
        this.sampleRate
      );

      // ✅ LOAD WORKLETS: Ensure all effect processors are loaded
      const inlineEffects =
        Array.isArray(effects) ? effects.map(effect => effect?.type || effect?.workletName) : [];
      await this._loadEffectWorklets(offlineContext, inlineEffects);

      // Create source
      const source = offlineContext.createBufferSource();
      source.buffer = sourceBuffer;
      source.playbackRate.value = playbackRate;

      // Create gain node
      const gainNode = offlineContext.createGain();
      const gainLinear = Math.pow(10, gain / 20);
      gainNode.gain.value = gainLinear;

      // Apply fade in
      if (fadeIn > 0) {
        gainNode.gain.setValueAtTime(0, 0);
        gainNode.gain.linearRampToValueAtTime(gainLinear, fadeIn);
      }

      // Apply fade out
      if (fadeOut > 0) {
        const fadeOutStart = renderDuration - fadeOut;
        if (fadeOutStart > 0) {
          gainNode.gain.setValueAtTime(gainLinear, fadeOutStart);
          gainNode.gain.linearRampToValueAtTime(0, renderDuration);
        }
      }

      // Connect audio graph
      source.connect(gainNode);

      // Apply effects chain
      let currentNode = gainNode;
      if (effects && effects.length > 0) {
        currentNode = await this._applyEffectChain(effects, gainNode, offlineContext);
      }

      // Connect to destination
      currentNode.connect(offlineContext.destination);

      // Start playback with offset
      source.start(0, sampleOffset, actualDuration);

      // Render
      await effectsReady(offlineContext);
      const renderedBuffer = await measureRendering(offlineContext);

      console.log(`🎬 Sample rendered: ${renderedBuffer.duration.toFixed(2)}s`);
      return renderedBuffer;

    } catch (error) {
      console.error('🎬 Sample render failed:', error);
      throw error;
    } finally {
      this.isRendering = false;
    }
  }

  /**
   * Render an arrangement track (clip sequence) to audio buffer
   * @param {Array} clips - Array of clips on the track
   * @param {Map} instruments - Instruments map
   * @param {Object} patterns - Patterns object
   * @param {Object} options - Render options
   * @returns {Promise<AudioBuffer>} Rendered audio buffer
   */
  async renderTrackToAudio(clips, instruments, patterns, options = {}) {
    const {
      bpm = 140,
      startTime = 0,     // in beats
      endTime = null,    // in beats, null = auto-calculate
      includeEffects = true,
      normalize = false
    } = options;

    console.log(`🎬 Rendering track with ${clips.length} clips`, options);

    try {
      this.isRendering = true;

      // Calculate render duration
      let trackEndTime = endTime;
      if (!trackEndTime) {
        trackEndTime = Math.max(...clips.map(c => c.startTime + c.duration));
      }

      const renderDurationBeats = trackEndTime - startTime;
      const renderDurationSeconds = (renderDurationBeats * 60) / bpm;
      const renderLength = Math.ceil(renderDurationSeconds * this.sampleRate);

      // Create offline context
      const offlineContext = new OfflineAudioContext(2, renderLength, this.sampleRate);
      setRenderPosition(offlineContext, bpm, startTime);

      // ✅ LOAD WORKLETS: Ensure all effect processors are loaded
      await this._loadEffectWorklets(offlineContext);

      // Render each clip
      for (const clip of clips) {
        // Skip clips outside render range
        if (clip.startTime + clip.duration < startTime) continue;
        if (clip.startTime > trackEndTime) continue;

        const clipStartSeconds = roundToSample(offlineContext, ((clip.startTime - startTime) * 60) / bpm);

        if (clip.type === 'audio') {
          // Render audio clip
          await this._renderAudioClipToContext(
            clip,
            instruments,
            offlineContext,
            clipStartSeconds,
            bpm
          );
        } else if (clip.type === 'pattern') {
          // Render pattern clip
          const pattern = patterns[clip.patternId];
          if (pattern) {
            // Use existing renderPattern logic to get a buffer
            // This ensures we use the full engine capabilities (VASynth, Worklets, etc.)
            const result = await this.renderPattern(pattern, {
              sampleRate: this.sampleRate,
              includeEffects: includeEffects,
              length: (clip.duration * 60 / bpm) * this.sampleRate // Limit to clip duration
            });

            if (result && result.audioBuffer) {
              const source = offlineContext.createBufferSource();
              source.buffer = result.audioBuffer;
              source.connect(offlineContext.destination);
              source.start(clipStartSeconds);
            }
          }
        }
      }

      // Render offline context
      await effectsReady(offlineContext);
      let renderedBuffer = await measureRendering(offlineContext);

      // Normalize if requested
      if (normalize) {
        renderedBuffer = this._normalizeBuffer(renderedBuffer);
      }

      console.log(`🎬 Track rendered: ${renderedBuffer.duration.toFixed(2)}s`);
      return renderedBuffer;

    } catch (error) {
      console.error('🎬 Track render failed:', error);
      throw error;
    } finally {
      this.isRendering = false;
    }
  }

  // =================== INSTRUMENT RENDERING ===================

  /**
   * Render individual instrument notes using Ghost Instruments (Optimized)
   */
  async _renderInstrumentNotes(patternData, offlineContext, audioEngine, options) {
    const masterBusNode = options.masterBus || offlineContext.destination;
    const sampleRate = offlineContext.sampleRate;
    const { mixerTracks, delayOf, globalMaxLatencySamples } = options;
    const adcOffsetSeconds = globalMaxLatencySamples / sampleRate;
    console.log(`🕒 ADC: Global Max Latency is ${globalMaxLatencySamples} samples (${(adcOffsetSeconds * 1000).toFixed(2)}ms)`);

    const ghostInstruments = new Map(); // instrumentId -> { instrument, output }

    for (const [instrumentId, notes] of Object.entries(patternData)) {
      if (!notes || notes.length === 0) continue;

      const instrumentStore = options.patternData.instruments?.[instrumentId];
      if (!instrumentStore) {
        console.warn(`🎬 Instrument ${instrumentId} data not found in patternData`);
        continue;
      }

      const mixerTrackId = instrumentStore?.mixerTrackId || 'master';

      // ✅ FIX: Check if instrument or mixer track is muted (check all property variants)
      const mixerTrack = mixerTracks[mixerTrackId];
      const isInstrumentMuted = instrumentStore?.muted || instrumentStore?.mute || instrumentStore?.isMuted;
      const isMixerTrackMuted = mixerTrack?.muted || mixerTrack?.mute;

      if (isInstrumentMuted || isMixerTrackMuted) {
        console.log(`🔇 Skipping muted instrument ${instrumentId} (instrument muted: ${isInstrumentMuted}, track muted: ${isMixerTrackMuted})`);
        continue;
      }

      const instrumentAdcDelay = (globalMaxLatencySamples - delayOf(instrumentStore)) / sampleRate;

      const optionsWithAdc = {
        ...options,
        adcDelay: instrumentAdcDelay,
        globalMaxLatency: adcOffsetSeconds
      };

      try {
        // 🏗️ GHOST INSTRUMENT: Reuse or create instrument once per pattern
        if (!ghostInstruments.has(instrumentId)) {
          const ghost = await this._createGhostInstrument(offlineContext, instrumentStore);
          if (ghost) {
            // Connect to correct mixer channel or bus
            const ghostInsert = options.getBusChannel ? options.getBusChannel(mixerTrackId) : null;
            const destination = ghostInsert ? ghostInsert.input : masterBusNode;
            ghost.output.connect(mixInput(destination));
            ghostInstruments.set(instrumentId, ghost);

            // 🎯 DEBUG: Log where instrument connects to
            console.log(`🔌 [EXPORT] Instrument ${instrumentId} connected to:`, {
              mixerTrackId,
              hasGhostInsert: !!ghostInsert,
              destination: ghostInsert ? `ghostInsert.input (${mixerTrackId})` : 'masterBus (NO EFFECTS!)'
            });
          }
        }

        const ghost = ghostInstruments.get(instrumentId);
        if (!ghost) {
          console.error(`🎬 Failed to create ghost for ${instrumentId}`);
          continue;
        }

        const secondsPerStep = beatsToSeconds(stepsToBeat(1), getCurrentBPM());
        const patternId = options.patternData.id;
        automateOffline(
          ghost.instrument, patternPlan(patternId, { data: patternData }).get(instrumentId), instrumentId,
          (time) => Math.max(0, time - instrumentAdcDelay) / secondsPerStep
        )(offlineContext.length / sampleRate);

        // Schedule notes
        for (const note of notes) {
          // ✅ FIX: For renderPattern, the timeline offset is 0. 
          // The scheduler will add the note's local time correctly.
          const noteWithOffset = { ...note, startTimeSecondsOverride: 0 };
          await this._scheduleInstrumentNoteOnTimeline(ghost, noteWithOffset, offlineContext, { ...optionsWithAdc, patternId, instrumentId });
        }

        await prepared([ghost]);
        playNotes(ghost);

        console.log(`🎬 Successfully scheduled instrument ${instrumentId} with ${notes.length} notes`);
      } catch (error) {
        console.warn(`🎬 Failed to render instrument ${instrumentId}:`, error);
      }
    }

    return Array.from(ghostInstruments.values());
  }

  async _renderAudioClipToContext(clip, instruments, offlineContext, startTime, bpm) {
    const instrument = instruments.get(clip.sampleId);
    if (!instrument || !instrument.audioBuffer) {
      console.warn(`🎬 Audio clip ${clip.id} has no audio buffer`);
      return;
    }

    const source = offlineContext.createBufferSource();
    source.buffer = instrument.audioBuffer;

    // Apply clip properties
    const playbackRate = clip.playbackRate || 1.0;
    source.playbackRate.value = playbackRate;

    // Create gain node
    const gainNode = offlineContext.createGain();
    const gainDb = clip.gain || 0;
    const gainLinear = Math.pow(10, gainDb / 20);
    gainNode.gain.value = gainLinear;

    const clipDurationSeconds = (clip.duration * 60) / bpm;
    scheduleFades(gainNode.gain, startTime, {
      gain: gainLinear,
      length: clipDurationSeconds,
      fadeIn: ((clip.fadeIn || 0) * 60) / bpm,
      fadeOut: ((clip.fadeOut || 0) * 60) / bpm
    });

    // Connect
    source.connect(gainNode);

    // Apply effects if needed (though audio clips usually don't have per-clip effects in this model,
    // but if they did, we'd apply them here)

    gainNode.connect(offlineContext.destination);

    // Play with offset
    const sampleOffsetBeats = clip.sampleOffset || 0;
    const sampleOffsetSeconds = (sampleOffsetBeats * 60) / bpm;

    source.start(startTime, sampleOffsetSeconds, clipDurationSeconds / playbackRate);
  }

  // =================== MIXING & POST-PROCESSING ===================

  /**
   * Mix multiple instrument buffers
   */
  async _mixInstrumentBuffers(instrumentBuffers, offlineContext) {
    // All instruments are already connected to destination
    // This is handled by the individual instrument rendering
    return offlineContext.destination;
  }

  /**
   * Apply fade out to buffer
   */
  _applyFadeOut(audioNode, fadeTime) {
    if (audioNode && audioNode.gain) {
      const duration = audioNode.context.length / audioNode.context.sampleRate;
      const fadeStartTime = duration - fadeTime;

      if (fadeStartTime > 0) {
        audioNode.gain.setValueAtTime(1.0, fadeStartTime);
        audioNode.gain.linearRampToValueAtTime(0.0, duration);
      }
    }
  }

  // =================== UTILITY METHODS ===================

  /**
   * Calculate pattern length in samples
   */
  async _calculatePatternLength(patternData, options) {
    // Calculate from notes (ALWAYS - ignore pattern.settings.length as it's unreliable)
    let maxTimeBeats = 0;
    const patternDataObj = patternData?.data || {};

    // 🎹 SYNTH RELEASE: Track maximum release time from synth instruments
    let maxReleaseTimeSeconds = 0;

    // Import preset library once
    let getPreset = null;
    try {
      const presets = await import('./synth/presets.js');
      getPreset = presets.getPreset;
    } catch {
      console.warn('Could not load presets for release time calculation');
    }

    for (const [instrumentId, notes] of Object.entries(patternDataObj)) {
      if (!Array.isArray(notes)) continue;

      // Check if this is a synth instrument with release envelope
      const instrumentStore = patternData.instruments?.[instrumentId];
      if ((instrumentStore?.type === 'vasynth' || instrumentStore?.type === 'zenith') && getPreset) {
        // ✅ FIX: Check both instrument settings (user overrides) AND preset library
        let releaseTime = 0.3; // Engine default floor (from ADSREnvelope.js)

        // 1. Try to get release from current instrument settings (highest priority)
        const settings = instrumentStore.settings || instrumentStore.data?.settings;
        const ampEnv = settings?.amplitudeEnvelope || settings?.ampEnvelope;

        if (ampEnv?.release !== undefined) {
          releaseTime = Math.max(releaseTime, parseFloat(ampEnv.release));
        } else {
          // 2. Fallback to preset library if no override exists
          const presetName = instrumentStore?.presetName || instrumentStore?.data?.presetName;
          if (presetName) {
            const preset = getPreset(presetName);
            const presetRelease = preset?.amplitudeEnvelope?.release ?? preset?.ampEnvelope?.release;
            if (presetRelease !== undefined) {
              releaseTime = Math.max(releaseTime, parseFloat(presetRelease));
            }
          }
        }

        maxReleaseTimeSeconds = Math.max(maxReleaseTimeSeconds, releaseTime);
        console.log(`🎹 Detected ${instrumentStore.type} "${instrumentId}" release: ${releaseTime.toFixed(3)}s`);
      } else if (instrumentStore?.type === 'synth') {
        // Legacy synth
        const releaseTime = instrumentStore?.synthParams?.envelope?.release || 0.3;
        maxReleaseTimeSeconds = Math.max(maxReleaseTimeSeconds, releaseTime);
      }

      for (const note of notes) {
        // Support both 'time' and 'startTime' for backwards compatibility
        // NOTE: time is in STEPS, convert to beats using config
        const noteStartTimeSteps = note.startTime ?? note.time ?? 0;
        const noteStartTimeBeats = stepsToBeat(noteStartTimeSteps);
        const noteDuration = stepsToBeat(noteSteps(note));

        const noteEndTimeBeats = noteStartTimeBeats + noteDuration;
        maxTimeBeats = Math.max(maxTimeBeats, noteEndTimeBeats);
      }
    }

    // 🎹 SYNTH RELEASE: Convert max release time to beats and add to padding
    const bpm = getCurrentBPM();
    // Convert seconds to beats: seconds * (BPM / 60) = beats
    const releaseTimeBeats = maxReleaseTimeSeconds * (bpm / 60);

    const totalPadding = RENDER_CONFIG.PATTERN_LENGTH_PADDING + releaseTimeBeats;

    console.log(`🎹 Pattern length calculation:`, {
      maxReleaseTime: maxReleaseTimeSeconds.toFixed(3) + 's',
      releaseTimeBeats: releaseTimeBeats.toFixed(2) + ' beats',
      totalPadding: totalPadding.toFixed(2) + ' beats'
    });

    // Add padding and round to nearest bar using config
    const totalBeats = Math.ceil((maxTimeBeats + totalPadding) / BEATS_PER_BAR) * BEATS_PER_BAR;

    // ✅ FIX: Respect calculated length if notes exist, otherwise use default
    // This prevents forcing 2-bar patterns to be 4 bars
    const finalBeats = totalBeats > 0
      ? totalBeats
      : RENDER_CONFIG.DEFAULT_PATTERN_LENGTH_BARS * BEATS_PER_BAR;

    // Convert beats to samples using target export sampleRate (not live AudioContext rate!)
    const targetSampleRate = options?.sampleRate || this.sampleRate;
    const ids = Object.keys(patternDataObj).map((id) => patternData.instruments?.[id]?.mixerTrackId || 'master');
    const tail = renderTail(options.mixerTracks || {}, ids, bpm, options.includeTrackEffects, options.includeMasterEffects,
      { pattern: true, release: Math.max(1.2, maxReleaseTimeSeconds) });
    const totalSeconds = Math.max(beatsToSeconds(finalBeats, bpm), beatsToSeconds(maxTimeBeats, bpm) + tail);
    const lengthInSamples = Math.ceil(totalSeconds * targetSampleRate);

    console.log(`🎬 Calculated from notes: ${finalBeats} beats (${finalBeats / BEATS_PER_BAR} bars) @ ${bpm} BPM = ${totalSeconds.toFixed(2)}s = ${lengthInSamples} samples`);

    return Math.max(lengthInSamples, 1);
  }

  /**
   * Convert note name to MIDI number (e.g., 'C4' -> 60, 'A4' -> 69)
   */
  _noteNameToMidi(noteName) {
    const noteMap = { 'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11 };

    // Parse note name like 'C4', 'G#2', 'Bb3'
    const match = noteName.match(/^([A-G][#b]?)(-?\d+)$/);
    if (!match) {
      console.warn(`🎬 Invalid note name: ${noteName}, defaulting to C4`);
      return 60;
    }

    const note = match[1];
    const octave = parseInt(match[2]);

    const noteOffset = noteMap[note];
    if (noteOffset === undefined) {
      console.warn(`🎬 Unknown note: ${note}, defaulting to C4`);
      return 60;
    }

    // MIDI: C4 = 60, so C0 = 12, C(-1) = 0
    return (octave + 1) * 12 + noteOffset;
  }

  /**
   * Get render progress (for UI)
   */
  getRenderProgress() {
    return {
      isRendering: this.isRendering,
      queueLength: this.renderQueue.length
    };
  }

  /**
   * Cancel current render
   */
  cancelRender() {
    this.isRendering = false;
    this.renderQueue.length = 0;
    console.log('🎬 Render cancelled');
  }

  // =================== EXPORT HELPERS ===================

  /**
   * Create quick pattern preview (low quality, fast render)
   */
  async renderPatternPreview(patternData, durationSeconds = 10) {
    return await this.renderPattern(patternData, {
      sampleRate: 22050, // Lower sample rate for speed
      bitDepth: 16,
      includeEffects: false,
      length: durationSeconds * 22050
    });
  }

  /**
   * Render pattern at high quality
   */
  async renderPatternHQ(patternData) {
    return await this.renderPattern(patternData, {
      sampleRate: 48000,
      bitDepth: 24,
      includeEffects: true,
      fadeOut: true
    });
  }

  /**
   * Render pattern for mastering
   */
  async renderPatternMaster(patternData) {
    return await this.renderPattern(patternData, {
      sampleRate: 96000,
      bitDepth: 32,
      includeEffects: true,
      fadeOut: false // No fade for mastering
    });
  }

  /**
   * ✅ NEW: Apply effect chain to audio node
   * Creates effect instances and connects them in series
   * @param {Array} effectChainData - Serialized effect chain from instrument store
   * @param {AudioNode} inputNode - Source audio node
   * @param {AudioContext} context - Audio context (offline or realtime)
   * @returns {AudioNode} Final output node of effect chain
   */
  async _applyEffectChain(effectChainData, inputNode, context, trackId, running = null) {
    if (!effectChainData || effectChainData.length === 0) {
      return inputNode;
    }

    let currentNode = inputNode;

    for (const effectData of effectChainData) {
      try {
        // Skip bypassed effects
        if (effectData.bypass) {
          console.log(`🎬 Skipping bypassed effect: ${effectData.type}`);
          continue;
        }

        // ✅ FIX: Normalize effect type names to match EffectFactory
        // EffectFactory uses kebab-case: 'modern-delay', 'modern-reverb'
        // But mixer stores may use PascalCase: 'ModernDelay', 'ModernReverb'
        let normalizedType = effectData.type;
        const typeMap = {
          'ModernDelay': 'modern-delay',
          'ModernReverb': 'modern-reverb',
          'Delay': 'delay',
          'Reverb': 'reverb',
          'MultiBandEQ': 'multiband-eq',
          'Clipper': 'clipper',
          'Limiter': 'limiter'
        };

        if (typeMap[normalizedType]) {
          normalizedType = typeMap[normalizedType];
          console.log(`🎬 Normalized effect type: ${effectData.type} → ${normalizedType}`);
        }

        // ✅ FIX: Ensure effect data has parameters field (from settings if needed)
        // Mixer store uses 'settings', but EffectFactory expects 'parameters'
        const normalizedEffectData = {
          ...effectData,
          type: normalizedType,
          // ✅ CRITICAL: Map 'settings' to 'parameters' for EffectFactory compatibility
          parameters: effectData.settings || effectData.parameters || {}
        };

        // Create effect instance from serialized data
        const effect = EffectFactory.deserialize(normalizedEffectData, context, trackId);

        if (!effect) {
          console.warn(`🎬 Failed to create effect: ${effectData.type} (normalized: ${normalizedType})`);
          continue;
        }

        running?.effects.set(effectData.id, { node: effect });

        // Connect current node to effect input
        currentNode.connect(effect.inputNode);

        // Effect output becomes the new current node
        currentNode = effect.outputNode;

        console.log(`🎬 Applied effect: ${effect.name} (${effect.type})`);
      } catch (error) {
        console.error(`🎬 Error applying effect ${effectData.type}:`, error);
      }
    }

    return currentNode;
  }

  /**
   * Create offline mixer channel with full processing
   * Applies: Gain, Pan, 3-band EQ, and Mixer Insert Effects
   *
   * @param {AudioContext} offlineContext - Offline audio context
   * @param {AudioNode} sourceNode - Input audio node
   * @param {Object} mixerTrack - Mixer track settings from store
   * @returns {Promise<AudioNode>} - Output node after mixer processing
   */
  async _createOfflineMixerChannel(offlineContext, sourceNode, mixerTrack, running = null) {
    if (!mixerTrack) {
      console.warn('🎛️ No mixer track provided, bypassing mixer processing');
      return sourceNode;
    }

    console.log(`🎛️ Creating offline mixer channel:`, {
      trackId: mixerTrack.id,
      trackName: mixerTrack.name,
      gain: mixerTrack.gain,
      pan: mixerTrack.pan,
      hasEffects: !!mixerTrack.effects,
      effectCount: mixerTrack.effects?.length || 0,
      effectTypes: mixerTrack.effects?.map(e => e.type),
      fullTrackData: JSON.stringify(mixerTrack, null, 2)
    });

    let currentNode = sourceNode;

    // 1. MIXER INSERT EFFECTS (match live chain: effects run pre-fader)
    const effects = mixerTrack.insertEffects || mixerTrack.effects || [];

    if (effects.length > 0) {
      console.log(`  🎛️ Applying ${effects.length} mixer insert effects (pre-fader)...`);
      console.log(`  🎛️ Effects:`, effects.map(e => `${e.type} (bypass: ${e.bypass})`));

      try {
        const effectOutput = await this._applyEffectChain(effects, currentNode, offlineContext, mixerTrack.id, running);
        currentNode = effectOutput;
        console.log(`  ✅ Mixer effects applied`);
      } catch (error) {
        console.error(`  ❌ Failed to apply mixer effects:`, error);
      }
    } else {
      console.log(`  ℹ️ No mixer insert effects on this track`);
    }

    // 2. GAIN (Volume) – matches MixerInsert chain (effects → gain → pan)
    const gainNode = offlineContext.createGain();
    const gainValue = mixerTrack.gain !== undefined ? mixerTrack.gain : 1.0;
    gainNode.gain.setValueAtTime(gainValue, offlineContext.currentTime);
    currentNode.connect(gainNode);
    currentNode = gainNode;
    if (running) running.gainNode = gainNode;
    console.log(`  ✅ Gain: ${gainValue.toFixed(2)} (${mixerTrack.gain !== undefined ? 'from insert' : 'default unity'})`);

    // 3. PAN (Stereo positioning)
    if (running || mixerTrack.mono || (mixerTrack.pan !== undefined && mixerTrack.pan !== 0)) {
      const panNode = offlineContext.createStereoPanner();
      if (mixerTrack.mono) Object.assign(panNode, { channelCount: 1, channelCountMode: 'explicit' }); // as MixerInsert.setMono
      panNode.pan.setValueAtTime(mixerTrack.pan || 0, offlineContext.currentTime);
      if (running) running.panNode = panNode;
      currentNode.connect(panNode);
      currentNode = panNode;
      console.log(`  ✅ Pan: ${(mixerTrack.pan || 0).toFixed(2)}`);
    }

    // 4. 3-BAND EQ (Low/Mid/High)
    const hasEQ = (mixerTrack.lowGain && mixerTrack.lowGain !== 0) ||
      (mixerTrack.midGain && mixerTrack.midGain !== 0) ||
      (mixerTrack.highGain && mixerTrack.highGain !== 0);

    if (hasEQ) {
      // Low shelf (bass)
      if (mixerTrack.lowGain !== undefined && mixerTrack.lowGain !== 0) {
        const lowShelf = offlineContext.createBiquadFilter();
        lowShelf.type = 'lowshelf';
        lowShelf.frequency.setValueAtTime(200, offlineContext.currentTime);
        lowShelf.gain.setValueAtTime(mixerTrack.lowGain, offlineContext.currentTime);
        currentNode.connect(lowShelf);
        currentNode = lowShelf;
        console.log(`  ✅ Low EQ: ${mixerTrack.lowGain.toFixed(1)} dB`);
      }

      // Peaking (mids)
      if (mixerTrack.midGain !== undefined && mixerTrack.midGain !== 0) {
        const midPeak = offlineContext.createBiquadFilter();
        midPeak.type = 'peaking';
        midPeak.frequency.setValueAtTime(1000, offlineContext.currentTime);
        midPeak.Q.setValueAtTime(1, offlineContext.currentTime);
        midPeak.gain.setValueAtTime(mixerTrack.midGain, offlineContext.currentTime);
        currentNode.connect(midPeak);
        currentNode = midPeak;
        console.log(`  ✅ Mid EQ: ${mixerTrack.midGain.toFixed(1)} dB`);
      }

      // High shelf (treble)
      if (mixerTrack.highGain !== undefined && mixerTrack.highGain !== 0) {
        const highShelf = offlineContext.createBiquadFilter();
        highShelf.type = 'highshelf';
        highShelf.frequency.setValueAtTime(5000, offlineContext.currentTime);
        highShelf.gain.setValueAtTime(mixerTrack.highGain, offlineContext.currentTime);
        currentNode.connect(highShelf);
        currentNode = highShelf;
        console.log(`  ✅ High EQ: ${mixerTrack.highGain.toFixed(1)} dB`);
      }
    }

    console.log(`🎛️ Offline mixer channel created for ${mixerTrack.name}`);
    return currentNode;
  }

  /**
   * Normalize audio buffer
   */
  _normalizeBuffer(buffer) {
    const numberOfChannels = buffer.numberOfChannels;
    let maxAmplitude = 0;

    // Find max amplitude across all channels
    for (let channel = 0; channel < numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) {
        maxAmplitude = Math.max(maxAmplitude, Math.abs(data[i]));
      }
    }

    // Normalize if needed
    if (maxAmplitude > 0 && maxAmplitude < 1.0) {
      const scale = 0.95 / maxAmplitude; // Leave some headroom
      for (let channel = 0; channel < numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) {
          data[i] *= scale;
        }
      }
    }

    return buffer;
  }

  /**
   * The consolidation cache expects a synchronous 16-bit Blob.
   */
  audioBufferToWav(buffer) {
    return wavBlob(buffer, 16, true);
  }

  /**
   * Load all effect worklet modules into the offline context
   */
  async _loadEffectWorklets(audioContext, effectSources = [], options = {}) {
    if (!audioContext) return;

    let effectTypes = [];

    if (Array.isArray(effectSources)) {
      effectTypes = effectSources.filter(Boolean);
    } else if (effectSources) {
      effectTypes = collectEffectTypesFromMixerTracks(effectSources);
    }

    await ensureEffectWorkletsLoaded(audioContext, effectTypes, options);
  }

  /**
 * Create offline bus channels & track inserts (with sends wired!)
 * @private
 */
  async _createOfflineBuses(offlineContext, mixerTracks, masterBus, options = {}) {
    const offlineBuses = new Map();
    let silentKey = null;

    if (!mixerTracks) return offlineBuses;

    const includeTrackEffects = options.includeTrackEffects !== false;

    // Normalize mixerTracks to array
    const tracksArray = Array.isArray(mixerTracks)
      ? mixerTracks
      : Object.values(mixerTracks);

    // Identify non-master tracks & buses
    const busTracks = tracksArray.filter(t => t && t.id !== 'master');

    // Pass 1: create every offline MixerInsert (gain, pan, mute, mono, insert effects)
    for (const track of busTracks) {
      try {
        const ghostBus = new MixerInsert(offlineContext, track.id, track.name);
        ghostBus.autoSleepConfig.enabled = false;
        if (options.stereo?.has(track.id)) inStereo(ghostBus.input);
        const effectiveTrack = includeTrackEffects
          ? track
          : { ...track, insertEffects: [], effects: [] };
        await ghostBus.loadState(effectiveTrack, includeTrackEffects ? EffectFactory : null);

        offlineBuses.set(track.id, {
          input: ghostBus.input,
          output: ghostBus.output,
          ghost: ghostBus,
          track: effectiveTrack
        });
      } catch (error) {
        console.warn(`⚠️ Failed to create offline bus for ${track.id}:`, error);
      }
    }

    const inserts = new Map(offlineBuses);
    for (const [id, input] of options.open || []) offlineBuses.set(id, { input }); // here the sound leaves the render

    // A silent copy follows the fader of its channel, wherever the song moves it
    for (const [id, { ghost, track }] of inserts) if (track.follows) inserts.get(track.follows)?.ghost.echoes.set(id, ghost);

    // Pass 2: connect track outputs (exclusive submix or master) + auxiliary sends!
    for (const [, entry] of inserts) {
      const { ghost, track } = entry;
      const exclusiveTarget = track.output && track.output !== 'master'
        ? offlineBuses.get(track.output)
        : null;
      if (exclusiveTarget) ghost._playInto(mixInput(exclusiveTarget.input));
      else if (!track.silent) ghost._playInto(mixInput(masterBus));

      if (includeTrackEffects && Array.isArray(track.sends) && track.sends.length > 0) {
        ghost.sends.clear();
        for (const send of track.sends) {
          if (!send?.busId || !(send.level > 0 || options.movedSends?.has(`${track.id}>${send.busId}`))) continue;
          const targetBus = offlineBuses.get(send.busId);
          if (targetBus) {
            ghost.addSend(send.busId, mixInput(targetBus.input), send.level, Boolean(send.preFader));
          }
        }
      }
    }

    // Pass 3: sidechain keys, as NativeAudioEngine connects them live. Only now: routing a channel cuts
    // everything behind it, so a key that comes later in the mixer would lose its listeners again.
    for (const [, { ghost, track }] of inserts) {
      for (const fx of track.insertEffects || track.effects || []) {
        const source = fx.settings?.scSourceId;
        if (source) {
          // A source that is not part of this render is a silent key: no ducking
          silentKey ||= { output: offlineContext.createGain() };
          ghost.updateSidechainSource(fx.id, source, (id) => offlineBuses.get(id)?.ghost || silentKey);
        }
      }
    }

    if (includeTrackEffects && options.timing) connectKeys(new Map(Array.from(inserts, ([id, bus]) => [id, bus.ghost])), options.timing, offlineContext.sampleRate);

    return offlineBuses;
  }

  /**
   * ❄️ FL STUDIO-STYLE 1:1 CONSOLIDATION ENGINE
   * Single-pass OfflineAudioContext render for 1 clip, multi-selected clips, or an entire track.
   *
   * Guarantees 1:1 fidelity:
   * - Exact timing, clip offsets, pattern loops, note durations & velocities
   * - Full ZenithSynth / VASynth / MultiSample / SingleSample engines (including SynthMasterFX)
   * - Mixer track gain, pan, mute, sends & insert FX (optional, ON by default)
   * - Excludes Master Bus FX & Master Gain by default so playback through live Master is 1:1!
   * - Supports all 3 FL tail modes: 'leave' (with smart -72dB tail trim), 'cut', and 'wrap' (loopable)
   * - Automatically trims ADC latency offset so transients stay sample-accurate on Beat 1
   *
   * @param {Array<object>} clips - Arrangement clips to consolidate
   * @param {object} options
   * @returns {Promise<object>}
   */
  async renderClipsToAudio(clips, options = {}) {
    this.updateSampleRate();

    const channels = new Set((Array.isArray(options.mixerTracks) ? options.mixerTracks : Object.values(options.mixerTracks || {})).map((track) => track.id));
    const played = (list) => list.flatMap((clip) => playedParts(clip, { tracks: options.arrangementTracks, has: (id) => channels.has(id), loaded: (id) => audioAssetManager.getAsset(id)?.buffer }));
    const audible = played((Array.isArray(clips) ? clips : []).filter(c => c && !c.muted && !isAutomation(c)));
    if (audible.length === 0) {
      throw new Error('No unmuted clips to consolidate');
    }

    const { bpm = getCurrentBPM() } = options;
    const map = options.tempo || tempoMapOf(options.automation, bpm); // `tempo`: these clips are parts of a song, with its tempo at each of them
    // Normalize the maps
    const byId = (list) => (Array.isArray(list) ? Object.fromEntries(list.map(item => [item.id, item])) : (list || {}));
    const inMixer = byId(options.mixerTracks), parts = inParts({ instruments: byId(options.instruments), patterns: options.patterns || {} }, (id) => Boolean(inMixer[id]));
    const { clips: activeClips, patterns: written, instruments: instrumentMap, mixerTracks: mixerTrackMap } = withKeys(audible, {
      ...parts, mixerTracks: inMixer,
      around: options.around && played(options.around.filter(c => !isAutomation(c))), bpm, tempo: map
    });
    const patterns = heardPatterns(written, instrumentMap);

    const {
      sampleRate = this.sampleRate,
      includeTrackEffects = true,
      includeMasterEffects = false,
      applyMasterVolume = includeMasterEffects,
      tailMode = 'leave', // 'leave' | 'cut' | 'wrap'
      rangeStartBeats = null,
      rangeEndBeats = null,
      maxTailSeconds = 4.5,
      automation = new Map(), // what the automation clips of the song move, from `automationPlan`
      arrangementTracks = [], // their fader and pan reach the recordings that have no mixer channel
      open = null, // channels that stay in the mixer, from `leftOpen`: what goes into each of them is a sound of its own
      take = open && [null, ...open], // the ones to give back, null: what passes them all
      counted = null, // every pattern clip of the song, in its order: their notes take their turns too, without a sound, see songOrder
      onChannels = null, // is given every channel behind its fader too, as long as the mix: see channelTaps.js
      olderLevels = false, // mono recordings as loud as in files made before 27.12.2026, for what was balanced with those
      onProgress = null
    } = options;

    const minClipStart = Math.min(...activeClips.map(c => Number(c.startTime) || 0));
    const maxClipEnd = Math.max(...activeClips.map(c => (Number(c.startTime) || 0) + (Number(c.duration) || 4)));
    const startBeats = rangeStartBeats !== null ? Math.min(rangeStartBeats, minClipStart) : minClipStart;
    const endBeats = rangeEndBeats !== null ? Math.max(rangeEndBeats, maxClipEnd) : maxClipEnd;
    const selectionDurationBeats = Math.max(0.25, endBeats - startBeats);
    const selectionDurationSec = map.secondsBetween(startBeats, startBeats + selectionDurationBeats);
    // Reject an oversized timeline before expanding repeating notes into events.
    const selectionFrames = Math.max(1, Math.round(selectionDurationSec * sampleRate));
    checkRenderSize(selectionFrames, sampleRate);
    // A part that has to sound as it does in the song begins some seconds before it, and is cut out: by then effects are
    // where the song has them after a silence, their envelopes, filters and grains. What goes on turning is told how long
    // the song was before that (`before`). All begins on a block of the song, and notes fall between its samples.
    const songFrames = options.counted ? map.secondsBetween(0, startBeats) * sampleRate : 0;
    // How far a sweep has come cannot be told from its speed where the song moves that: then it runs from the beginning
    const settles = !options.brief && (includeMasterEffects || (includeTrackEffects && passesEffects(activeClips, { patterns, instruments: instrumentMap, mixerTracks: mixerTrackMap }, take && open)));
    const paced = settles && songFrames + selectionFrames + 60 * sampleRate < RENDER_CONFIG.MAX_BUFFER_BYTES / 8
      && [...automation.values()].some(({ target, clips: lanes }) => target.kind === 'effect' && /rate/i.test(target.key) && lanes[0].startTime < startBeats);
    const originFrames = paced ? 0 : Math.max(0, Math.floor((songFrames - (settles ? SETTLING : SETTLED) * sampleRate) / BLOCK) * BLOCK);
    const leadFrames = Math.round(songFrames) - originFrames;
    const origin = options.counted ? map.beatAfter(0, originFrames / sampleRate) : startBeats; // the beat the render begins with
    const secondsAt = options.counted
      ? (beat) => map.secondsBetween(0, beat) - originFrames / sampleRate // in the render, before latency
      : (beat) => map.secondsBetween(startBeats, beat);

    // Preserve the existing wrap window. Leave also follows the selected mixer routes below.
    let tailSeconds = 0;
    if (tailMode === 'leave' || tailMode === 'wrap') {
      let estimatedTail = 1.2; // Baseline for drum/guitar natural decay
      Object.values(instrumentMap).flatMap(inst => (usable(inst?.back) ? [inst, { preset: backPatch(inst.back) }] : [inst])).forEach(inst => {
        const rel = inst?.preset?.amplitudeEnvelope?.release
          ?? inst?.settings?.amplitudeEnvelope?.release
          ?? 0;
        if (typeof rel === 'number' && Number.isFinite(rel)) {
          estimatedTail = Math.max(estimatedTail, rel + 0.6);
        }
        const reverbWet = inst?.preset?.effects?.reverb?.wet ?? inst?.preset?.reverb?.wet ?? 0;
        const delayWet = inst?.preset?.effects?.delay?.wet ?? inst?.preset?.delay?.wet ?? 0;
        if (reverbWet > 0.01 || delayWet > 0.01) {
          estimatedTail = Math.max(estimatedTail, 2.8);
        }
      });

      if (tailMode === 'wrap' && includeTrackEffects) {
        Object.values(mixerTrackMap).forEach(track => {
          if (!track || track.id === 'master') return;
          const fxs = track.insertEffects || track.effects || [];
          for (const fx of fxs) {
            if (fx.bypass) continue;
            const normType = (fx.type || '').toLowerCase();
            if (normType.includes('reverb') || normType.includes('atmos')) {
              const decay = Number(fx.settings?.decay ?? fx.parameters?.decay ?? 2.5);
              estimatedTail = Math.max(estimatedTail, Math.min(5.0, decay + 0.8));
            } else if (normType === 'bugu') {
              estimatedTail = Math.max(estimatedTail, Math.min(5.0, tailOf(fx.settings || fx.parameters, bpm)));
            } else if (normType.includes('delay')) {
              estimatedTail = Math.max(estimatedTail, 2.5);
            }
          }
        });
      }

      tailSeconds = Math.min(maxTailSeconds, Math.max(0.5, estimatedTail));
    }

    // Collect participating mixer tracks & note events across all pattern clips
    const participatingTrackIds = new Set();
    // Where a recording plays, by the rule of AudioClipScheduler.routeOf. Null: straight into the master.
    const channelOf = (clip) => {
      const own = clip.mixerChannelId || clip.channelId;
      if (own === 'master') return null;
      if (own && mixerTrackMap[own]) return own;
      return clip.trackId && !olderLevels ? `arr-${clip.trackId}` : null;
    };
    const patternNoteEventsByInst = new Map();

    const sounding = new Map(activeClips.map((clip) => [clip.id ?? clip, clip]));
    const inTurn = counted ? [...new Set([...counted.map((clip) => sounding.get(clip.id) || clip), ...activeClips])] : activeClips;
    for (const clip of inTurn) {
      const silent = sounding.get(clip.id ?? clip) !== clip;
      if (clip.type === 'pattern' || (!clip.type && clip.patternId)) {
        const pattern = patterns[clip.patternId];
        if (!pattern?.data) continue;

        const clipStartBeats = Number(clip.startTime) || 0;
        const clipDurationBeats = Number(clip.duration) || ((pattern.settings?.length || pattern.length || 64) / 4);
        const clipEndBeats = clipStartBeats + clipDurationBeats;
        const patternLenSteps = patternSteps(pattern);
        const clipOffsetSteps = Number(clip.patternOffset || clip.offset || 0);
        const clipDurationSteps = clipDurationBeats * 4;

        for (const [instrumentId, notes] of Object.entries(pattern.data)) {
          if (!Array.isArray(notes) || notes.length === 0) continue;
          const instConfig = instrumentMap[instrumentId];
          if (!instConfig) continue;

          const mixerTrackId = instConfig.mixerTrackId || 'master';
          const mixerTrack = mixerTrackMap[mixerTrackId];
          const isInstMuted = Boolean(instConfig.muted || instConfig.mute || instConfig.isMuted);
          const isTrackMuted = Boolean(mixerTrack?.muted || mixerTrack?.mute);
          if (isInstMuted || isTrackMuted) continue;

          if (mixerTrackId !== 'master' && !silent) {
            participatingTrackIds.add(mixerTrackId);
          }

          if (!patternNoteEventsByInst.has(instrumentId)) {
            patternNoteEventsByInst.set(instrumentId, []);
          }
          const events = patternNoteEventsByInst.get(instrumentId);

          for (const note of notes) {
            if (!note || note.isMuted) continue;
            const noteStep = Number(note.startTime ?? note.time ?? note.step ?? 0);
            const noteDurSteps = noteSteps(note);

            // Pitch
            const pitchValue = note.pitch ?? note.note;
            let midiNote = 60;
            if (typeof pitchValue === 'string') {
              midiNote = this._noteNameToMidi(pitchValue);
            } else if (typeof pitchValue === 'number') {
              midiNote = pitchValue;
            }

            // Velocity (handle both 0..1 and 0..127 safely)
            const rawVel = note.velocity ?? 100;
            const midiVelocity = rawVel > 1
              ? Math.max(1, Math.min(127, Math.round(rawVel)))
              : Math.max(1, Math.min(127, Math.round(rawVel * 127)));

            // Support repeating patterns when clip.duration > patternLenSteps
            for (const localStep of noteStarts(noteStep, patternLenSteps, clipOffsetSteps, clipDurationSteps)) {

              const songBeat = clipStartBeats + (localStep / 4);
              if (songBeat >= endBeats - 1e-6) continue;
              if (silent) {
                events.push({ type: 'pass', time: secondsAt(songBeat), midiNote, velocity: midiVelocity });
                continue;
              }
              if (songBeat < startBeats - 1e-6) continue;

              const maxStepsRemaining = Math.max(0.05, (Math.min(clipEndBeats, endBeats) - songBeat) * 4);
              const clampedDurSteps = Math.min(noteDurSteps, maxStepsRemaining);

              const noteStartSec = Math.max(0, secondsAt(songBeat));
              const { params, duration, releaseVelocity } = noteExpression(note, {
                secondsPerStep: 60 / map.bpmAt(songBeat) / 4,
                duration: Math.max(0.01, map.secondsBetween(songBeat, songBeat + clampedDurSteps / 4)),
                aftertouch: pressureAt(clip.patternId, instrumentId, note.written ?? noteStep)
              });

              events.push({ type: 'on', time: noteStartSec, midiNote, velocity: midiVelocity, params });
              events.push({ type: 'off', time: noteStartSec + duration, midiNote, releaseVelocity });
            }
          }
        }
      } else if (clip.type === 'audio' && !silent) {
        const trackId = channelOf(clip);
        if (mixerTrackMap[trackId]) participatingTrackIds.add(trackId);
      }
    }

    for (const [id, events] of patternNoteEventsByInst) if (events.every(({ type }) => type === 'pass')) patternNoteEventsByInst.delete(id);

    if (tailMode === 'leave' || tailMode === 'wrap') {
      const tail = renderTail(atTheirMost(mixerTrackMap, automation), participatingTrackIds, map.bpmAt(endBeats), includeTrackEffects, includeMasterEffects, { release: tailSeconds, wrap: tailMode === 'wrap' });
      tailSeconds = Math.min(options.maxTailSeconds ?? Infinity, Math.max(tailSeconds, tail));
    }

    // Latency of every route in use, then the buses those tracks play through or send to
    const { trackLatencies, delayOf, globalMaxLatencySamples, trim } = delays(
      mixerTrackMap, participatingTrackIds, sampleRate, includeTrackEffects, includeMasterEffects,
      Array.from(patternNoteEventsByInst.keys(), (id) => instrumentMap[id])
    );
    for (const trackId of participatingTrackIds) { // grows while it is read: a bus can feed another bus
      busesFedBy(mixerTrackMap[trackId]).forEach((busId) => {
        if (mixerTrackMap[busId]) participatingTrackIds.add(busId);
      });
    }

    const tailFrames = Math.ceil(tailSeconds * sampleRate);
    const totalRenderFrames = leadFrames + selectionFrames + tailFrames + trim;

    checkRenderSize(totalRenderFrames, sampleRate, 2 * (take?.length || 1));

    const audioEngine = AudioEngineGlobal.get();
    const ghostInstruments = [];
    let offlineBuses = new Map();

    try {
      this.isRendering = true;
      const tStart = performance.now();
      onProgress?.({ stage: 'preparing', progress: 0.1 });

      const offlineContext = new OfflineAudioContext(2 * (take?.length || 1), totalRenderFrames, sampleRate);
      setRenderPosition(offlineContext, bpm, origin, arrival(mixerTrackMap, sampleRate, trim, includeMasterEffects), {
        clips: activeClips, patterns, instruments: instrumentMap, tracks: mixerTrackMap,
        before: originFrames / sampleRate
      }, map, map.beatAfter(origin, totalRenderFrames / sampleRate));

      // Build filtered mixer track map containing only tracks/buses needed for this render
      const neededTracks = {};
      participatingTrackIds.forEach(id => {
        if (mixerTrackMap[id] && !open?.has(id)) neededTracks[id] = mixerTrackMap[id];
      });
      for (const clip of activeClips) {
        const id = clip.type === 'audio' && channelOf(clip);
        if (id && !neededTracks[id] && !open?.has(id)) neededTracks[id] = throughTrack(clip.trackId, arrangementTracks.find((track) => track.id === clip.trackId));
      }
      if (includeMasterEffects && mixerTrackMap['master']) {
        neededTracks['master'] = mixerTrackMap['master'];
      }

      if (includeTrackEffects || includeMasterEffects) {
        const effectTypes = collectEffectTypesFromMixerTracks(neededTracks);
        if (effectTypes.length > 0) {
          // Only load the effect worklets actually used (skip unused core/WASM worklets, load in parallel!)
          await this._loadEffectWorklets(offlineContext, effectTypes, { includeCore: false });
        }
      }
      const tWorklets = performance.now();

      onProgress?.({ stage: 'scheduling', progress: 0.25 });

      const masterBus = inStereo(offlineContext.createGain()); // live every channel plays into it
      masterBus.gain.setValueAtTime(1.0, 0);

      const stereo = olderLevels ? null : stereoChannels(instrumentMap, mixerTrackMap);
      const doors = new Map([...open || []].map((id) => [id, stereo?.has(id) ? inStereo(offlineContext.createGain()) : offlineContext.createGain()]));
      offlineBuses = await this._createOfflineBuses(offlineContext, neededTracks, masterBus, {
        open: doors,
        includeTrackEffects, stereo, movedSends: movedSends(automation), timing: mixerTiming(mixerTrackMap, sampleRate)
      });

      // Instantiate ghost instruments & queue sorted chronological ON/OFF events
      const noteQueues = [];
      const plan = songPlan(activeClips, patterns);
      for (const [instrumentId, events] of patternNoteEventsByInst.entries()) {
        if (events.length === 0) continue;
        const instConfig = instrumentMap[instrumentId];
        const ghost = await this._createGhostInstrument(offlineContext, SongMover.beginning(instConfig, automation, origin));
        if (!ghost) continue;
        ghostInstruments.push(ghost);

        const mixerTrackId = instConfig.mixerTrackId || 'master';
        const ghostInsert = offlineBuses.get(mixerTrackId);
        ghost.output.connect(mixInput(ghostInsert ? ghostInsert.input : masterBus));

        const adcDelaySec = (globalMaxLatencySamples - delayOf(instConfig)) / sampleRate;

        inOrder(events);

        const automateUntil = automateOffline(
          ghost.instrument, plan.get(instrumentId), instrumentId,
          (time) => (map.moves ? 4 * map.beatAfter(origin, time - adcDelaySec) : origin * 4 + (time - adcDelaySec) / (60 / bpm / 4))
        );
        noteQueues.push({ id: instrumentId, instrument: ghost.instrument, events, delay: adcDelaySec, next: 0, automateUntil });
      }

      await prepared(noteQueues);

      const running = new Map(Array.from(offlineBuses, ([id, bus]) => [id, bus.ghost]).filter(([, ghost]) => ghost));
      const master = { effects: new Map() };
      if (includeMasterEffects) running.set('master', master);
      // A dial that is moved is moved on the silent copies too
      const ghosts = new Map();
      for (const { id, instrument } of noteQueues) {
        const first = originalOf(id), all = [...(ghosts.get(first)?.all || []), instrument];
        ghosts.set(first, { all, updateParameters: (values) => all.forEach((one) => one.updateParameters?.(values)) });
      }
      const { faders, effects: positions } = mixerTiming(
        !includeTrackEffects ? {} : includeMasterEffects ? mixerTrackMap : { ...mixerTrackMap, master: undefined }, sampleRate
      );
      const masterDelay = trim - globalMaxLatencySamples;
      const mover = new SongMover(offlineContext, {
        insert: (id) => running.get(id),
        instrument: (id) => ghosts.get(id),
        channelSet: (id) => mixerTrackMap[id],
        instrumentSet: (id) => instrumentMap[id],
        delay: ({ kind, channelId, effectId, instrumentId }) => (kind === 'instrument'
          ? (delayOf(instrumentMap[instrumentId]) + masterDelay) / sampleRate
          : (kind === 'effect' ? positions.get(effectId)?.seconds : faders.get(channelId)) || 0)
      });
      const beatAt = (time) => map.beatAfter(origin, time - trim / sampleRate);

      // Notes are created window by window while rendering, like live playback does.
      // Creating them all up front made every voice run for the whole song, so the
      // render time grew with the square of the length.
      const scheduleNotesUntil = (until) => {
        mover.write(automation, beatAt, until);
        mover.turn(automation, beatAt); // a note begins with the dials where they stand
        for (const queue of noteQueues) {
          queue.automateUntil(until);
          for (; queue.next < queue.events.length; queue.next++) {
            const ev = queue.events[queue.next];
            const t = Math.max(0, ev.time + queue.delay);
            if (t >= until) break;
            // A synced LFO begins with the tempo of its note, and follows it from there
            if (map.moves) tempo.bpm = map.bpmAt(map.beatAfter(origin, ev.time));
            playEvent(queue.instrument, ev, t);
          }
          if (map.moves) queue.instrument.updateBPM?.(map.bpmAt(map.beatAfter(origin, offlineContext.currentTime - queue.delay)));
        }
        tempo.bpm = projectTempo;
      };
      const projectTempo = tempo.bpm;
      const WINDOW = mover.stepOf(automation) || (map.moves ? STEP : 1);
      const MARGIN = 0.1; // seconds a note is known before it sounds
      scheduleNotesUntil(WINDOW + MARGIN);
      const pauses = new Map(); // block of the render -> what is done just before it
      const pauseAt = (time, work) => {
        const block = Math.ceil((time * sampleRate) / BLOCK - 1e-6);
        if (block <= 0) work();
        else if (block * BLOCK < totalRenderFrames) pauses.set(block, [...(pauses.get(block) || []), work]);
      };
      for (let at = WINDOW; at < totalRenderFrames / sampleRate; at += WINDOW) {
        pauseAt(at, () => {
          noteQueues.forEach(({ instrument }) => instrument.disposeFinishedVoices?.(at));
          scheduleNotesUntil(at + WINDOW + MARGIN);
          onProgress?.({ stage: 'rendering', progress: 0.45 + 0.4 * (at / (totalRenderFrames / sampleRate)) });
        });
      }

      // Schedule Audio Clips into the same offline graph
      for (const clip of activeClips) {
        if (clip.type !== 'audio') continue;

        let srcBuffer = null;
        if (clip.assetId) {
          srcBuffer = audioAssetManager.getAsset(clip.assetId)?.buffer || null;
        }
        if (!srcBuffer && clip.audioBuffer) {
          srcBuffer = clip.audioBuffer;
        }
        if (!srcBuffer && clip.sampleId) {
          const liveInst = audioEngine?.instruments?.get(clip.sampleId);
          srcBuffer = liveInst?.audioBuffer || liveInst?.buffer || null;
        }
        if (!srcBuffer) continue;

        const clipStartBeats = Number(clip.startTime) || 0;
        const clipDurationBeats = Number(clip.duration) || (map.beatAfter(clipStartBeats, srcBuffer.duration) - clipStartBeats);
        const clipEndBeats = clipStartBeats + clipDurationBeats;

        const overlapStart = Math.max(clipStartBeats, startBeats);
        const overlapEnd = Math.min(clipEndBeats, endBeats);
        if (overlapEnd <= overlapStart) continue;

        const playbackRate = Number(clip.playbackRate) || 1.0;
        const baseOffsetSec = Number(clip.sampleOffset || clip.offset || 0);
        const trimOffsetSec = map.secondsBetween(clipStartBeats, overlapStart) * playbackRate;
        const startOffsetSec = baseOffsetSec + trimOffsetSec;
        if (startOffsetSec >= srcBuffer.duration) continue;

        const playDurationSec = Math.min(
          map.secondsBetween(overlapStart, overlapEnd),
          (srcBuffer.duration - startOffsetSec) / playbackRate
        );
        if (playDurationSec <= 0.001) continue;

        const mixerTrackId = channelOf(clip);
        const ghostInsert = (includeTrackEffects || !olderLevels) ? offlineBuses.get(mixerTrackId) : null;
        const trackLat = ghostInsert ? (trackLatencies.get(mixerTrackId) || 0) : 0;
        const adcDelaySec = (globalMaxLatencySamples - trackLat) / sampleRate;
        const whenSec = roundToSample(offlineContext, Math.max(0, secondsAt(overlapStart) + adcDelaySec));

        const source = offlineContext.createBufferSource();
        source.buffer = srcBuffer;
        source.playbackRate.value = playbackRate; // as live: also in the block it starts in

        const gainNode = offlineContext.createGain();
        const gainDb = typeof clip.gain === 'number' && Number.isFinite(clip.gain) ? clip.gain : 0;
        const baseGain = gainDb <= -60 ? 0.0001 : Math.min(4.0, Math.pow(10, gainDb / 20));
        scheduleFades(gainNode.gain, whenSec, {
          gain: baseGain,
          length: map.secondsBetween(clipStartBeats, clipEndBeats),
          elapsed: map.secondsBetween(clipStartBeats, overlapStart),
          fadeIn: map.secondsBetween(clipStartBeats, clipStartBeats + (clip.fadeIn || 0)),
          fadeOut: map.secondsBetween(clipEndBeats - (clip.fadeOut || 0), clipEndBeats)
        });

        source.connect(gainNode);
        const plug = () => gainNode.connect(timedMixInput(ghostInsert ? ghostInsert.input : masterBus, whenSec, whenSec + playDurationSec));
        // A stereo recording makes its channel stereo from the moment it is plugged in, and a mono one beside it louder
        if (ghostInsert && srcBuffer.numberOfChannels > 1 && !olderLevels && !stereo.has(mixerTrackId)) pauseAt(whenSec - PLUGGED_AHEAD, plug);
        else plug();
        source.start(whenSec, startOffsetSec, playDurationSec * playbackRate);
      }
      for (const [block, works] of pauses) {
        offlineContext.suspend(((block - 0.5) * BLOCK) / sampleRate).then(() => { // the browser rounds up to a block
          try {
            works.forEach((work) => work());
          } finally {
            offlineContext.resume();
          }
        });
      }

      // Master bus chain (OFF by default for 1:1 consolidation so live Master Bus isn't doubled!)
      let finalOutput = masterBus;
      if (includeMasterEffects && mixerTrackMap['master']) {
        finalOutput = await this._createOfflineMixerChannel(offlineContext, masterBus, mixerTrackMap['master'], master);
        mover.write(automation, beatAt, WINDOW + MARGIN);
      }
      if (applyMasterVolume) {
        const masterVol = masterLevelOf(audioEngine);
        if (masterVol !== 1.0) {
          const mg = offlineContext.createGain();
          mg.gain.setValueAtTime(masterVol, 0);
          finalOutput.connect(mg);
          finalOutput = mg;
        }
      }
      if (take) {
        const merger = offlineContext.createChannelMerger(2 * take.length);
        take.forEach((id, i) => {
          const pair = inStereo(offlineContext.createGain()), splitter = offlineContext.createChannelSplitter(2);
          (id === null ? finalOutput : doors.get(id)).connect(pair).connect(splitter);
          for (const side of [0, 1]) splitter.connect(merger, side, 2 * i + side);
        });
        finalOutput = merger;
      }
      finalOutput.connect(offlineContext.destination);

      const channelsPlayed = onChannels && await tapChannels(offlineContext, offlineBuses, offlineContext.destination);

      // Give worklets a brief tick to process port.postMessage (e.g. MultiBandEQ bands)
      await new Promise(resolve => setTimeout(resolve, 25));
      const tScheduled = performance.now();

      onProgress?.({ stage: 'rendering', progress: 0.45 });
      await effectsReady(offlineContext);
      mover.write(automation, beatAt, WINDOW + MARGIN); // some of them only exist now
      const rawBuffer = await measureRendering(offlineContext);
      const tRendered = performance.now();
      onProgress?.({ stage: 'postprocessing', progress: 0.85 });

      // Post-process: trim leading ADC latency + apply FL tailMode ('cut' | 'wrap' | 'leave')
      if (take) {
        // A clip in a channel starts as much earlier as that channel is late
        const parts = new Map(take.map((id, i) => {
          const mono = id !== null && !stereo?.has(id) && !activeClips.some((clip) => clip.type === 'audio' && channelOf(clip) === id && audioAssetManager.getAsset(clip.assetId)?.buffer?.numberOfChannels > 1);
          const pair = { numberOfChannels: mono ? 1 : 2, length: rawBuffer.length, getChannelData: (c) => rawBuffer.getChannelData(2 * i + c) };
          const heard = [0, 1].some((c) => rawBuffer.getChannelData(2 * i + c).some((v) => Math.abs(v) > 1e-6));
          return [id, heard ? this._finalizeConsolidatedBuffer(pair, { adcTrimFrames: leadFrames + trim - (id === null || !includeTrackEffects ? 0 : routeLatency(id, mixerTrackMap, sampleRate, false)), selectionFrames, tailMode, sampleRate, floor: 1e-6 }) : null]; // effects make much of little
        }));
        return { parts };
      }
      const finalBuffer = this._finalizeConsolidatedBuffer(rawBuffer, {
        adcTrimFrames: leadFrames + trim,
        pcmViewOnly: options.pcmViewOnly,
        selectionFrames,
        tailMode,
        sampleRate
      });
      if (channelsPlayed) {
        // They are heard in front of the master, which is as much earlier as its effects are late
        const from = leadFrames + trim - (includeMasterEffects ? routeLatency('master', mixerTrackMap, sampleRate) : 0);
        onChannels(new Map([...await channelsPlayed()].map(([id, pair]) => [id, pair && pair.map((x) => x.subarray(from, from + finalBuffer.length))])));
      }
      const tPost = performance.now();

      const renderedDurationBeats = map.beatAfter(startBeats, finalBuffer.duration) - startBeats;

      onProgress?.({ stage: 'complete', progress: 1.0 });

      return {
        audioBuffer: finalBuffer,
        duration: finalBuffer.duration,
        sampleRate: finalBuffer.sampleRate,
        channels: finalBuffer.numberOfChannels,
        rangeStartBeats: startBeats,
        rangeEndBeats: endBeats,
        selectionDurationBeats,
        renderedDurationBeats,
        tailMode,
        includeTrackEffects,
        includeMasterEffects,
        bpm,
        timingsMs: {
          worklets: Math.round(tWorklets - tStart),
          schedule: Math.round(tScheduled - tWorklets),
          render: Math.round(tRendered - tScheduled),
          post: Math.round(tPost - tRendered),
          total: Math.round(tPost - tStart)
        }
      };
    } finally {
      this.isRendering = false;
      ghostInstruments.forEach(g => {
        try { g?.instrument?.dispose?.(); } catch { /* ignore */ }
      });
      disposeBuses(offlineBuses);
    }
  }

  /**
   * Trim ADC latency offset and apply FL Studio tail mode ('cut' | 'wrap' | 'leave')
   * @private
   */
  _finalizeConsolidatedBuffer(rawBuffer, { adcTrimFrames = 0, selectionFrames, tailMode = 'leave', sampleRate, pcmViewOnly = false, floor = 0.00025 }) {
    const numChannels = rawBuffer.numberOfChannels;
    const rawLen = rawBuffer.length;
    const startFrame = Math.min(Math.max(0, adcTrimFrames), Math.max(0, rawLen - 1));
    const availableFrames = Math.max(1, rawLen - startFrame);
    const targetSelectionFrames = Math.min(selectionFrames, availableFrames);

    // Helper to create AudioBuffer cleanly without relying on live AudioContext
    const createBuffer = (ch, len, sr) => {
      if (typeof AudioBuffer !== 'undefined') {
        try {
          return new AudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr });
        } catch { /* fallback below */ }
      }
      const ctx = new OfflineAudioContext(ch, len, sr);
      return ctx.createBuffer(ch, len, sr);
    };

    if (tailMode === 'cut') {
      const out = createBuffer(numChannels, targetSelectionFrames, sampleRate);
      const fadeSamples = Math.min(Math.round(sampleRate * 0.005), targetSelectionFrames);
      for (let c = 0; c < numChannels; c++) {
        const src = rawBuffer.getChannelData(c);
        const dst = out.getChannelData(c);
        dst.set(src.subarray(startFrame, startFrame + targetSelectionFrames));
        // Tiny 5ms anti-click tail fade
        for (let i = 0; i < fadeSamples; i++) {
          const idx = targetSelectionFrames - fadeSamples + i;
          dst[idx] *= 1 - (i / fadeSamples);
        }
      }
      return out;
    }

    if (tailMode === 'wrap') {
      const out = createBuffer(numChannels, targetSelectionFrames, sampleRate);
      const tailAvailable = Math.max(0, availableFrames - targetSelectionFrames);
      for (let c = 0; c < numChannels; c++) {
        const src = rawBuffer.getChannelData(c);
        const dst = out.getChannelData(c);
        dst.set(src.subarray(startFrame, startFrame + targetSelectionFrames));
        // Fold tail back onto start for seamless looping
        for (let i = 0; i < tailAvailable; i++) {
          const wrapIdx = i % targetSelectionFrames;
          const sum = dst[wrapIdx] + src[startFrame + targetSelectionFrames + i];
          dst[wrapIdx] = sum > 1 ? 1 : sum < -1 ? -1 : sum;
        }
      }
      return out;
    }

    // Default: 'leave' — preserve reverb/delay/release tail, auto-trim trailing silence below -72 dB
    let lastActiveFrame = targetSelectionFrames;

    for (let c = 0; c < numChannels; c++) {
      const src = rawBuffer.getChannelData(c);
      for (let i = availableFrames - 1; i >= targetSelectionFrames; i--) {
        if (Math.abs(src[startFrame + i]) > floor) {
          if (i + 1 > lastActiveFrame) {
            lastActiveFrame = i + 1;
          }
          break;
        }
      }
    }

    // Keep slight 30ms release cushion when tail extended past selection, capped to availableFrames
    const cushionFrames = lastActiveFrame > targetSelectionFrames ? Math.round(sampleRate * 0.03) : 0;
    const finalFrames = Math.min(availableFrames, Math.max(targetSelectionFrames, lastActiveFrame + cushionFrames));

    // Only file-only export may consume the private render result in place.
    // Live playback, freeze, and previews still need an actual AudioBuffer.
    const out = pcmViewOnly ? {
      length: finalFrames,
      numberOfChannels: numChannels,
      sampleRate,
      duration: finalFrames / sampleRate,
      getChannelData: c => rawBuffer.getChannelData(c).subarray(startFrame, startFrame + finalFrames),
    } : createBuffer(numChannels, finalFrames, sampleRate);
    // A sound that is still going when the render ends (vinyl noise) is faded over its tail, not chopped off
    const endless = lastActiveFrame > targetSelectionFrames && lastActiveFrame + cushionFrames >= availableFrames;
    const tailFade = endless ? Math.min(Math.round(sampleRate * 0.4), finalFrames - targetSelectionFrames) : 0;
    const fadeSamples = Math.min(Math.max(Math.round(sampleRate * 0.012), tailFade), finalFrames);
    for (let c = 0; c < numChannels; c++) {
      const dst = out.getChannelData(c);
      if (!pcmViewOnly) dst.set(rawBuffer.getChannelData(c).subarray(startFrame, startFrame + finalFrames));
      // At least 12ms of fade-out at the very end to guarantee zero end-of-buffer click
      for (let i = 0; i < fadeSamples; i++) {
        const idx = finalFrames - fadeSamples + i;
        dst[idx] *= 1 - (i / fadeSamples);
      }
    }
    return out;
  }
}

// ✅ SYNC: Singleton pattern for RenderEngine
// All export systems should use the same RenderEngine instance for consistency
let _renderEngineInstance = null;

/**
 * Get singleton RenderEngine instance
 * Ensures all export systems use the same RenderEngine with synchronized settings
 * @returns {RenderEngine} Singleton RenderEngine instance
 */
export function getRenderEngine() {
  if (!_renderEngineInstance) {
    _renderEngineInstance = new RenderEngine();
    console.log('🎬 RenderEngine: Created singleton instance');
  }
  return _renderEngineInstance;
}

export default RenderEngine;
