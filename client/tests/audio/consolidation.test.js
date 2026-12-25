import { describe, it, expect, beforeEach, vi } from 'vitest';
import RenderEngine from '@/lib/audio/RenderEngine';
import { buildLiveConsolidationSnapshot } from '@/lib/audio/ConsolidationService';
import { getWaveformCache, clearWaveformCache } from '@/features/arrangement_v2/renderers/WaveformCache';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

function makeFakeAudioBuffer(channels, sampleRate = 44100) {
  const numChannels = channels.length;
  const length = channels[0].length;
  const arrays = channels.map(arr => Float32Array.from(arr));
  return {
    numberOfChannels: numChannels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (ch) => arrays[ch]
  };
}

describe('RenderEngine._finalizeConsolidatedBuffer (1:1 FL Tail & ADC Trim)', () => {
  const engine = new RenderEngine();
  const sampleRate = 1000; // 1000 Hz => 1 sample = 1 ms for crystal-clear assertions

  beforeEach(() => {
    // Provide lightweight AudioBuffer polyfill for Node/jsdom Vitest environment
    globalThis.AudioBuffer = class MockAudioBuffer {
      constructor({ numberOfChannels, length, sampleRate: sr }) {
        this.numberOfChannels = numberOfChannels;
        this.length = length;
        this.sampleRate = sr;
        this.duration = length / sr;
        this._channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
      }
      getChannelData(c) {
        return this._channels[c];
      }
    };
  });

  it('trims leading ADC latency offset so Beat 1 hits sample 0', () => {
    const raw = new Float32Array(120);
    raw[20] = 0.75; // Beat 1 impulse delayed by 20 samples of ADC latency
    raw[21] = 0.5;
    const rawBuf = makeFakeAudioBuffer([raw, raw], sampleRate);

    const out = engine._finalizeConsolidatedBuffer(rawBuf, {
      adcTrimFrames: 20,
      selectionFrames: 80,
      tailMode: 'cut',
      sampleRate
    });

    expect(out.length).toBe(80);
    expect(out.getChannelData(0)[0]).toBeCloseTo(0.75, 5);
    expect(out.getChannelData(0)[1]).toBeCloseTo(0.5, 5);
  });

  it('cut mode slices to exact selectionFrames with 5ms anti-click tail fade', () => {
    const raw = new Float32Array(200).fill(0.5);
    const rawBuf = makeFakeAudioBuffer([raw, raw], sampleRate);

    const out = engine._finalizeConsolidatedBuffer(rawBuf, {
      adcTrimFrames: 0,
      selectionFrames: 100,
      tailMode: 'cut',
      sampleRate
    });

    expect(out.length).toBe(100);
    expect(out.getChannelData(0)[50]).toBeCloseTo(0.5, 5);
    // Last 5 samples ramp cleanly toward 0
    expect(out.getChannelData(0)[99]).toBeLessThan(0.15);
  });

  it('wrap mode folds tail audio onto the start for seamless looping', () => {
    const raw = new Float32Array(150);
    raw[0] = 0.25;
    raw[100] = 0.4; // Reverb tail spilling past 100-sample loop length
    raw[105] = 0.3;
    const rawBuf = makeFakeAudioBuffer([raw, raw], sampleRate);

    const out = engine._finalizeConsolidatedBuffer(rawBuf, {
      adcTrimFrames: 0,
      selectionFrames: 100,
      tailMode: 'wrap',
      sampleRate
    });

    expect(out.length).toBe(100);
    expect(out.getChannelData(0)[0]).toBeCloseTo(0.65, 5); // 0.25 + 0.4
    expect(out.getChannelData(0)[5]).toBeCloseTo(0.3, 5);
  });

  it('leave mode preserves audible reverb tail and auto-trims trailing silence below -72dB', () => {
    const raw = new Float32Array(400);
    raw[10] = 0.8;
    raw[150] = 0.05; // Tail audible at frame 150 (past 100-frame selection)
    // Frames 151..399 are silent
    const rawBuf = makeFakeAudioBuffer([raw, raw], sampleRate);

    const out = engine._finalizeConsolidatedBuffer(rawBuf, {
      adcTrimFrames: 0,
      selectionFrames: 100,
      tailMode: 'leave',
      sampleRate
    });

    // Should keep frame 150 + 30ms cushion (30 frames @ 1000Hz) = 181 frames, trimming the remaining 219 silent frames
    expect(out.length).toBeGreaterThanOrEqual(151);
    expect(out.length).toBeLessThan(220);
    expect(out.getChannelData(0)[150]).toBeCloseTo(0.05, 4);
  });

  it('leave mode fades a sound that would go on for ever, such as vinyl noise, but never the selection', () => {
    const rawBuf = makeFakeAudioBuffer([new Float32Array(1000).fill(0.1), new Float32Array(1000).fill(0.1)], sampleRate);
    const end = (selectionFrames) => engine._finalizeConsolidatedBuffer(rawBuf, { adcTrimFrames: 0, selectionFrames, tailMode: 'leave', sampleRate }).getChannelData(0);
    expect(end(500)[599]).toBeCloseTo(0.1, 4);
    expect(end(500)[800]).toBeCloseTo(0.05, 3);
    expect(end(500)[999]).toBeLessThan(0.001);
    expect(end(900)[899]).toBeCloseTo(0.1, 4);
  });
});

