import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { joinPcm } from '@/lib/audio/PcmCapture';
import { AudioRecorder } from '@/lib/audio/AudioRecorder';
import { AudioProcessor } from '@/lib/audio/AudioProcessor';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler';
import { recordingAnchor, storeRecording, takeRegions } from '@/lib/audio/recordingTakes';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { localAudioCache } from '@/lib/audio/LocalAudioCache';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { TempoMap } from '@/lib/automation/tempoMap';
import { workspaceSignal, replaceWorkspace } from '@/lib/project/workspaceLifetime';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { AudioContextService } from '@/lib/services/AudioContextService';

function buffer(channels, length, rate) {
    const planes = Array.from({ length: channels }, () => new Float32Array(length));
    return {
        numberOfChannels: channels, sampleRate: rate, length, duration: length / rate,
        copyToChannel: (samples, index, offset) => planes[index].set(samples, offset),
        getChannelData: index => planes[index]
    };
}

const anchor = {
    trackId: 'mic', tempo: new TempoMap(120), beat: 0, time: 10, latency: 0,
    loop: true, loopStart: 0, loopEnd: 4, moving: true
};
const track = { id: 'mic', name: 'Mic' };
let cache;
beforeEach(() => {
    useArrangementStore.setState({
        arrangementClips: [], arrangementTracks: [track], history: { past: [], future: [], maxSize: 30 }
    });
    useProjectAudioStore.setState({ samples: [] });
    usePlaybackStore.setState({ playbackMode: 'song', currentStep: 0, bpm: 120, isPlaying: false });
    cache = vi.spyOn(localAudioCache, 'saveAudioAsset').mockResolvedValue(true);
});
afterEach(() => {
    replaceWorkspace();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('PCM capture', () => {
    it('runs the worklet, keeps stereo, skips paused blocks and flushes the last incomplete block', () => {
        let Processor;
        const messages = [];
        const context = {
            currentFrame: 24000,
            AudioWorkletProcessor: class { port = { postMessage: data => messages.push(data) }; },
            registerProcessor: (_, ctor) => { Processor = ctor; }
        };
        vm.runInNewContext(readFileSync('public/worklets/pcm-capture.js', 'utf8'), context);
        const recorder = new Processor();
        const send = data => recorder.port.onmessage({ data });
        for (let i = 0; i < 36; i++) {
            if (i === 7) send('pause');
            if (i === 9) send('resume');
            recorder.process([[new Float32Array(128).fill(i), new Float32Array(128).fill(-i)]]);
            context.currentFrame += 128;
        }
        send('stop');
        expect(messages.pop()).toEqual({ done: true });
        expect(messages.map(m => m.frames)).toEqual([4096, 256]);
        const result = joinPcm({ createBuffer: buffer, sampleRate: 48000 }, messages);
        expect(result.firstTime).toBe(0.5);
        expect(result.buffer.length).toBe(34 * 128);
        expect(result.buffer.getChannelData(0)[7 * 128]).toBe(9);
        expect(result.buffer.getChannelData(1).at(-1)).toBe(-35);
        expect(recorder.process([])).toBe(false);
    });

    it('uses the first captured frame and device latencies against the song clock', () => {
        const transport = { isPlaying: true, ppq: 96, tempoMap: anchor.tempo, getExactCurrentTick: () => 384 };
        const stream = { getAudioTracks: () => [{ getSettings: () => ({ latency: 0.01 }) }] };
        const snapshot = recordingAnchor(transport, { currentTime: 10, baseLatency: 0.02, outputLatency: 0.03 },
            stream, { trackId: 'mic', correctionMs: 5 });
        expect(snapshot.latency).toBeCloseTo(0.065);
        const [region] = takeRegions(snapshot, 10.015, 1.25, 48000);
        expect(region.startTime).toBeCloseTo(3.9);
        expect(region.duration).toBeCloseTo(2.5);
    });

    it('clips latency before zero without losing the source and follows changing tempo', () => {
        const tempo = new TempoMap(120, [{ beat: 2, bpm: 60 }]);
        const [region] = takeRegions({ ...anchor, moving: false, loop: false, tempo, latency: 0.025 }, 100, 2.025, 48000);
        expect(region).toMatchObject({ startTime: 0, sampleOffset: 0.025 });
        expect(region.duration).toBeCloseTo(3);
    });

    it('saves complete and partial passes as one undoable edit and restores the selected take', async () => {
        const audio = buffer(1, 216000, 48000);
        const result = await storeRecording({ signal: workspaceSignal(), anchor, firstTime: 10, buffer: audio, blob: new Blob(['wav']) });
        const state = useArrangementStore.getState();
        expect(cache).toHaveBeenCalledTimes(1);
        expect(result.takes).toBe(3);
        expect(state.arrangementClips.map(c => [c.startTime, c.duration, c.sampleOffset, c.muted]))
            .toEqual([[0, 4, 0, true], [0, 4, 2, false], [0, 1, 4, true]]);
        expect(new Set(state.arrangementClips.map(c => c.takeGroup)).size).toBe(1);
        expect(state.history.past).toHaveLength(1);
        state.selectRecordingTake(state.arrangementClips[0].id);
        const clips = ProjectSerializer.serializeArrangementClips(useArrangementStore.getState());
        expect(clips.map(c => c.muted)).toEqual([false, true, true]);
        state.undo();
        expect(useArrangementStore.getState().arrangementClips[1].muted).toBe(false);
        state.undo();
        expect(useArrangementStore.getState().arrangementClips).toEqual([]);
        ProjectSerializer.deserializeArrangement({ tracks: [track], clips });
        expect(useArrangementStore.getState().arrangementClips.map(c => c.takeGroup)).toEqual(clips.map(c => c.takeGroup));
        expect(useArrangementStore.getState().arrangementClips[0].muted).toBe(false);
    });

    it('reopens a saved project with empty caches and plays only the selected take from the WAV bytes', async () => {
        cache.mockRestore();
        // jsdom has no IndexedDB. Keep LocalAudioCache's actual write, read and
        // clone, substituting only the asynchronous database transaction.
        const disk = new Map();
        vi.spyOn(localAudioCache, '_openDB').mockResolvedValue({
            transaction() {
                const tx = { objectStore: () => ({
                    put(record) {
                        disk.set(record.assetId, record);
                        queueMicrotask(() => tx.oncomplete());
                    },
                    get(key) {
                        const request = { result: disk.get(key) };
                        queueMicrotask(() => request.onsuccess());
                        return request;
                    }
                }) };
                return tx;
            }
        });
        const audio = buffer(2, 96000, 48000);
        audio.getChannelData(0).set([0.25, -0.625, 0.375], 24001);
        audio.getChannelData(1)[24002] = 0.5;
        const blob = await new AudioProcessor().audioBufferToWav(audio, 32);
        expect(blob.type).toBe('audio/wav');
        if (!blob.arrayBuffer) blob.arrayBuffer = () => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(blob);
        });
        const { assetId } = await storeRecording({
            signal: workspaceSignal(), anchor: { ...anchor, loopEnd: 1 }, firstTime: 10, buffer: audio, blob
        });
        const state = useArrangementStore.getState();
        const chosen = state.arrangementClips[1];
        state.selectRecordingTake(chosen.id);
        const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
        expect(saved.audio_assets).toMatchObject([{
            id: assetId, assetId, type: 'recording', durationSeconds: 2, durationBeats: 4,
            metadata: { recorded: true, mimeType: 'audio/wav' }
        }]);
        // Defeat reuse of the source and any previously hydrated asset.
        audio.getChannelData(0).fill(0);
        audio.getChannelData(1).fill(0);
        audioAssetManager.clearAll();
        useProjectAudioStore.getState().clearAll();
        useArrangementStore.setState({ arrangementClips: [], arrangementTracks: [] });
        expect(audioAssetManager.isLoaded(assetId)).toBe(false);

        const decodeAudioData = vi.fn(async bytes => {
            const view = new DataView(bytes);
            const channels = view.getUint16(22, true);
            const result = buffer(channels, view.getUint32(40, true) / (4 * channels), view.getUint32(24, true));
            for (let i = 0; i < result.length; i++) {
                for (let c = 0; c < channels; c++) {
                    result.getChannelData(c)[i] = view.getFloat32(44 + 4 * (channels * i + c), true);
                }
            }
            return result;
        });
        const sources = [];
        const context = {
            currentTime: 0, sampleRate: 48000, decodeAudioData,
            createBufferSource: () => {
                const source = { start: vi.fn(), connect() {}, playbackRate: {} };
                sources.push(source);
                return source;
            },
            createGain: () => ({ gain: { setValueAtTime() {} }, connect() {} })
        };
        const previous = audioAssetManager.audioContext;
        audioAssetManager.setAudioContext(context);
        try {
            await ProjectSerializer.openInStudio(saved);
            expect(decodeAudioData).toHaveBeenCalledOnce();
            const wav = new DataView(decodeAudioData.mock.calls[0][0]);
            expect([wav.getUint16(20, true), wav.getUint16(22, true), wav.getUint16(34, true)]).toEqual([3, 2, 32]);
            expect(audioAssetManager.getAsset(assetId).metadata).toMatchObject({ recorded: true, isFrozen: false });
            expect(useProjectAudioStore.getState().samples[0].type).toBe('recording');
            const clips = useArrangementStore.getState().arrangementClips;
            expect(clips.map(c => c.takeGroup)).toEqual(Array(4).fill(chosen.takeGroup));
            expect(clips.map(c => c.sampleOffset)).toEqual([0, 0.5, 1, 1.5]);
            expect(clips.filter(c => !c.muted).map(c => c.id)).toEqual([chosen.id]);
            const transport = { bpm: 120, ticksPerStep: 24, loop: false, audioContext: context };
            const scheduler = Object.assign(Object.create(ContinuousScheduler.prototype), {
                transport, audioContext: context, scheduledEvents: new Map(),
                audioClipScheduler: new AudioClipScheduler(transport, { masterInsert: { input: {} } }),
                _getArrangementState: useArrangementStore.getState,
                _clipTime: (_, time) => time, _continuousTickToAudioTime: t => t / 192
            });
            scheduler._fillSongScheduleWindow(0, 96, true);
            expect(sources).toHaveLength(1);
            const source = sources[0];
            expect(source.start).toHaveBeenCalledWith(0, 0.5, 0.5);
            expect(source.buffer).not.toBe(audio);
            const frame = source.start.mock.calls[0][1] * source.buffer.sampleRate;
            expect([...source.buffer.getChannelData(0).slice(frame + 1, frame + 4)]).toEqual([0.25, -0.625, 0.375]);
            expect(source.buffer.getChannelData(1)[frame + 2]).toBe(0.5);
        } finally {
            audioAssetManager.setAudioContext(previous);
            audioAssetManager.clearAll();
        }
    });

    it('groups repeated recordings on the same track without muting ordinary audio', () => {
        const s = useArrangementStore.getState();
        s.addArrangementAudioClip('mic', 0, 'not-recorded', 2, 'untouched');
        const regions = [{ startTime: 0, duration: 2, sampleOffset: 0 }];
        s.addRecordingTakes('mic', 'first', 'first', regions);
        s.addRecordingTakes('mic', 'second', 'second', regions);
        const clips = useArrangementStore.getState().arrangementClips;
        expect(clips.map(c => c.muted)).toEqual([false, true, false]);
        expect(clips[1].takeGroup).toBe(clips[2].takeGroup);
    });

    it.each(['cacheFailed', 'projectChanged', 'missingTrack'])('avoids dangling references on %s', async problem => {
        cache.mockImplementation(async () => {
            if (problem === 'projectChanged') replaceWorkspace();
            if (problem === 'missingTrack') useArrangementStore.setState({ arrangementTracks: [] });
            return problem !== 'cacheFailed';
        });
        const add = vi.spyOn(audioAssetManager, 'addAsset');
        await expect(storeRecording({
            signal: workspaceSignal(), anchor, firstTime: 10, buffer: buffer(1, 30000, 48000), blob: new Blob(['wav'])
        })).rejects.toThrow(problem);
        expect(add).not.toHaveBeenCalled();
        expect(useArrangementStore.getState().arrangementClips).toEqual([]);
        expect(useProjectAudioStore.getState().samples).toEqual([]);
    });
});

