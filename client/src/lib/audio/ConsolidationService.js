/**
 * ❄️ CONSOLIDATION SERVICE (FL Studio-Style 1:1 Render / Bounce / Freeze)
 *
 * Single source of truth for converting patterns, arrangement clips, multi-clip
 * selections, and entire arrangement tracks into faithful 1:1 Audio Clips to
 * free CPU headroom while keeping everything 100% reversible (Unfreeze / Ctrl+Z).
 *
 * As in FL Studio:
 * 1. consolidateClips(clipIds, options)     : a selection becomes one audio clip on a free track, its clips are muted
 * 2. consolidateTrack(trackId, options)     : the same for every clip of a track
 * 3. quickRenderPattern(patternId, options) : a pattern goes to the Audio tab, or takes the place of its clips
 */

import { getRenderEngine } from './RenderEngine.js';
import { audioAssetManager } from './AudioAssetManager.js';
import { workspaceSignal } from '../project/workspaceLifetime';
import { localAudioCache } from './LocalAudioCache.js';
import { leftOpen, playedParts, soundIdsOf } from './clipParts.js';
import { lossless, wavBlob } from './wavWriter.js';
import { AudioEngineGlobal } from '../core/AudioEngineGlobal.js';
import { normalizeEffectSettings } from './effects/parameterMappings.js';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { automationPlan, isAutomation } from '@/lib/automation/songAutomation';

/** What else plays while a part is rendered: a kick in another clip is still heard by the bass that makes room for it. */
function heardClips({ arrangementClips = [], arrangementTracks = [] }) {
  const muted = new Set(arrangementTracks.filter((track) => track.muted).map((track) => track.id));
  return arrangementClips.filter((clip) => clip && !clip.muted && !muted.has(clip.trackId));
}

/**
 * The pattern clips that take part in the counting of the song, in its order. A drum plays its takes in turn and a synth
 * drifts with the number of the note, so a part only sounds as in the song when the other notes are counted with it.
 * Clips that were turned into audio still count: the clips around them keep their takes.
 * Sounds from before 31.12.2026 (no `counted`) were not made like this, their songs stay as they are.
 */
export function songOrder(heard, all = heard) {
  const counts = new Set(heard.map((clip) => clip.id)), byId = new Map(all.map((clip) => [clip.id, clip])), order = [];
  const sources = (clip) => {
    if (!clip?.frozenSource?.counted) return;
    for (const id of clip.frozenSource.mutedClipIds || []) {
      if (counts.has(id)) continue;
      counts.add(id);
      sources(byId.get(id));
    }
  };
  heard.forEach(sources);
  const add = (clip) => {
    if (clip.type === 'audio') { if (clip.frozenSource?.counted) (clip.frozenSource.originalClips || []).forEach(add); }
    else if (!isAutomation(clip)) order.push(clip);
  };
  all.forEach((clip) => counts.has(clip.id) && add(clip));
  return order;
}

/** The clips as they are played, see clipParts.js. */
export const playedNow = (clips, tracks, mixerTracks) => clips.flatMap((clip) => playedParts(clip, {
  tracks, has: (id) => Boolean(mixerTracks[id]), loaded: (id) => audioAssetManager.getAsset(id)?.buffer
}));

const PARTS_AT_MOST = 384 * 1024 * 1024; // bytes of memory

/**
 * What these clips play into every channel of `open`, and past them. Empty when nothing is left open, or when it would take
 * too much memory: the whole sound is then heard with its effects in it.
 * @returns {Promise<Array<{ into: string | null, audioBuffer: AudioBuffer }>>}
 */
async function renderParts(clips, song, open, seconds) {
  const each = (seconds + 30) * song.sampleRate * 8, all = [null, ...open], parts = [];
  if (!open.size || each * all.length > PARTS_AT_MOST) return parts;
  try {
    for (let i = 0; i < all.length; i += 15) { // an offline context has 32 channels at most
      const made = await getRenderEngine().renderClipsToAudio(clips, { ...song, open, take: all.slice(i, i + 15) });
      made.parts.forEach((audioBuffer, into) => audioBuffer && parts.push({ into, audioBuffer }));
    }
    return parts;
  } catch (error) {
    console.warn('The shared effects go into the sound:', error);
    return [];
  }
}

/** Are these the same recording? The difference stays 60 dB below it. */
export function sameSound(a, b) {
  if (!a || !b || a.sampleRate !== b.sampleRate || a.numberOfChannels !== b.numberOfChannels || Math.abs(a.length - b.length) > 64) return false;
  let apart = 0, whole = 0;
  for (let c = 0; c < a.numberOfChannels; c++) {
    const x = a.getChannelData(c), y = b.getChannelData(c);
    for (let i = Math.min(x.length, y.length) - 1; i >= 0; i--) { apart += (x[i] - y[i]) ** 2; whole += x[i] ** 2; }
  }
  return apart <= whole * 1e-6;
}

export const DEFAULT_CONSOLIDATION_OPTIONS = {
  tailMode: 'leave',           // 'leave' | 'cut' | 'wrap'
  includeTrackEffects: true,   // Bake mixer insert FX + sends (1:1 sound!)
  includeMasterEffects: false, // NEVER double-apply Master FX/Limiter on consolidated clips!
  rangeMode: 'clips',          // 'clips' (from the first clip) | 'song_start' (from Bar 1 / beat 0)
  normalize: false             // Keep exact 1:1 mix levels by default
};

function dbToLinear(db) {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 1.0;
  if (db <= -60) return 0;
  return Math.pow(10, db / 20);
}

/**
 * Capture live 1:1 snapshots of all instruments & mixer tracks from live engine + stores.
 * Uses user's intended effect bypass state from useMixerStore so even while running
 * in Low Load quality profile, consolidating bakes full studio FX into zero-CPU audio!
 */