describe('useArrangementStore Consolidation & Unfreeze (Reversible + Undoable)', () => {
  beforeEach(() => {
    useArrangementStore.setState({
      arrangementTracks: [
        { id: 'track-1', name: 'Lead', volume: 1, pan: 0, muted: false, solo: false, locked: false },
        { id: 'track-2', name: 'Audio', volume: 1, pan: 0, muted: false, solo: false, locked: false }
      ],
      arrangementClips: [
        { id: 'clip-a', type: 'pattern', trackId: 'track-1', patternId: 'pattern-1', startTime: 0, duration: 16, name: 'Lead Pat', muted: false },
        { id: 'clip-b', type: 'pattern', trackId: 'track-1', patternId: 'pattern-1', startTime: 16, duration: 16, name: 'Lead Pat 2', muted: false }
      ],
      selectedClipIds: ['clip-a'],
      history: { past: [], future: [], maxSize: 50 }
    });
  });

  it('replaces clips in-place and restores exact originals on unfreezeArrangementClip', () => {
    const store = useArrangementStore.getState();
    const frozenId = store.applyConsolidatedClip({
      sourceClipIds: ['clip-a'],
      mode: 'replace',
      newClip: {
        type: 'audio',
        trackId: 'track-1',
        startTime: 0,
        duration: 18,
        assetId: 'frozen_test_1',
        name: 'Lead Pat (Audio)',
        isFrozen: true,
        frozenSource: {
          mode: 'replace',
          originalClips: [
            { id: 'clip-a', type: 'pattern', trackId: 'track-1', patternId: 'pattern-1', startTime: 0, duration: 16, name: 'Lead Pat', muted: false }
          ]
        }
      }
    });

    let clips = useArrangementStore.getState().arrangementClips;
    expect(clips.some(c => c.id === 'clip-a')).toBe(false);
    expect(clips.some(c => c.id === frozenId && c.isFrozen)).toBe(true);
    expect(clips.some(c => c.id === 'clip-b')).toBe(true);

    // Unfreeze restores clip-a identically and removes frozen audio clip
    const restored = useArrangementStore.getState().unfreezeArrangementClip(frozenId);
    expect(restored).toEqual(['clip-a']);

    clips = useArrangementStore.getState().arrangementClips;
    expect(clips.some(c => c.id === frozenId)).toBe(false);
    const orig = clips.find(c => c.id === 'clip-a');
    expect(orig).toBeTruthy();
    expect(orig.patternId).toBe('pattern-1');
    expect(orig.duration).toBe(16);
  });

  it('mutes originals in mute mode and unmutes them cleanly on unfreeze', () => {
    const store = useArrangementStore.getState();
    const frozenId = store.applyConsolidatedClip({
      sourceClipIds: ['clip-a', 'clip-b'],
      mode: 'mute',
      newClip: {
        type: 'audio',
        trackId: 'track-2',
        startTime: 0,
        duration: 32,
        assetId: 'frozen_test_2',
        name: 'Merged Lead',
        isFrozen: true,
        frozenSource: {
          mode: 'mute',
          mutedClipIds: ['clip-a', 'clip-b']
        }
      }
    });

    let clips = useArrangementStore.getState().arrangementClips;
    expect(clips.find(c => c.id === 'clip-a')?.muted).toBe(true);
    expect(clips.find(c => c.id === 'clip-b')?.muted).toBe(true);
    expect(clips.find(c => c.id === frozenId)?.muted).toBeFalsy();

    // Unfreeze removes consolidated clip and restores unmuted state on source clips
    useArrangementStore.getState().unfreezeArrangementClip(frozenId);
    clips = useArrangementStore.getState().arrangementClips;
    expect(clips.some(c => c.id === frozenId)).toBe(false);
    expect(clips.find(c => c.id === 'clip-a')?.muted).toBe(false);
    expect(clips.find(c => c.id === 'clip-b')?.muted).toBe(false);
  });

  it('supports Ctrl+Z undo and Ctrl+Y redo cleanly across consolidation', () => {
    const store = useArrangementStore.getState();
    const frozenId = store.applyConsolidatedClip({
      sourceClipIds: ['clip-a'],
      mode: 'replace',
      newClip: {
        type: 'audio',
        trackId: 'track-1',
        startTime: 0,
        duration: 16,
        assetId: 'frozen_test_undo',
        name: 'Lead Pat (Audio)',
        isFrozen: true,
        frozenSource: { mode: 'replace', originalClips: [] }
      }
    });

    expect(useArrangementStore.getState().arrangementClips.some(c => c.id === frozenId)).toBe(true);
    useArrangementStore.getState().undo();
    expect(useArrangementStore.getState().arrangementClips.some(c => c.id === frozenId)).toBe(false);
    expect(useArrangementStore.getState().arrangementClips.some(c => c.id === 'clip-a')).toBe(true);
    useArrangementStore.getState().redo();
    expect(useArrangementStore.getState().arrangementClips.some(c => c.id === frozenId)).toBe(true);
  });
});