describe('recording lifecycle', () => {
    function mockRecorder() {
        const input = { stop: vi.fn(), getSettings: () => ({}), addEventListener: vi.fn() };
        const stream = { getTracks: () => [input], getAudioTracks: () => [input] };
        const request = vi.fn(async () => stream);
        vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: request } });
        const node = () => ({ gain: {}, connect() {}, disconnect() {} });
        const context = {
            currentTime: 10, sampleRate: 48000, createGain: node, createAnalyser: node,
            createBuffer: buffer, createMediaStreamSource: node
        };
        vi.spyOn(AudioContextService, 'getAudioContext').mockReturnValue(context);
        vi.spyOn(AudioContextService, 'getAudioEngine').mockReturnValue({ transport: { isPlaying: false } });
        const recorder = new AudioRecorder();
        recorder.selectDevice('input');
        return { recorder, input, request, context };
    }

    it('records PCM through a node and persists a WAV before placing the clip', async () => {
        const { recorder, input, request, context } = mockRecorder();
        context.audioWorklet = { addModule: vi.fn() };
        vi.stubGlobal('AudioWorkletNode', class {
            port = { close() {}, postMessage: data => {
                if (data === 'stop') {
                    this.port.onmessage({ data: { frames: 300, channels: [new Float32Array(300)], start: 480000 } });
                    this.port.onmessage({ data: { done: true } });
                }
            } };
            connect() {}
            disconnect() {}
        });
        expect(await recorder.startRecording({ trackId: 'mic' })).toBe(true);
        expect(request.mock.calls[0][0].audio).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
        expect(await recorder.stopRecording()).toBe(true);
        expect(input.stop).toHaveBeenCalled();
        expect(cache.mock.calls[0][1].type).toBe('audio/wav');
        expect(useArrangementStore.getState().arrangementClips).toHaveLength(1);
        recorder.dispose();
    });

    it('opens only MediaRecorder when the worklet module is refused, then stores the decoded take', async () => {
        const { recorder, context, input } = mockRecorder();
        context.audioWorklet = { addModule: vi.fn().mockRejectedValue(new Error('Worklet disabled')) };
        const worklet = vi.fn();
        vi.stubGlobal('AudioWorkletNode', worklet);
        const start = vi.fn();
        vi.stubGlobal('MediaRecorder', class {
            static isTypeSupported = type => type === 'audio/webm';
            start = start;
            stop() {
                this.ondataavailable({ data: new Blob(['encoded']) });
                this.onstop();
            }
        });
        const decode = vi.spyOn(recorder, 'blobToAudioBuffer').mockResolvedValue(buffer(1, 24000, 48000));
        const stopped = new Promise(resolve => recorder.on('recordingStopped', resolve));
        expect(await recorder.startRecording({ trackId: 'mic' })).toBe(true);
        expect(recorder.getState().mimeType).toBe('audio/webm');
        expect(context.audioWorklet.addModule).toHaveBeenCalledOnce();
        expect(worklet).not.toHaveBeenCalled();
        expect(start).toHaveBeenCalledOnce();
        await recorder.stopRecording();
        expect((await stopped).takes).toBe(1);
        expect(decode).toHaveBeenCalledOnce();
        expect(input.stop).toHaveBeenCalledOnce();
        expect(cache).toHaveBeenCalledOnce();
        expect(useArrangementStore.getState().arrangementClips).toHaveLength(1);
        recorder.dispose();
    });

    it('falls back to MediaRecorder and ignores late callbacks after changing projects', async () => {
        const { recorder, input } = mockRecorder();
        vi.stubGlobal('MediaRecorder', class { start() {} stop() {} });
        expect(await recorder.startRecording({ trackId: 'mic' })).toBe(true);
        const fallback = recorder.state.mediaRecorder;
        await recorder.stopRecording();
        replaceWorkspace();
        fallback.onstop();
        expect(input.stop).toHaveBeenCalled();
        expect(cache).not.toHaveBeenCalled();
        expect(useArrangementStore.getState().arrangementClips).toEqual([]);
        recorder.dispose();
    });
});