export function buildLiveConsolidationSnapshot() {
  const instrumentsState = useInstrumentsStore.getState();
  const mixerState = useMixerStore.getState();
  const audioEngine = AudioEngineGlobal.get();

  const instrumentsMap = {};
  (instrumentsState.instruments || []).forEach(inst => {
    if (!inst?.id) return;
    const liveInst = audioEngine?.instruments?.get(inst.id);
    const livePatch = {};

    if (liveInst) {
      if (inst.type === 'zenith' || inst.type === 'vasynth' || inst.type === 'synth') {
        if (typeof liveInst.getPreset === 'function') {
          livePatch.preset = liveInst.getPreset();
        } else if (liveInst.preset) {
          livePatch.preset = liveInst.preset;
        }
        if (liveInst.masterGain?.gain?.value !== undefined) {
          livePatch.masterGainValue = liveInst.masterGain.gain.value;
        }
        if (liveInst.presetName) {
          livePatch.presetName = liveInst.presetName;
        }
      }

      if (inst.type === 'sample' || inst.type === 'sampler') {
        // What a Dalgakıran lends a channel for a moment is not part of the project
        if (liveInst.onLoan) { instrumentsMap[inst.id] = { ...inst }; return; }
        if (liveInst.sampleBuffer || liveInst.buffer) {
          livePatch.audioBuffer = liveInst.sampleBuffer || liveInst.buffer;
        }
        if (liveInst.sampleStart !== undefined) livePatch.sampleStart = liveInst.sampleStart;
        if (liveInst.sampleEnd !== undefined) livePatch.sampleEnd = liveInst.sampleEnd;
        if (liveInst.reverse !== undefined) livePatch.reverse = liveInst.reverse;
        if (liveInst.pitch !== undefined) livePatch.pitch = liveInst.pitch;
        if (liveInst.playbackRate !== undefined) livePatch.playbackRate = liveInst.playbackRate;
      }
    }

    instrumentsMap[inst.id] = {
      ...inst,
      ...livePatch,
      muted: Boolean(inst.isMuted ?? inst.muted ?? inst.mute ?? false)
    };
  });

  const mixerTracksMap = {};
  const storeTracks = mixerState.mixerTracks || [];
  const storeTrackById = new Map(storeTracks.map(t => [t.id, t]));

  // Serialize every mixer track from store + live engine gain/pan/effects
  const allTrackIds = new Set(storeTracks.map(t => t.id));
  if (audioEngine?.mixerInserts) {
    audioEngine.mixerInserts.forEach((_, id) => {
      if (!id.startsWith('arr-')) allTrackIds.add(id);
    });
  }

  for (const trackId of allTrackIds) {
    const storeTrack = storeTrackById.get(trackId);
    const liveInsert = audioEngine?.mixerInserts?.get(trackId);
    const storeFxList = Array.isArray(storeTrack?.insertEffects) ? storeTrack.insertEffects : [];
    const storeFxById = new Map(storeFxList.map(fx => [fx.id, fx]));

    // Build insertEffects list: prefer store's user-intended bypass state (so Low Load's temporary
    // quality bypass doesn't strip out the user's Reverb/EQ/Chorus during offline consolidation!)
    let insertEffects = [];
    if (liveInsert?.effects && liveInsert.effects.size > 0) {
      const order = Array.isArray(liveInsert.effectOrder) && liveInsert.effectOrder.length > 0
        ? liveInsert.effectOrder
        : Array.from(liveInsert.effects.keys());

      for (const fxId of order) {
        const liveFx = liveInsert.effects.get(fxId);
        if (!liveFx) continue;
        const storeFx = storeFxById.get(fxId);
        const isQualityBypassed = Boolean(audioEngine?._qualityBypassedEffects?.has?.(`${trackId}:${fxId}`));
        const effectiveBypass = storeFx
          ? Boolean(storeFx.bypass)
          : (isQualityBypassed ? false : Boolean(liveFx.bypass));
        const rawSettings = liveFx.settings || storeFx?.settings || {};
        insertEffects.push({
          id: fxId,
          type: liveFx.type || storeFx?.type,
          bypass: effectiveBypass,
          settings: normalizeEffectSettings(liveFx.type || storeFx?.type, rawSettings)
        });
      }
    } else if (storeFxList.length > 0) {
      insertEffects = storeFxList.map(fx => ({
        id: fx.id,
        type: fx.type || fx.effectType,
        bypass: Boolean(fx.bypass),
        settings: normalizeEffectSettings(fx.type || fx.effectType, fx.settings || {})
      }));
    }

    // Exact linear gain: prefer canonical storeTrack.volume (dB -> linear) so freshly deserialized
    // or mid-ramp faders match 1:1 immediately; fall back to live insert fader if track is engine-only.
    const gain = (typeof storeTrack?.volume === 'number' && Number.isFinite(storeTrack.volume))
      ? dbToLinear(storeTrack.volume)
      : (liveInsert?.gainNode?.gain?.value ?? 1.0);
    const pan = (typeof storeTrack?.pan === 'number' && Number.isFinite(storeTrack.pan))
      ? storeTrack.pan
      : (liveInsert?.panNode?.pan?.value ?? 0);

    // Capture sends
    const sends = [];
    const storeSends = Array.isArray(storeTrack?.sends) ? storeTrack.sends : [];
    const storeSendMap = new Map(storeSends.map(s => [s.busId, s]));
    if (liveInsert?.sends?.size > 0) {
      liveInsert.sends.forEach((sendData, busId) => {
        sends.push({
          busId,
          // What was set, like the fader above: while the studio is idle the running node does not move
          level: storeSendMap.get(busId)?.level ?? sendData?.gain?.gain?.value ?? 0,
          preFader: Boolean(sendData?.preFader ?? storeSendMap.get(busId)?.preFader)
        });
      });
    } else if (storeSends.length > 0) {
      storeSends.forEach(s => {
        sends.push({
          busId: s.busId,
          level: typeof s.level === 'number' ? s.level : 0,
          preFader: Boolean(s.preFader)
        });
      });
    }

    mixerTracksMap[trackId] = {
      id: trackId,
      name: liveInsert?.label || storeTrack?.name || trackId,
      type: storeTrack?.type || (trackId === 'master' ? 'master' : trackId.startsWith('bus-') ? 'bus' : 'track'),
      gain,
      pan,
      mute: Boolean(storeTrack?.muted ?? storeTrack?.mute ?? liveInsert?.userMuted ?? false),
      mono: Boolean(liveInsert?.isMono ?? storeTrack?.mono ?? false),
      output: storeTrack?.output || 'master',
      insertEffects,
      sends
    };
  }

  return { instruments: instrumentsMap, mixerTracks: mixerTracksMap };
}

