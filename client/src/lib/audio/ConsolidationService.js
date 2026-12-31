/**
 * ❄️ CONSOLIDATION SERVICE (FL Studio-Style 1:1 Render / Bounce / Freeze)
 *
 * Single source of truth for converting patterns, arrangement clips, multi-clip
 * selections, and entire arrangement tracks into faithful 1:1 Audio Clips to
 * free CPU headroom while keeping everything 100% reversible (Unfreeze / Ctrl+Z).
 *
 * Workflows supported:
 * 1. consolidateClip(clipId, options)       — Single clip -> 1:1 Audio Clip (Replace or Mute)
 * 2. consolidateSelection(clipIds, options) — Multi-clip selection -> 1 merged Audio Clip (Ctrl+Alt+C)
 * 3. consolidateTrack(trackId, options)     — Entire track -> 1 seamless Audio Clip (FL "Consolidate this track")
 * 4. quickRenderPattern(patternId, options) — Pattern -> Audio tab (+ optional replace all instances)
 * 5. unfreezeClip(clipId)                   — 1-click non-destructive restore of original clip(s)
 */

import { getRenderEngine } from './RenderEngine.js';
import { audioAssetManager } from './AudioAssetManager.js';
import { workspaceSignal } from '../project/workspaceLifetime';
import { localAudioCache } from './LocalAudioCache.js';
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

