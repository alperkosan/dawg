import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AudioProcessor } from '@/lib/audio/AudioProcessor.js';
import { calculatePatternLoopLength, calculateArrangementLoopLength } from '@/lib/utils/patternUtils.js';
import { pianoRollUtils } from '@/lib/utils/pianoRollUtils.js';
import { getPreset } from '@/lib/audio/synth/presets.js';
import { getZenithPreset } from '@/lib/audio/synth/zenithPresets.js';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory.js';
import ShortcutManager from '@/lib/core/ShortcutManager.js';
import { useArrangementStore } from '@/store/useArrangementStore.js';
import { MixerService } from '@/lib/core/services/MixerService.js';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler.js';
import { PlaybackService } from '@/lib/core/services/PlaybackService.js';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler.js';

describe('Music Production Bug Fixes Regression Suite', () => {
    describe('AudioProcessor WAV encoding (16/24/32-bit)', () => {
        const makeMockBuffer = (samples: number[], sampleRate = 48000) => ({
            numberOfChannels: 2,
            length: samples.length,
            sampleRate,
            getChannelData: () => new Float32Array(samples)
        });

        const readBlobAsArrayBuffer = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(blob);
        });

        it('encodes 24-bit WAV with non-zero PCM audio data (no silence bug)', async () => {
            const processor = new AudioProcessor();
            const buf = makeMockBuffer([0.5, -0.5, 0.25, -0.25]);
            const blob = await processor.audioBufferToWav(buf as any, 24);
            const ab = await readBlobAsArrayBuffer(blob);
            const view = new DataView(ab);

            // Format tag = 1 (PCM), bitDepth = 24
            expect(view.getUint16(20, true)).toBe(1);
            expect(view.getUint16(34, true)).toBe(24);
            // Data bytes after 44-byte header must be non-zero
            const dataBytes = new Uint8Array(ab, 44);
            const hasNonZero = dataBytes.some((b) => b !== 0);
            expect(hasNonZero).toBe(true);
        });

        it('encodes 32-bit WAV with IEEE Float format tag 3', async () => {
            const processor = new AudioProcessor();
            const buf = makeMockBuffer([0.5, -0.5]);
            const blob = await processor.audioBufferToWav(buf as any, 32);
            const ab = await readBlobAsArrayBuffer(blob);
            const view = new DataView(ab);

            expect(view.getUint16(20, true)).toBe(3); // IEEE Float
            expect(view.getUint16(34, true)).toBe(32);
            expect(view.getFloat32(44, true)).toBeCloseTo(0.5, 5);
        });
    });

    describe('Pattern & Arrangement loop length calculations', () => {
        it('goes by the notes, not by a length that was set, and supports >256 steps', () => {
            const emptyCustom = { id: 'p1', length: 128, data: {} };
            expect(calculatePatternLoopLength(emptyCustom)).toBe(16);

            const longPattern = {
                id: 'p2',
                length: 640,
                data: {
                    'kick-1': [{ time: 280, length: 1, pitch: 'C5' }]
                }
            };
            expect(calculatePatternLoopLength(longPattern)).toBe(288);
        });

        it('converts Arrangement V2 clips in beats to steps (*4) instead of bars (*16)', () => {
            const clips = [{ startTime: 0, duration: 16 }]; // 16 beats = 4 bars = 64 steps
            expect(calculateArrangementLoopLength(clips, 'beats')).toBe(64);
            expect(calculateArrangementLoopLength(clips, 'bars')).toBe(256);
        });
    });

    describe('Piano Roll utilities', () => {
        it('parses negative octave MIDI notes correctly (C-1..B-1)', () => {
            expect(pianoRollUtils.pitchToMidi('C-1')).toBe(0);
            expect(pianoRollUtils.pitchToMidi('B-1')).toBe(11);
            expect(pianoRollUtils.pitchToMidi('C4')).toBe(60);
            expect(pianoRollUtils.pitchToMidi('A4')).toBe(69);
        });
    });

    describe('Synth preset deep-cloning', () => {
        it('returns cloned VASynth and Zenith presets so edits do not mutate globals', () => {
            const p1 = getPreset('Init Saw');
            const p2 = getPreset('Init Saw');
            if (p1 && p2) {
                p1.masterVolume = 0.12345;
                expect(p2.masterVolume).not.toBe(0.12345);
            }

            const z1 = getZenithPreset('Deep Sub Bass');
            const z2 = getZenithPreset('Deep Sub Bass');
            if (z1 && z2) {
                z1.masterVolume = 0.12345;
                expect(z2.masterVolume).not.toBe(0.12345);
            }
        });
    });

    describe('EffectFactory unified registry lookup & worklet configs', () => {
        it('resolves all 6 previously missing worklet effects and includes them in boot configs', () => {
            const missingPreviously = ['ott', 'transient-designer', 'half-time', 'rhythm-fx', 'maximizer', 'imager'];
            for (const type of missingPreviously) {
                expect(EffectFactory._findInRegistry(type)).not.toBeNull();
            }
            const configs = EffectFactory.getWorkletConfigs();
            const names = new Set(configs.map((c: any) => c.name));
            expect(names.has('multiband-compressor-processor')).toBe(true); // OTT
            expect(names.has('transient-designer-processor')).toBe(true);
            expect(names.has('halftime-processor')).toBe(true);
            expect(names.has('rhythm-fx-processor')).toBe(true);
            expect(names.has('maximizer-processor')).toBe(true);
            expect(names.has('imager-processor')).toBe(true);
        });
    });

    describe('ShortcutManager safety', () => {
        it('does not throw when event target is document/window (non-Element)', () => {
            expect(() => {
                ShortcutManager.handleKeyDown({ target: document, key: 'a' });
                ShortcutManager.handleKeyUp({ target: window, key: 'a' });
            }).not.toThrow();
        });
    });

    describe('Arrangement Store track creation & pattern duplication', () => {
        beforeEach(() => {
            useArrangementStore.setState({
                patterns: {
                    'pattern-1': { id: 'pattern-1', name: 'Pattern 1', length: 32, data: { 'kick-1': [{ id: 'n1', time: 0, pitch: 'C5' }] }, settings: {} }
                },
                patternOrder: ['pattern-1'],
                activePatternId: 'pattern-1',
                nextPatternNumber: 1,
                arrangementTracks: [],
                arrangementClips: []
            });
        });

        it('adds an arrangement track without ReferenceError: trackColor', async () => {
            const id = await useArrangementStore.getState().addArrangementTrack('Lead Track');
            expect(typeof id).toBe('string');
            expect(useArrangementStore.getState().arrangementTracks.length).toBe(1);
        });

        it('duplicates pattern safely without colliding with existing pattern-1 and preserves length', () => {
            const newId = useArrangementStore.getState().duplicatePattern('pattern-1');
            expect(newId).toBe('pattern-2');
            const copy = useArrangementStore.getState().patterns[newId!];
            expect(copy.settings.length).toBe(32);
            expect(useArrangementStore.getState().patterns['pattern-1']).toBeDefined();
        });
    });

    describe('Live 30s observation bug fixes (routing, timing, loop boundary, pattern length)', () => {
        it('MixerService.routeInstrumentToInsert is idempotent and never disconnects audio on repeat route', () => {
            const outputNode = { connect: vi.fn(), disconnect: vi.fn() };
            const insertInput = {};
            const instrumentsSet = new Set<string>();
            const instrumentOutputs = new Map<string, any>();
            const mockInsert = {
                input: insertInput,
                instruments: instrumentsSet,
                _instrumentOutputs: instrumentOutputs,
                connectInstrument(id: string, node: any) {
                    if (this.instruments.has(id) && this._instrumentOutputs.get(id) === node) return true;
                    node.connect(this.input);
                    this.instruments.add(id);
                    this._instrumentOutputs.set(id, node);
                    return true;
                }
            };
            const mockEngine = {
                instruments: new Map([['kick-1', { output: outputNode }]])
            };
            const mixerService = new MixerService(mockEngine as any);
            mixerService.mixerInserts.set('track-1', mockInsert as any);

            expect(mixerService.routeInstrumentToInsert('kick-1', 'track-1')).toBe(true);
            expect(outputNode.connect).toHaveBeenCalledTimes(1);
            expect(outputNode.disconnect).toHaveBeenCalledTimes(1);

            // Second identical route (as triggered by EngineStateSyncService) must NOT disconnect!
            expect(mixerService.routeInstrumentToInsert('kick-1', 'track-1')).toBe(true);
            expect(outputNode.disconnect).toHaveBeenCalledTimes(1);
            expect(outputNode.connect).toHaveBeenCalledTimes(1);
        });

        it('ContinuousScheduler schedules next loop Beat 1 ahead of boundary with sample-accurate timestamps', () => {
            const scheduled: Array<{ id: string; time: number }> = [];
            const mockAudioContext = { currentTime: 9.95 }; // 50ms before exact loop end at 10.00s
            const mockTransport = {
                isPlaying: true,
                bpm: 120,
                ppq: 96,
                ticksPerStep: 24,
                loop: true,
                loopStartTick: 0,
                loopEndTick: 1536, // 64 steps = 8.0s @ 120 BPM
                loopEpoch: 0,
                _playbackStartTime: 2.0, // Loop 0 started at 2.0s, ends at 10.0s
                _playbackStartTick: 0,
                currentTick: 1526.4,
                getExactCurrentTick(t: number) {
                    return this._playbackStartTick + Math.max(0, t - this._playbackStartTime) * ((this.bpm / 60) * this.ppq);
                },
                tickToAudioTime(targetTick: number, epochOffset = 0) {
                    const tps = (this.bpm / 60) * this.ppq;
                    const loopLen = this.loopEndTick - this.loopStartTick;
                    return this._playbackStartTime + ((targetTick - this._playbackStartTick) + epochOffset * loopLen) / tps;
                }
            };
            const mockPatternStore = {
                activePatternId: 'pattern-1',
                patterns: {
                    'pattern-1': {
                        id: 'pattern-1',
                        length: 64,
                        data: {
                            'kick-1': [{ id: 'k0', time: 0, pitch: 'C4', velocity: 100, length: 1 }]
                        }
                    }
                }
            };
            const mockSchedulerService = {
                scheduledEvents: new Map(),
                scheduledNotes: new Map(),
                stats: { eventsCancelled: 0 },
                cancelAll: vi.fn(),
                scheduleNote(instId: string, note: any, time: number) {
                    scheduled.push({ id: `${instId}_${note.id}`, time });
                }
            };

            const cs = new ContinuousScheduler(mockTransport, mockPatternStore, mockAudioContext as AudioContext, {}, mockSchedulerService);
            cs.isRunning = true;
            cs.lastScheduledTick = 1520;
            cs.tick();

            // Must schedule Loop 1 Beat 1 at exact 10.000s (+50ms lead time, NOT clipped at loopEndTick!)
            expect(scheduled.length).toBe(1);
            expect(scheduled[0].time).toBeCloseTo(10.0, 5);
        });

        it('PlaybackService._getPatternLength reads real pattern length instead of hardcoding 64', () => {
            useArrangementStore.setState({
                patterns: {
                    'pattern-1': { id: 'pattern-1', name: '2-Bar Groove', length: 32, data: { 'kick-1': [{ id: 'n1', time: 20, pitch: 'C4' }] }, settings: {} }
                },
                activePatternId: 'pattern-1'
            });
            (window as any).__stores = { ...(window as any).__stores, useArrangementStore };

            const ps = new PlaybackService({ audioContext: { currentTime: 0 }, transport: { ticksPerStep: 24, loopEndTick: 768 } } as any);
            expect(ps['_getPatternLength']()).toBe(32);
        });

        it('ContinuousScheduler.handleSeek schedules a note sitting directly on the sought step (e.g. Beat 3 / Step 8) even if audioTime advanced slightly', () => {
            const scheduled: Array<{ id: string; time: number }> = [];
            const mockTick = vi.fn();
            const mockAudioContext = { currentTime: 5.012 }; // 12ms past seek anchor!
            const mockTransport = {
                isPlaying: true,
                bpm: 120,
                ppq: 96,
                ticksPerStep: 24,
                loop: true,
                loopStartTick: 0,
                loopEndTick: 1536,
                loopEpoch: 0,
                currentTick: 192, // Step 8 = Beat 3
                _playbackStartTime: 5.000,
                _playbackStartTick: 192,
                getExactCurrentTick(t: number) {
                    // 12ms at 120 BPM (192 ticks/sec) => 192 + 2.304 = 194.304 (> 192!)
                    return 192 + Math.max(0, t - 5.000) * 192;
                },
                tickToAudioTime(targetTick: number, epochOffset = 0) {
                    return 5.000 + ((targetTick - 192) + epochOffset * 1536) / 192;
                }
            };
            const mockPatternStore = {
                activePatternId: 'pattern-1',
                patterns: {
                    'pattern-1': {
                        id: 'pattern-1',
                        length: 64,
                        data: {
                            'kick-1': [{ id: 'k8', time: 8, pitch: 'C4', velocity: 100, length: 1 }]
                        }
                    }
                }
            };
            const mockSchedulerService = {
                scheduledEvents: new Map(),
                scheduledNotes: new Map(),
                stats: { eventsCancelled: 0 },
                cancelAll: vi.fn(),
                _tick: mockTick,
                scheduleNote(instId: string, note: any, time: number) {
                    scheduled.push({ id: `${instId}_${note.id}`, time });
                }
            };

            const cs = new ContinuousScheduler(mockTransport, mockPatternStore, mockAudioContext as AudioContext, {}, mockSchedulerService);
            cs.isRunning = true;
            cs.handleSeek(8, 'jumpToStep');

            // Must immediately schedule & trigger the Kick on Step 8 without needing to click Step 7!
            expect(scheduled.length).toBe(1);
            expect(scheduled[0].id).toBe('kick-1_k8');
            expect(scheduled[0].time).toBeGreaterThanOrEqual(mockAudioContext.currentTime);
            expect(mockTick).toHaveBeenCalledTimes(1);
        });
    });

    describe('Pro Arrangement V2 & Song Mode Engine Upgrades', () => {
        it('AudioClipScheduler converts clip.gain from dB to linear (0 dB = unity 1.0, not silence)', () => {
            const gainCalls: Array<{ fn: string; value: number }> = [];
            const mockGainNode = {
                gain: {
                    value: 1,
                    setValueAtTime: (value: number) => gainCalls.push({ fn: 'setValueAtTime', value }),
                    linearRampToValueAtTime: (value: number) => gainCalls.push({ fn: 'linearRampToValueAtTime', value })
                },
                connect: vi.fn(),
                disconnect: vi.fn()
            };
            const mockSource = {
                buffer: null,
                playbackRate: { value: 1 },
                connect: vi.fn(),
                disconnect: vi.fn(),
                start: vi.fn(),
                stop: vi.fn(),
                onended: null
            };
            const mockAudioContext = {
                currentTime: 1.0,
                createBufferSource: () => mockSource,
                createGain: () => mockGainNode
            };
            const mockTransport = {
                bpm: 120,
                currentTick: 0,
                audioContext: mockAudioContext,
                ticksToSteps: (t: number) => t / 24,
                stepsToSeconds: (s: number) => s * (60 / 120 / 4),
                scheduleEvent: (t: number, cb: (scheduledTime: number) => void) => cb(t)
            };
            const mockEngine = {
                audioContext: mockAudioContext,
                masterMixer: { input: { connect: vi.fn() } },
                masterBus: { connect: vi.fn() },
                mixerChannels: new Map(),
                instruments: new Map(),
                transport: mockTransport
            };

            const scheduler = new AudioClipScheduler(mockTransport as any, mockEngine as any);
            const dummyBuffer = { duration: 4.0, sampleRate: 48000, numberOfChannels: 2 };

            // Case 1: 0 dB default clip must schedule unity linear gain = 1.0 (NOT 0 silence!)
            const ok1 = scheduler.scheduleAudioClip(
                { id: 'c0', trackId: 't1', startTime: 0, duration: 4, gain: 0, fadeIn: 0, fadeOut: 0, audioBuffer: dummyBuffer },
                1.0
            );
            expect(ok1).toBe(true);
            expect(gainCalls[0]?.value).toBeCloseTo(1.0, 5);

            // Case 2: -6 dB clip must schedule ~0.5012 linear gain
            gainCalls.length = 0;
            const ok2 = scheduler.scheduleAudioClip(
                { id: 'c6', trackId: 't1', startTime: 0, duration: 4, gain: -6, fadeIn: 0, fadeOut: 0, audioBuffer: dummyBuffer },
                1.0
            );
            expect(ok2).toBe(true);
            expect(gainCalls[0]?.value).toBeCloseTo(Math.pow(10, -6 / 20), 4);
        });

        it('ContinuousScheduler calls audioClipScheduler.stopAll() on seek and uses step-based patternOffset on split clips', () => {
            const scheduled: Array<{ id: string; time: number }> = [];
            const mockAudioContext = { currentTime: 2.0 };
            const mockTransport = {
                isPlaying: true,
                bpm: 120,
                ppq: 96,
                ticksPerStep: 24,
                loop: true,
                loopStartTick: 0,
                loopEndTick: 3072,
                loopEpoch: 0,
                currentTick: 0,
                _playbackStartTime: 2.0,
                _playbackStartTick: 0,
                getExactCurrentTick: () => 0,
                tickToAudioTime: (targetTick: number) => 2.0 + targetTick / 192
            };
            const mockPatternStore = {
                activePatternId: 'pat-1',
                patterns: {
                    'pat-1': {
                        id: 'pat-1',
                        length: 16, // 4 beats = 16 steps
                        data: {
                            // Note at step 8 (beat 2 inside pattern)
                            'kick-1': [{ id: 'k8', time: 8, pitch: 'C4', velocity: 100, length: 1 }]
                        }
                    }
                }
            };
            const mockSchedulerService = {
                scheduledEvents: new Map(),
                scheduledNotes: new Map(),
                stats: { eventsCancelled: 0 },
                cancelAll: vi.fn(),
                _tick: vi.fn(),
                scheduleNote(instId: string, note: any, time: number) {
                    scheduled.push({ id: `${instId}_${note.id}`, time });
                }
            };

            useArrangementStore.setState({
                arrangementTracks: [{ id: 't1', name: 'Track 1', muted: false, solo: false, locked: false, collapsed: false, height: 80 }],
                arrangementClips: [
                    {
                        id: 'split-right',
                        type: 'pattern',
                        trackId: 't1',
                        patternId: 'pat-1',
                        startTime: 0,
                        duration: 2,
                        patternOffset: 8,
                        muted: false
                    }
                ],
                patterns: mockPatternStore.patterns
            });
            (window as any).__stores = { ...(window as any).__stores, useArrangementStore };

            const cs = new ContinuousScheduler(mockTransport, mockPatternStore, mockAudioContext as AudioContext, {}, mockSchedulerService);
            cs.playbackService = { playbackMode: 'song' };
            const stopAllSpy = vi.spyOn(cs.audioClipScheduler, 'stopAll');
            cs.isRunning = true;

            // handleSeek must call stopAll() (not missing stopAllAudioClips)
            cs.handleSeek(0, 'jumpToStep');
            expect(stopAllSpy).toHaveBeenCalledTimes(1);

            // Note at pattern step 8 minus patternOffset 8 steps => must fire at song beat 0 (t = 2.0s)!
            expect(scheduled.length).toBe(1);
            expect(scheduled[0].id).toBe('kick-1_split-right_k8');
            expect(scheduled[0].time).toBeCloseTo(2.0, 4);
        });

        it('useArrangementStore supports real snapshot undo/redo, clip mute toggle, and Make Unique', () => {
            useArrangementStore.setState({
                arrangementTracks: [{ id: 'track-1', name: 'Track 1', color: '#8b5cf6', muted: false, solo: false, locked: false, collapsed: false, height: 80 }],
                arrangementClips: [],
                selectedClipIds: [],
                arrangementMarkers: [],
                arrangementLoopRegions: [],
                patterns: {
                    'pat-1': {
                        id: 'pat-1',
                        name: 'Beat A',
                        length: 16,
                        data: { 'kick-1': [{ id: 'n1', time: 0, pitch: 'C4', velocity: 100 }] },
                        settings: { length: 16 }
                    }
                },
                patternOrder: ['pat-1'],
                activePatternId: 'pat-1',
                history: { past: [], future: [] }
            });

            const store = useArrangementStore.getState();
            const clipId = store.addArrangementPatternClip('track-1', 0, 'pat-1', 4, 'default', 'Beat A');
            expect(useArrangementStore.getState().arrangementClips.length).toBe(1);
            expect(useArrangementStore.getState().history.past.length).toBeGreaterThan(0);

            // Toggle mute
            useArrangementStore.getState().toggleArrangementClipsMute([clipId]);
            expect(useArrangementStore.getState().arrangementClips[0].muted).toBe(true);

            // Undo mute -> muted false
            useArrangementStore.getState().undo();
            expect(useArrangementStore.getState().arrangementClips[0].muted).toBe(false);

            // Redo mute -> muted true
            useArrangementStore.getState().redo();
            expect(useArrangementStore.getState().arrangementClips[0].muted).toBe(true);

            // Make Unique creates a separate cloned pattern & rebinds clip
            const newPatId = useArrangementStore.getState().makeArrangementClipUnique(clipId);
            expect(newPatId).toBeTruthy();
            expect(newPatId).not.toBe('pat-1');
            const updatedState = useArrangementStore.getState();
            expect(updatedState.arrangementClips[0].patternId).toBe(newPatId);
            expect(updatedState.patterns[newPatId].data['kick-1'][0].pitch).toBe('C4');
            // Mutating the unique copy must not affect original pattern
            updatedState.patterns[newPatId].data['kick-1'][0].pitch = 'D4';
            expect(updatedState.patterns['pat-1'].data['kick-1'][0].pitch).toBe('C4');
        });
    });
});