/**
 * Encode an AudioBuffer to 16-bit WAV and persist it into IndexedDB (LocalAudioCache)
 * so consolidated/frozen clips survive page refreshes instantaneously.
 */
async function persistAudioBufferToLocalCache(assetId, audioBuffer, metadata = {}) {
  try {
    if (!assetId || !audioBuffer || typeof audioBuffer.getChannelData !== 'function') {
      return false;
    }
    return await localAudioCache.saveAudioAsset(assetId, wavBlob(audioBuffer, lossless(audioBuffer)), {
      ...metadata,
      sampleRate: audioBuffer.sampleRate,
      numberOfChannels: audioBuffer.numberOfChannels,
      duration: audioBuffer.duration
    });
  } catch (err) {
    console.warn(`⚠️ Failed to persist consolidated audio ${assetId} to IndexedDB:`, err);
    return false;
  }
}

/**
 * Register a rendered AudioBuffer in AudioAssetManager + ProjectAudioStore (Audio tab)
 * AND persist the WAV binary to IndexedDB for instant page-refresh reload.
 * Uses addToInstruments: false so frozen clips don't pollute the Channel Rack!
 */
async function registerConsolidatedAsset(audioBuffer, {
  name,
  type = 'frozen',
  durationBeats,
  originalPattern = null,
  metadata = {},
  assetId: explicitAssetId = null
}) {
  const assetId = explicitAssetId || `frozen_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  await audioAssetManager.addAsset({
    id: assetId,
    name,
    buffer: audioBuffer,
    url: null,
    type,
    metadata: {
      ...metadata,
      addToInstruments: false, // Never clutter Channel Rack with frozen playlist clips!
      duration: audioBuffer.duration,
      durationBeats,
      sampleRate: audioBuffer.sampleRate,
      numberOfChannels: audioBuffer.numberOfChannels,
      isFrozen: true,
      createdAt: Date.now()
    }
  });

  // Deduplicate stale unreferenced frozen samples with the same name & originalPattern
  // (prevents duplicate entries in the Audio browser when re-consolidating after unfreeze)
  const audioStore = useProjectAudioStore.getState();
  const referencedAssetIds = new Set(
    (useArrangementStore.getState().arrangementClips || [])
      .filter(c => c && c.type === 'audio' && c.assetId)
      .flatMap(soundIdsOf)
  );
  (audioStore.samples || []).forEach(existing => {
    if (
      existing.id !== assetId &&
      existing.type === 'frozen' &&
      existing.name === name &&
      (existing.originalPattern || null) === (originalPattern || null) &&
      !referencedAssetIds.has(existing.assetId || existing.id)
    ) {
      audioStore.removeSample(existing.id);
      for (const part of audioStore.samples) if (part.metadata?.partOf === existing.id && !referencedAssetIds.has(part.assetId)) audioStore.removeSample(part.id);
    }
  });

  audioStore.addSample({
    id: assetId,
    name,
    assetId,
    url: null,
    durationBeats,
    durationSeconds: audioBuffer.duration,
    type,
    originalPattern,
    createdAt: Date.now(),
    metadata: {
      ...metadata,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels
    }
  });

  // Persist WAV binary to IndexedDB immediately (fast ~3-5ms zero-alloc WAV encoder)
  // so refreshing the page reloads the clip instantly with zero "Loading..." hang!
  await persistAudioBufferToLocalCache(assetId, audioBuffer, {
    name,
    type,
    durationBeats,
    originalPattern
  });

  return { assetId, blobUrl: null };
}

/**
 * Sync arrangement track mixer insert before placing audio clips so TrackHeader Vol/Pan is unity 1.0
 */
async function ensureTrackAudioRoutingReady() {
  try {
    const store = useArrangementStore.getState();
    if (typeof store._syncArrangementTracksToAudioEngine === 'function') {
      await store._syncArrangementTracksToAudioEngine();
    }
  } catch (err) {
    console.warn('⚠️ Failed to sync arrangement track inserts:', err);
  }
}

/** Renders of this many bytes that may run side by side. Each has a core to itself, and one is left for the app. */
const atOnce = (bytes) => Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2), Math.floor(PARTS_AT_MOST / bytes)));

/** With a level or an end of its own it is a sound to be used elsewhere, with everything in it. */
const isAsInSong = (opts) => opts.tailMode === 'leave' && opts.includeTrackEffects && !opts.includeMasterEffects && !opts.normalize;

/** These clips as they sound where they are in the song, and what they play into the channels they share. */
async function renderInSong(clips, { arrangementClips, arrangementTracks, patterns }, { instruments, mixerTracks, bpm, sampleRate, rangeStartBeats = null, opts, onProgress, many = false }) {
  const heard = heardClips({ arrangementClips, arrangementTracks }), ids = new Set(clips.map((c) => c.id));
  const song = {
    automation: automationPlan(arrangementClips, arrangementTracks),
    arrangementTracks,
    patterns,
    instruments,
    mixerTracks,
    around: heard,
    counted: songOrder(heard, arrangementClips),
    bpm,
    sampleRate,
    includeTrackEffects: opts.includeTrackEffects,
    includeMasterEffects: opts.includeMasterEffects,
    tailMode: opts.tailMode,
    rangeStartBeats
  };
  const open = isAsInSong(opts)
    ? leftOpen(...[clips, heard.filter((c) => !ids.has(c.id) && !isAutomation(c))].map((list) => playedNow(list, arrangementTracks, mixerTracks)), { patterns, instruments, mixerTracks, bpm })
    : new Set();
  const seconds = (Math.max(...clips.map((c) => (Number(c.startTime) || 0) + (Number(c.duration) || 4))) - Math.min(...clips.map((c) => Number(c.startTime) || 0))) * (60 / bpm);
  const parts = await renderParts(clips, song, open, seconds);
  // Of many clips the whole sound is made quicker where its parts play: it is what is drawn, and stands in for them
  const renderResult = await getRenderEngine().renderClipsToAudio(clips, { ...song, brief: many && parts.length > 0, onProgress });
  return { renderResult, open, parts };
}

/** How long a clip has to be for all of its sound. */
const beatsOf = (result, parts) => Math.max(result.selectionDurationBeats, result.renderedDurationBeats, ...parts.map(({ audioBuffer }) => (audioBuffer.duration / result.duration) * result.renderedDurationBeats));

async function keepParts(parts, { assetId, name, beats, bpm, mixerTracks }) {
  const kept = [];
  for (const { into, audioBuffer } of parts) {
    const made = await registerConsolidatedAsset(audioBuffer, {
      name: `${name} > ${into ? mixerTracks[into]?.name || into : 'Master'}`, type: 'frozen', durationBeats: beats, metadata: { bpm, partOf: assetId }
    });
    kept.push({ assetId: made.assetId, into });
  }
  return kept;
}

class ConsolidationService {
  constructor() {
    this.isConsolidating = false;
    this._rehydratingIds = new Map();
  }

  /**
   * 1. Consolidate one or more selected clips (FL Studio Ctrl+Alt+C).
   */
  async consolidateClips(clipIds, options = {}) {
    if (this.isConsolidating) {
      throw new Error('Consolidation already in progress');
    }

    const opts = { ...DEFAULT_CONSOLIDATION_OPTIONS, ...options };
    const arrangementStore = useArrangementStore.getState();
    const idSet = new Set(Array.isArray(clipIds) ? clipIds : [clipIds]);
    const targetClips = arrangementStore.arrangementClips.filter(c => idSet.has(c.id) && !c.muted && !isAutomation(c));

    if (targetClips.length === 0) {
      throw new Error('No unmuted clips selected to consolidate');
    }

    const bpm = usePlaybackStore.getState().bpm || 120;
    const audioEngine = AudioEngineGlobal.get();
    const sampleRate = opts.sampleRate || audioEngine?.audioContext?.sampleRate || 44100;

    try {
      this.isConsolidating = true;

      const { instruments, mixerTracks } = buildLiveConsolidationSnapshot();
      const rangeStartBeats = opts.rangeMode === 'song_start' ? 0 : null;
      const { renderResult, open, parts } = await renderInSong(targetClips, arrangementStore, { instruments, mixerTracks, bpm, sampleRate, rangeStartBeats, opts, onProgress: opts.onProgress });

      // Optionally normalize ONLY if user explicitly requested it (default false for 1:1 levels)
      if (opts.normalize) {
        getRenderEngine()._normalizeBuffer(renderResult.audioBuffer);
      }

      // Compute clean audio clip duration on timeline:
      // - 'leave' keeps the full rendered tail so reverb/delay rings out naturally!
      // - 'cut' & 'wrap' match the exact selection length on grid!
      const clipDurationBeats = opts.tailMode === 'leave'
        ? beatsOf(renderResult, parts)
        : renderResult.selectionDurationBeats;

      const distinctTrackIds = [...new Set(targetClips.map(c => c.trackId))];
      const firstClip = targetClips.reduce((a, b) => (a.startTime <= b.startTime ? a : b));
      const defaultName = targetClips.length === 1
        ? `${firstClip.name || 'Clip'} (Audio)`
        : `Consolidated (${targetClips.length} clips)`;
      const clipName = opts.customName || defaultName;

      const { assetId } = await registerConsolidatedAsset(renderResult.audioBuffer, {
        name: clipName,
        type: 'frozen',
        durationBeats: clipDurationBeats,
        originalPattern: targetClips.length === 1 ? firstClip.patternId || null : null,
        metadata: {
          bpm,
          tailMode: opts.tailMode,
          includeTrackEffects: opts.includeTrackEffects,
          includeMasterEffects: opts.includeMasterEffects,
          sourceClipCount: targetClips.length
        }
      });

      const kept = await keepParts(parts, { assetId, name: clipName, beats: clipDurationBeats, bpm, mixerTracks });

      const newClipData = {
        type: 'audio', // its track is a free one with nothing set, so the effects and levels in it are heard once
        startTime: renderResult.rangeStartBeats,
        duration: clipDurationBeats,
        assetId,
        sampleOffset: 0,
        gain: 0,
        fadeIn: 0,
        fadeOut: 0,
        mixerChannelId: null,
        name: clipName,
        color: '#06b6d4', // Crisp frozen cyan (FL-inspired)
        muted: false,
        locked: false,
        isFrozen: true,
        isFromExport: true,
        originalPattern: targetClips.length === 1 ? firstClip.patternId || null : null,
        frozenSource: {
          mode: 'mute',
          counted: true,
          ...(kept.length && { sound: assetId, parts: kept, open: [...open] }),
          originalClips: [],
          mutedClipIds: targetClips.map(c => c.id),
          rangeMode: opts.rangeMode,
          tailMode: opts.tailMode,
          includeTrackEffects: opts.includeTrackEffects,
          includeMasterEffects: opts.includeMasterEffects,
          bpm,
          sampleRate,
          tracks: arrangementStore.arrangementTracks.filter(t => distinctTrackIds.includes(t.id)).map(({ id, volume, pan }) => ({ id, volume, pan })),
          frozenAt: Date.now()
        }
      };

      const newClipId = useArrangementStore.getState().applyConsolidatedClip({
        sourceClipIds: targetClips.map(c => c.id),
        newClip: newClipData,
        mode: 'mute',
        trackName: opts.trackName || clipName
      });
      const { arrangementClips, arrangementTracks } = useArrangementStore.getState();
      const placedOn = arrangementClips.find(c => c.id === newClipId)?.trackId;

      return {
        clipId: newClipId,
        assetId,
        name: clipName,
        durationSeconds: renderResult.duration,
        durationBeats: clipDurationBeats,
        selectionDurationBeats: renderResult.selectionDurationBeats,
        sampleRate: renderResult.sampleRate,
        sourceCount: targetClips.length,
        trackName: arrangementTracks.find(t => t.id === placedOn)?.name || '',
        timingsMs: renderResult.timingsMs
      };
    } finally {
      this.isConsolidating = false;
    }
  }

  /**
   * 2. Consolidate an entire Arrangement Track (FL Studio "Consolidate this track").
   */
  async consolidateTrack(trackId, options = {}) {
    const arrangementStore = useArrangementStore.getState();
    const track = arrangementStore.arrangementTracks.find(t => t.id === trackId);
    if (!track) {
      throw new Error(`Track ${trackId} not found`);
    }

    const trackClips = arrangementStore.arrangementClips.filter(c => c.trackId === trackId && !c.muted && !isAutomation(c));
    if (trackClips.length === 0) {
      throw new Error(`Track "${track.name}" has no active clips to consolidate`);
    }

    return this.consolidateClips(
      trackClips.map(c => c.id),
      {
        ...options,
        customName: options.customName || `${track.name} (Audio)`
      }
    );
  }

  /**
   * 3. Quick Render a Pattern into the Project Audio Library (FL Picker Panel "Quick render as audio clip").
   * Optionally replaces all instances of this pattern on the timeline with frozen audio clips
   * sharing the single rendered AudioBuffer (zero redundant rendering!).
   */
  async quickRenderPattern(patternId, options = {}) {
    if (this.isConsolidating) {
      throw new Error('Consolidation already in progress');
    }

    const opts = {
      ...DEFAULT_CONSOLIDATION_OPTIONS,
      replaceInstances: false,
      listed: true, // false: only the sound, for a channel of its own
      ...options
    };

    const arrangementStore = useArrangementStore.getState();
    const pattern = arrangementStore.patterns?.[patternId];
    if (!pattern) {
      throw new Error(`Pattern ${patternId} not found`);
    }

    const hasNotes = Object.values(pattern.data || {}).some(notes => Array.isArray(notes) && notes.length > 0);
    if (!hasNotes) {
      throw new Error(`Pattern "${pattern.name || patternId}" has no notes to render`);
    }

    const bpm = usePlaybackStore.getState().bpm || 120;
    const audioEngine = AudioEngineGlobal.get();
    const sampleRate = opts.sampleRate || audioEngine?.audioContext?.sampleRate || 44100;
    const patternLenSteps = pattern.settings?.length || pattern.length || 64;
    const patternDurationBeats = patternLenSteps / 4;

    try {
      this.isConsolidating = true;

      const { instruments, mixerTracks } = buildLiveConsolidationSnapshot();
      const renderEngine = getRenderEngine();

      const syntheticClip = {
        id: `__quick_render_${patternId}`,
        type: 'pattern',
        patternId,
        startTime: 0,
        duration: patternDurationBeats,
        patternOffset: 0,
        muted: false
      };

      const renderResult = await renderEngine.renderClipsToAudio([syntheticClip], {
        patterns: arrangementStore.patterns,
        instruments,
        mixerTracks,
        bpm,
        sampleRate,
        includeTrackEffects: opts.includeTrackEffects,
        includeMasterEffects: opts.includeMasterEffects,
        tailMode: opts.tailMode,
        rangeStartBeats: 0,
        rangeEndBeats: patternDurationBeats,
        onProgress: opts.onProgress
      });

      if (opts.normalize) {
        renderEngine._normalizeBuffer(renderResult.audioBuffer);
      }

      const renderedBeats = opts.tailMode === 'leave'
        ? Math.max(patternDurationBeats, renderResult.renderedDurationBeats)
        : patternDurationBeats;
      const sampleName = opts.customName || `${pattern.name || patternId} (Audio)`;
      if (!opts.listed) return { name: sampleName, patternId, audioBuffer: renderResult.audioBuffer };

      const { assetId } = await registerConsolidatedAsset(renderResult.audioBuffer, {
        name: sampleName,
        type: 'frozen',
        durationBeats: renderedBeats,
        originalPattern: patternId,
        metadata: {
          bpm,
          patternId,
          tailMode: opts.tailMode,
          includeTrackEffects: opts.includeTrackEffects,
          includeMasterEffects: opts.includeMasterEffects
        }
      });

      const replacedClipIds = opts.replaceInstances
        ? await this[isAsInSong(opts) ? '_replaceInSong' : '_replaceInstances'](patternId, { assetId, renderedBeats, patternDurationBeats, sampleName, audioBuffer: renderResult.audioBuffer, bpm, sampleRate, instruments, mixerTracks, opts })
        : [];

      return {
        assetId,
        name: sampleName,
        patternId,
        durationSeconds: renderResult.duration,
        durationBeats: renderedBeats,
        sampleRate: renderResult.sampleRate,
        replacedCount: replacedClipIds.length,
        replacedClipIds,
        timingsMs: renderResult.timingsMs
      };
    } finally {
      this.isConsolidating = false;
    }
  }

  /**
   * Audio in the place of every clip of the pattern. A clip that was cut or stretched plays another part of it, so
   * each such part is rendered as it stands; clips that play the same share one sound.
   */
  async _replaceInstances(patternId, { assetId, renderedBeats, patternDurationBeats, sampleName, bpm, sampleRate, instruments, mixerTracks, opts }) {
    const { patterns, arrangementClips } = useArrangementStore.getState();
    const partOf = (clip) => ({ patternOffset: Number(clip.patternOffset || clip.offset || 0), duration: clip.duration || patternDurationBeats });
    const keyOf = (part) => `${part.patternOffset}|${part.duration}`;
    const sources = arrangementClips.filter(c => c.type === 'pattern' && c.patternId === patternId && !c.muted);
    const sounds = new Map([[keyOf({ patternOffset: 0, duration: patternDurationBeats }), { assetId, beats: renderedBeats, name: sampleName }]]);

    for (const part of sources.map(partOf)) {
      if (sounds.has(keyOf(part))) continue;
      const result = await getRenderEngine().renderClipsToAudio([{ id: `__part_${patternId}`, type: 'pattern', patternId, startTime: 0, ...part, muted: false }], {
        patterns, instruments, mixerTracks, bpm, sampleRate,
        includeTrackEffects: opts.includeTrackEffects,
        includeMasterEffects: opts.includeMasterEffects,
        tailMode: opts.tailMode,
        rangeStartBeats: 0,
        rangeEndBeats: part.duration,
        onProgress: opts.onProgress
      });
      const beats = opts.tailMode === 'leave' ? Math.max(part.duration, result.renderedDurationBeats) : part.duration;
      const name = `${sampleName} ${sounds.size + 1}`;
      const made = await registerConsolidatedAsset(result.audioBuffer, {
        name, type: 'frozen', durationBeats: beats, originalPattern: patternId,
        metadata: { bpm, patternId, tailMode: opts.tailMode, includeTrackEffects: opts.includeTrackEffects, includeMasterEffects: opts.includeMasterEffects }
      });
      sounds.set(keyOf(part), { assetId: made.assetId, beats, name });
    }

    return this._place(patternId, sources, (clip) => sounds.get(keyOf(partOf(clip))), { bpm, sampleRate, opts });
  }

  /**
   * The same, each clip as it sounds at its place: a drum has another take there and a sweep has come further. Clips that
   * sound alike share one sound. It takes a render for each clip.
   */
  async _replaceInSong(patternId, { assetId, sampleName, renderedBeats, audioBuffer, bpm, sampleRate, instruments, mixerTracks, opts }) {
    const state = useArrangementStore.getState(), { arrangementClips } = state;
    const sources = arrangementClips.filter(c => c.type === 'pattern' && c.patternId === patternId && !c.muted);
    const made = [{ assetId, beats: renderedBeats, name: sampleName, audioBuffer, parts: [] }], sounds = new Map();
    let memory = 0;
    const longest = Math.max(...sources.map(({ duration }) => Number(duration) || 0)) * (60 / bpm), step = atOnce((longest + 30) * sampleRate * 8);
    const rendered = async function* () {
      for (let i = 0; i < sources.length; i += step) {
        const now = sources.slice(i, i + step), reached = now.map(() => 0);
        const results = await Promise.all(now.map((source, k) => renderInSong([source], state, {
          instruments, mixerTracks, bpm, sampleRate, opts, many: true,
          onProgress: opts.onProgress && ((at) => {
            reached[k] = Math.max(reached[k], at.progress);
            opts.onProgress({ ...at, progress: (i + reached.reduce((sum, one) => sum + one, 0)) / sources.length });
          })
        })));
        for (const [k, result] of results.entries()) yield [now[k], result];
      }
    };
    for await (const [source, { renderResult, open, parts: all }] of rendered()) {
      const sound = renderResult.audioBuffer, bytes = all.reduce((sum, { audioBuffer: part }) => sum + part.length * part.numberOfChannels * 4, 0);
      let same = made.find((one) => one.parts.length === all.length && sameSound(one.audioBuffer, sound) && all.every(({ into, audioBuffer: part }) => one.parts.some((other) => other.into === into && sameSound(other.audioBuffer, part))));
      if (!same) {
        const parts = memory + bytes > PARTS_AT_MOST ? [] : all, beats = beatsOf(renderResult, parts), name = `${sampleName} ${made.length + 1}`;
        const own = await registerConsolidatedAsset(sound, { name, type: 'frozen', durationBeats: beats, metadata: { bpm, partOf: assetId } });
        same = { assetId: own.assetId, beats, name, audioBuffer: sound, parts, open: [...open], kept: await keepParts(parts, { assetId: own.assetId, name, beats, bpm, mixerTracks }) };
        if (parts.length) memory += bytes;
        made.push(same);
      }
      sounds.set(source.id, { ...same, source });
    }
    return this._place(patternId, sources, (clip) => {
      const sound = sounds.get(clip.id), was = sound?.source; // one that was moved meanwhile stays a pattern
      return was && ['startTime', 'duration', 'patternOffset', 'trackId'].every((key) => clip[key] === was[key]) ? sound : null;
    }, { bpm, sampleRate, opts, inSong: true });
  }

  /** The sounds in the place of the clips, all in one undo step. */
  async _place(patternId, sources, soundOf, { bpm, sampleRate, opts, inSong = false }) {
    await ensureTrackAudioRoutingReady();
    const store = useArrangementStore.getState();
    const now = new Map(store.arrangementClips.map(c => [c.id, c])); // one may have gone or changed meanwhile
    const placed = [];
    // The fader and pan of a track move recordings, not patterns: past them, or the sound would change its level
    const plain = new Set(store.arrangementTracks.filter(t => Math.abs((t.volume ?? 1) - 1) < 0.001 && Math.abs(t.pan ?? 0) < 0.001).map(t => t.id));
    store.asOneUndoStep(() => sources.forEach(({ id }) => {
      const clip = now.get(id);
      const sound = clip && !clip.muted && clip.patternId === patternId && soundOf(clip);
      if (!sound) return;
      placed.push(store.applyConsolidatedClip({
        sourceClipIds: [id],
        mode: 'replace',
        newClip: {
          type: 'audio', trackId: clip.trackId, startTime: clip.startTime, duration: sound.beats, assetId: sound.assetId,
          sampleOffset: 0, gain: 0, fadeIn: 0, fadeOut: 0, mixerChannelId: plain.has(clip.trackId) ? null : 'master', name: sound.name, color: '#06b6d4',
          muted: false, locked: false, isFrozen: true, isFromExport: true, originalPattern: patternId,
          frozenSource: {
            mode: 'replace', counted: true, ...(inSong && { inSong, tracks: store.arrangementTracks.filter((t) => t.id === clip.trackId).map(({ id: track, volume, pan }) => ({ id: track, volume, pan })) }),
            ...(sound.kept?.length && { sound: sound.assetId, parts: sound.kept, open: sound.open }), originalClips: [JSON.parse(JSON.stringify(clip))], mutedClipIds: [],
            tailMode: opts.tailMode, includeTrackEffects: opts.includeTrackEffects, includeMasterEffects: opts.includeMasterEffects,
            bpm, sampleRate, frozenAt: Date.now()
          }
        }
      }));
    }));
    return placed.filter(Boolean);
  }

  /**
   * The clips for a file with another sample rate than the studio. A sound that was made here is kept at the rate of the
   * studio, and the browser is coarse when it brings it to the rate of the file. So it is made again at that rate, but
   * only when its sources still make the very sound that is kept: what became audio does not follow later changes.
   */
  async clipsAtRate(clips, sampleRate, onProgress = null) {
    const { arrangementClips, arrangementTracks, patterns } = useArrangementStore.getState();
    clips = playedNow(clips, arrangementTracks, buildLiveConsolidationSnapshot().mixerTracks);
    const wanted = new Map(); // sound -> the clips that play it, or its parts
    for (const clip of clips) {
      const source = clip.type === 'audio' && clip.assetId && !clip.audioBuffer && clip.frozenSource, id = clip.part === undefined ? clip.assetId : source?.sound + '>';
      if (source?.counted && source.sampleRate !== sampleRate) wanted.set(id, [...(wanted.get(id) || []), clip]);
    }
    const made = new Map();
    let done = 0;
    for (const same of wanted.values()) {
      onProgress?.(done++ / wanted.size);
      const [{ frozenSource: source, part }] = same;
      const kept = new Map(same.map((clip) => [clip.assetId, audioAssetManager.getAsset(clip.assetId)?.buffer]));
      const replaced = source.mode === 'replace', alone = replaced && !source.inSong;
      const sources = replaced
        ? source.originalClips.map((clip) => ({ ...clip, ...(alone && { startTime: 0 }), muted: false }))
        : arrangementClips.filter((clip) => source.mutedClipIds.includes(clip.id)).map((clip) => ({ ...clip, muted: false }));
      if (!sources.length || [...kept.values()].some((sound) => sound?.sampleRate !== source.sampleRate) || (!replaced && sources.length !== source.mutedClipIds.length)) continue;
      const { instruments, mixerTracks } = buildLiveConsolidationSnapshot();
      const heard = heardClips({ arrangementClips, arrangementTracks });
      const again = async (rate) => {
        const from = await this.clipsAtRate(sources, rate), song = {
          patterns, instruments, mixerTracks, bpm: source.bpm, sampleRate: rate,
          includeTrackEffects: source.includeTrackEffects,
          includeMasterEffects: source.includeMasterEffects,
          tailMode: source.tailMode,
          ...(alone ? { rangeStartBeats: 0, rangeEndBeats: sources[0].duration } : {
            automation: automationPlan(arrangementClips, arrangementTracks),
            arrangementTracks: source.tracks,
            around: heard,
            counted: songOrder(heard, arrangementClips),
            rangeStartBeats: source.rangeMode === 'song_start' ? 0 : null
          })
        };
        if (part === undefined) return new Map([[same[0].assetId, (await getRenderEngine().renderClipsToAudio(from, song)).audioBuffer]]);
        const parts = await renderParts(from, song, new Set(source.open), Math.max(...[...kept.values()].map((sound) => sound.duration)));
        return new Map(source.parts.map(({ assetId, into }) => [assetId, parts.find((one) => one.into === into)?.audioBuffer]));
      };
      try {
        const check = await again(source.sampleRate);
        if (![...kept].every(([id, sound]) => sameSound(sound, check.get(id)))) continue;
        const now = await again(sampleRate);
        if ([...kept.keys()].every((id) => now.get(id))) kept.forEach((_, id) => made.set(id, now.get(id)));
      } catch (err) {
        console.warn(`⚠️ "${same[0].assetId}" goes into the file as it was kept:`, err);
      }
    }
    return made.size ? clips.map((clip) => (made.has(clip.assetId) && !clip.audioBuffer ? { ...clip, assetId: null, audioBuffer: made.get(clip.assetId) } : clip)) : clips;
  }

  /**
   * 5. Unfreeze a frozen/consolidated Audio Clip -> restores original pattern clip(s) 1:1!
   */
  unfreezeClip(audioClipId) {
    return useArrangementStore.getState().unfreezeArrangementClip(audioClipId);
  }

  /**
   * 6. Rehydrate a frozen Audio Clip whose binary buffer isn't in memory or IndexedDB yet
   * (e.g., cross-device load, cleared browser cache, or projects saved prior to IndexedDB persistence).
   * Re-renders 1:1 from `clip.frozenSource`, registers under the EXACT same `clip.assetId`,
   * and persists the WAV to LocalAudioCache so all subsequent reloads are instant.
   */
  async rehydrateFrozenClip(clip) {
    if (!clip || !clip.assetId) return null;
    if (audioAssetManager.isLoaded(clip.assetId)) {
      return audioAssetManager.getAsset(clip.assetId)?.buffer || null;
    }
    const signal = workspaceSignal();
    if (this._rehydratingIds.get(clip.assetId) === signal) {
      return null;
    }

    const arrangementStore = useArrangementStore.getState();
    const patterns = arrangementStore.patterns || {};
    const frozenSource = clip.frozenSource || null;

    let sourceClips = Array.isArray(frozenSource?.originalClips) && frozenSource.originalClips.length > 0
      ? frozenSource.originalClips.map(c => ({ ...c, muted: false }))
      : null;

    // Clips that were muted instead of taken away are still in the song
    if (!sourceClips && frozenSource?.mutedClipIds?.length) {
      const muted = arrangementStore.arrangementClips.filter(c => frozenSource.mutedClipIds.includes(c.id));
      if (muted.length === frozenSource.mutedClipIds.length) sourceClips = muted.map(c => ({ ...c, muted: false }));
    }

    if (!sourceClips && clip.originalPattern && patterns[clip.originalPattern]) {
      const pattern = patterns[clip.originalPattern];
      const patternLenSteps = pattern.settings?.length || pattern.length || 64;
      sourceClips = [{
        id: `__rehydrate_${clip.assetId}`,
        type: 'pattern',
        patternId: clip.originalPattern,
        startTime: 0,
        duration: patternLenSteps / 4,
        patternOffset: 0,
        muted: false
      }];
    }

    if (!sourceClips || sourceClips.length === 0) {
      return null;
    }

    this._rehydratingIds.set(clip.assetId, signal);
    try {
      const bpm = frozenSource?.bpm || usePlaybackStore.getState().bpm || 120;
      const audioEngine = AudioEngineGlobal.get();
      const sampleRate = frozenSource?.sampleRate || audioEngine?.audioContext?.sampleRate || 44100;
      const tailMode = frozenSource?.tailMode || 'leave';
      const includeTrackEffects = frozenSource?.includeTrackEffects ?? true;
      const includeMasterEffects = frozenSource?.includeMasterEffects ?? false;

      const { instruments, mixerTracks } = buildLiveConsolidationSnapshot();
      const renderEngine = getRenderEngine();

      const renderResult = await renderEngine.renderClipsToAudio(sourceClips, {
        automation: automationPlan(useArrangementStore.getState().arrangementClips, useArrangementStore.getState().arrangementTracks),
        patterns,
        instruments,
        mixerTracks,
        around: heardClips(arrangementStore),
        counted: frozenSource?.counted && (frozenSource.mode === 'mute' || frozenSource.inSong) ? songOrder(heardClips(arrangementStore), arrangementStore.arrangementClips) : null,
        arrangementTracks: frozenSource?.tracks,
        olderLevels: !frozenSource?.tracks, // the song was balanced with the sound it had then
        bpm,
        sampleRate,
        includeTrackEffects,
        includeMasterEffects,
        tailMode,
        rangeStartBeats: frozenSource?.rangeMode === 'song_start' ? 0 : null
      });

      if (signal.aborted || !renderResult?.audioBuffer) return null;

      await persistAudioBufferToLocalCache(clip.assetId, renderResult.audioBuffer, {
        name: clip.name || 'Frozen Audio',
        type: 'frozen',
        durationBeats: clip.duration,
        originalPattern: clip.originalPattern || null,
        rehydrated: true // not the sound as it was made, see clipSounds.js
      });

      if (signal.aborted) return null;
      await audioAssetManager.addAsset({
        id: clip.assetId,
        name: clip.name || 'Frozen Audio',
        buffer: renderResult.audioBuffer,
        url: null,
        type: 'frozen',
        metadata: {
          addToInstruments: false,
          bpm,
          tailMode,
          duration: renderResult.audioBuffer.duration,
          durationBeats: clip.duration,
          sampleRate: renderResult.audioBuffer.sampleRate,
          numberOfChannels: renderResult.audioBuffer.numberOfChannels,
          isFrozen: true,
          rehydratedAt: Date.now()
        }
      });

      console.log(`❄️ Rehydrated frozen clip "${clip.name}" (${clip.assetId})`);
      return renderResult.audioBuffer;
    } catch (err) {
      console.warn(`⚠️ Failed to rehydrate frozen clip "${clip.name}" (${clip.assetId}):`, err);
      return null;
    } finally {
      if (this._rehydratingIds.get(clip.assetId) === signal) this._rehydratingIds.delete(clip.assetId);
    }
  }

  /**
   * 7. Rehydrate an unplaced frozen sample in the Audio browser (`useProjectAudioStore`)
   * using its `originalPattern` when missing from IndexedDB.
   */
  async rehydrateFrozenSample(sample) {
    if (!sample) return null;
    const assetId = sample.assetId || sample.id;
    if (!assetId || audioAssetManager.isLoaded(assetId)) {
      return audioAssetManager.getAsset(assetId)?.buffer || null;
    }
    const patternId = sample.originalPattern || sample.metadata?.patternId;
    if (!patternId) return null;

    const pattern = useArrangementStore.getState().patterns?.[patternId];
    if (!pattern) return null;

    const patternLenSteps = pattern.settings?.length || pattern.length || 64;
    return this.rehydrateFrozenClip({
      assetId,
      name: sample.name,
      duration: sample.durationBeats || (patternLenSteps / 4),
      originalPattern: patternId,
      isFrozen: true,
      frozenSource: {
        originalClips: [{
          id: `__rehydrate_sample_${assetId}`,
          type: 'pattern',
          patternId,
          startTime: 0,
          duration: patternLenSteps / 4,
          patternOffset: 0,
          muted: false
        }],
        bpm: sample.metadata?.bpm || usePlaybackStore.getState().bpm || 120,
        sampleRate: sample.metadata?.sampleRate,
        tailMode: sample.metadata?.tailMode || 'leave',
        includeTrackEffects: sample.metadata?.includeTrackEffects ?? true,
        includeMasterEffects: sample.metadata?.includeMasterEffects ?? false
      }
    });
  }
}

export const consolidationService = new ConsolidationService();
export default consolidationService;