describe('buildLiveConsolidationSnapshot (Low Load FX Preservation)', () => {
  it('preserves user-intended mixer FX (bypass=false) even when Low Load quality bypassed them live', () => {
    useInstrumentsStore.setState({
      instruments: [
        { id: 'inst-1', name: 'Choir Pad', type: 'zenith', presetName: 'Choir Pad', mixerTrackId: 'track-1', isMuted: false }
      ]
    });
    useMixerStore.setState({
      mixerTracks: [
        {
          id: 'track-1',
          name: 'Choir',
          type: 'track',
          volume: -6,
          pan: 0.25,
          muted: false,
          insertEffects: [
            { id: 'fx-rev', type: 'ModernReverb', bypass: false, settings: { decay: 2.5, wet: 0.4 } }
          ],
          sends: []
        }
      ]
    });

    // Simulate live engine in Low Load where fx-rev is temporarily quality-bypassed
    const prevGet = AudioEngineGlobal.get;
    AudioEngineGlobal.get = vi.fn(() => ({
      instruments: new Map(),
      _qualityBypassedEffects: new Set(['track-1:fx-rev']),
      mixerInserts: new Map([
        ['track-1', {
          label: 'Choir',
          gainNode: { gain: { value: 0.501 } },
          panNode: { pan: { value: 0.25 } },
          effectOrder: ['fx-rev'],
          effects: new Map([
            ['fx-rev', { type: 'ModernReverb', bypass: true, settings: { decay: 2.5, wet: 0.4 } }]
          ]),
          sends: new Map()
        }]
      ])
    }));

    try {
      const snap = buildLiveConsolidationSnapshot();
      expect(snap.mixerTracks['track-1'].gain).toBeCloseTo(0.501, 3);
      expect(snap.mixerTracks['track-1'].pan).toBeCloseTo(0.25, 3);
      // Must NOT inherit temporary Low Load bypass — user's intended bypass in store is false!
      expect(snap.mixerTracks['track-1'].insertEffects[0].bypass).toBe(false);
    } finally {
      AudioEngineGlobal.get = prevGet;
    }
  });
});

describe('WaveformCache (1:1 Crop on Resize — Never Stretches Waveform)', () => {
  beforeEach(() => {
    clearWaveformCache();
  });

  it('returns unstretched cached canvas when clip is shortened and invalidates when expanded wider', () => {
    const cache = getWaveformCache();
    const clip = { id: 'clip-wf-1', sampleOffset: 0, playbackRate: 1 };
    const fullCanvas = { width: 1000, height: 64 };

    cache.set(clip.id, clip, 1000, 64, 140, 2, fullCanvas, 48, 1.0, '#22d3ee');

    // Shortening clip from 1000px -> 400px must return the exact 1000px canvas for 1:1 source-rect crop
    const shortenedHit = cache.get(clip.id, clip, 400, 64, 140, 2, 48, 1.0, '#22d3ee');
    expect(shortenedHit).toBe(fullCanvas);
    expect(shortenedHit.width).toBe(1000);

    // Expanding beyond cached width (1000px -> 1400px) must miss so caller renders full 1400px 1:1
    const expandedMiss = cache.get(clip.id, clip, 1400, 64, 140, 2, 48, 1.0, '#22d3ee');
    expect(expandedMiss).toBeNull();

    // Fine zoom change (1.0 -> 1.1) must not collide on 0.25 zoom bucket
    const zoomMiss = cache.get(clip.id, clip, 400, 64, 140, 2, 48, 1.1, '#22d3ee');
    expect(zoomMiss).toBeNull();

    // Color change must invalidate cleanly
    const colorMiss = cache.get(clip.id, clip, 400, 64, 140, 2, 48, 1.0, '#f59e0b');
    expect(colorMiss).toBeNull();
  });
});