export const DEFAULT_CONSOLIDATION_OPTIONS = {
  tailMode: 'leave',           // 'leave' | 'cut' | 'wrap'
  includeTrackEffects: true,   // Bake mixer insert FX + sends (1:1 sound!)
  includeMasterEffects: false, // NEVER double-apply Master FX/Limiter on consolidated clips!
  placement: 'replace',        // 'replace' (in-place, reversible) | 'mute_and_new_track' (FL track style)
  rangeMode: 'clips',          // 'clips' (from first clip) | 'song_start' (from Bar 1 / beat 0)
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
    const renderEngine = getRenderEngine();
    if (!renderEngine || typeof renderEngine.audioBufferToWav !== 'function') {
      return false;
    }
    const wavBlob = renderEngine.audioBufferToWav(audioBuffer);
    return await localAudioCache.saveAudioAsset(assetId, wavBlob, {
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
      .map(c => c.assetId)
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

class ConsolidationService {
  constructor() {
    this.isConsolidating = false;
    this._rehydratingIds = new Map();
  }

  /**
   * 1. Consolidate a single clip (Pattern or Audio) into a 1:1 frozen Audio Clip.
   */
  async consolidateClip(clipId, options = {}) {
    const arrangementStore = useArrangementStore.getState();
    const clip = arrangementStore.arrangementClips.find(c => c.id === clipId);
    if (!clip) {
      throw new Error(`Clip ${clipId} not found`);
    }
    return this.consolidateClips([clipId], {
      placement: 'replace',
      ...options,
      customName: options.customName || `${clip.name || 'Clip'} (Audio)`
    });
  }

  /**
   * 2. Consolidate one or more selected clips (FL Studio Ctrl+Alt+C).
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
      const renderEngine = getRenderEngine();

      const rangeStartBeats = opts.rangeMode === 'song_start' ? 0 : null;
      const renderResult = await renderEngine.renderClipsToAudio(targetClips, {
        automation: automationPlan(arrangementStore.arrangementClips, arrangementStore.arrangementTracks),
        arrangementTracks: arrangementStore.arrangementTracks,
        patterns: arrangementStore.patterns,
        instruments,
        mixerTracks,
        around: heardClips(arrangementStore),
        bpm,
        sampleRate,
        includeTrackEffects: opts.includeTrackEffects,
        includeMasterEffects: opts.includeMasterEffects,
        tailMode: opts.tailMode,
        rangeStartBeats,
        onProgress: opts.onProgress
      });

      // Optionally normalize ONLY if user explicitly requested it (default false for 1:1 levels)
      if (opts.normalize) {
        renderEngine._normalizeBuffer(renderResult.audioBuffer);
      }

      // Compute clean audio clip duration on timeline:
      // - 'leave' keeps the full rendered tail so reverb/delay rings out naturally!
      // - 'cut' & 'wrap' match the exact selection length on grid!
      const clipDurationBeats = opts.tailMode === 'leave'
        ? Math.max(renderResult.selectionDurationBeats, renderResult.renderedDurationBeats)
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

      await ensureTrackAudioRoutingReady();

      // Determine target track & placement mode:
      // - If multiple tracks are selected with 'replace', mute originals & put consolidated clip on a new track
      //   (or on top-most selected track if single track).
      let targetTrackId = firstClip.trackId;
      let effectivePlacement = opts.placement;
      if (distinctTrackIds.length > 1 && effectivePlacement === 'replace') {
        effectivePlacement = 'mute_and_new_track';
      }

      if (effectivePlacement === 'mute_and_new_track') {
        const newTrackId = await useArrangementStore.getState().addArrangementTrack(
          opts.newTrackName || `${clipName}`
        );
        targetTrackId = newTrackId || firstClip.trackId;
      }

      // Route consolidated clip cleanly:
      // - When track FX are baked (default), set mixerChannelId = null so it passes through
      //   the arrangement track's clean unity insert (TrackHeader Vol/Pan/Mute/Solo work, ZERO double FX!).
      //   If the target track's TrackHeader volume/pan was non-default before replacement, route straight to 'master'
      //   so level stays exact 1:1.
      const targetTrackObj = useArrangementStore.getState().arrangementTracks.find(t => t.id === targetTrackId);
      const isTrackUnity = !targetTrackObj || (
        Math.abs((targetTrackObj.volume ?? 1) - 1) < 0.001 &&
        Math.abs(targetTrackObj.pan ?? 0) < 0.001
      );
      const mixerChannelId = isTrackUnity ? null : 'master';

      const newClipData = {
        type: 'audio',
        trackId: targetTrackId,
        startTime: renderResult.rangeStartBeats,
        duration: clipDurationBeats,
        assetId,
        sampleOffset: 0,
        gain: 0,
        fadeIn: 0,
        fadeOut: 0,
        mixerChannelId,
        name: clipName,
        color: '#06b6d4', // Crisp frozen cyan (FL-inspired)
        muted: false,
        locked: false,
        isFrozen: true,
        isFromExport: true,
        originalPattern: targetClips.length === 1 ? firstClip.patternId || null : null,
        frozenSource: {
          mode: effectivePlacement === 'replace' ? 'replace' : 'mute',
          originalClips: effectivePlacement === 'replace'
            ? targetClips.map(c => JSON.parse(JSON.stringify(c)))
            : [],
          mutedClipIds: effectivePlacement !== 'replace'
            ? targetClips.map(c => c.id)
            : [],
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
        mode: effectivePlacement === 'replace' ? 'replace' : 'mute'
      });

      return {
        clipId: newClipId,
        assetId,
        name: clipName,
        durationSeconds: renderResult.duration,
        durationBeats: clipDurationBeats,
        selectionDurationBeats: renderResult.selectionDurationBeats,
        sampleRate: renderResult.sampleRate,
        sourceCount: targetClips.length,
        mode: effectivePlacement,
        timingsMs: renderResult.timingsMs
      };
    } finally {
      this.isConsolidating = false;
    }
  }

  /**
   * 3. Consolidate an entire Arrangement Track (FL Studio "Consolidate this track").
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
        placement: 'replace',
        rangeMode: 'clips',
        ...options,
        customName: options.customName || `${track.name} (Frozen)`,
        newTrackName: `${track.name} (Audio)`
      }
    );
  }

  /**
   * 4. Quick Render a Pattern into the Project Audio Library (FL Picker Panel "Quick render as audio clip").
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

      let replacedClipIds = [];
      if (opts.replaceInstances) {
        await ensureTrackAudioRoutingReady();
        const matchingClips = useArrangementStore.getState().arrangementClips.filter(
          c => c.type === 'pattern' && c.patternId === patternId && !c.muted
        );

        for (const srcClip of matchingClips) {
          const clipDuration = opts.tailMode === 'leave'
            ? Math.max(srcClip.duration || patternDurationBeats, renderedBeats)
            : (srcClip.duration || patternDurationBeats);
          const newId = useArrangementStore.getState().applyConsolidatedClip({
            sourceClipIds: [srcClip.id],
            mode: 'replace',
            newClip: {
              type: 'audio',
              trackId: srcClip.trackId,
              startTime: srcClip.startTime,
              duration: clipDuration,
              assetId,
              sampleOffset: 0,
              gain: 0,
              fadeIn: 0,
              fadeOut: 0,
              mixerChannelId: null,
              name: sampleName,
              color: '#06b6d4',
              muted: false,
              locked: false,
              isFrozen: true,
              isFromExport: true,
              originalPattern: patternId,
              frozenSource: {
                mode: 'replace',
                originalClips: [JSON.parse(JSON.stringify(srcClip))],
                mutedClipIds: [],
                tailMode: opts.tailMode,
                includeTrackEffects: opts.includeTrackEffects,
                includeMasterEffects: opts.includeMasterEffects,
                bpm,
                sampleRate,
                frozenAt: Date.now()
              }
            }
          });
          if (newId) replacedClipIds.push(newId);
        }
      }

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
        arrangementTracks: frozenSource?.tracks,
        olderLevels: !frozenSource?.tracks, // the song was balanced with the sound it had then
        bpm,
        sampleRate,
        includeTrackEffects,
        includeMasterEffects,
        tailMode
      });

      if (signal.aborted || !renderResult?.audioBuffer) return null;

      await persistAudioBufferToLocalCache(clip.assetId, renderResult.audioBuffer, {
        name: clip.name || 'Frozen Audio',
        type: 'frozen',
        durationBeats: clip.duration,
        originalPattern: clip.originalPattern || null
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
