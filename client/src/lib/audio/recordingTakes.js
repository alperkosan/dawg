import { nanoid } from 'nanoid';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { automationPlan } from '@/lib/automation/songAutomation';
import { tempoMapOf } from '@/lib/automation/tempoMap';
import { audioAssetManager } from './AudioAssetManager';
import { localAudioCache } from './LocalAudioCache';

export function recordingAnchor(transport, context, stream, options) {
    const state = useArrangementStore.getState();
    const track = state.arrangementTracks.find(t => t.id === options.trackId && !t.locked);
    if (!track) throw new Error('missingTrack');
    const playback = usePlaybackStore.getState();
    const song = playback.playbackMode === 'song';
    const moving = song && transport?.isPlaying;
    if (!song && playback.isPlaying) throw new Error('patternPlaying');
    const time = context.currentTime;
    const ppq = transport?.ppq || 96;
    const beat = moving ? transport.getExactCurrentTick(time) / ppq : song ? playback.currentStep / 4 : 0;
    const tempo = moving && transport.tempoMap
        ? transport.tempoMap
        : tempoMapOf(automationPlan(state.arrangementClips, state.arrangementTracks), playback.bpm);
    const input = stream.getAudioTracks()[0]?.getSettings?.().latency || 0;
    const output = moving ? (context.baseLatency || 0) + (context.outputLatency || 0) : 0;
    const correction = Math.max(-1, Math.min(1, (Number(options.correctionMs) || 0) / 1000));
    const loopStart = transport?.loopStartTick / ppq;
    const loopEnd = transport?.loopEndTick / ppq;
    const loop = moving && transport.loop && loopEnd > loopStart && beat >= loopStart;
    return {
        trackId: track.id, beat, moving, time, tempo, loop, loopStart, loopEnd,
        latency: input + output + correction
    };
}

/** One source, many non-destructive regions. Offsets stay in seconds, lengths in song beats. */
export function takeRegions(anchor, firstTime, duration, sampleRate) {
    const { moving, time, tempo, loop, loopStart, loopEnd, latency } = anchor;
    let beat = anchor.beat;
    const round = loop && tempo.secondsBetween(loopStart, loopEnd);
    if (loop && beat >= loopEnd) {
        beat = tempo.beatAfter(loopStart, tempo.secondsBetween(loopStart, beat) % round);
    }
    const shift = (moving ? firstTime - time : 0) - latency;
    const earliest = loop ? loopStart : 0;
    const lead = tempo.secondsBetween(earliest, beat) + shift;
    let offset = Math.max(0, -lead);
    let start = tempo.beatAfter(earliest, Math.max(0, loop ? lead % round : lead));
    const regions = [];
    const halfSample = 0.5 / sampleRate;
    while (offset < duration - halfSample) {
        const left = duration - offset;
        const untilWrap = loop ? tempo.secondsBetween(start, loopEnd) : Infinity;
        const full = loop && start === loopStart && left + halfSample >= untilWrap;
        const length = Math.min(left, untilWrap);
        if (!(length > 0)) throw new Error('emptyRecording');
        const end = left + halfSample >= untilWrap ? loopEnd : tempo.beatAfter(start, length);
        regions.push({ startTime: start, duration: end - start, sampleOffset: offset, full });
        offset += length;
        start = loopStart;
    }
    if (!regions.length) throw new Error('emptyRecording');
    return regions;
}

export async function storeRecording({ signal, anchor, firstTime, buffer, blob }) {
    const check = () => {
        if (signal.aborted) throw new Error('projectChanged');
        if (!useArrangementStore.getState().arrangementTracks.some(t => t.id === anchor.trackId && !t.locked)) {
            throw new Error('missingTrack');
        }
    };
    check();
    const regions = takeRegions(anchor, firstTime, buffer.duration, buffer.sampleRate);
    const assetId = 'recording-' + nanoid();
    const name = 'REC ' + new Date().toLocaleTimeString([], { hour12: false });
    const metadata = {
        recorded: true, addToInstruments: false, duration: buffer.duration,
        sampleRate: buffer.sampleRate, numberOfChannels: buffer.numberOfChannels,
        latency: anchor.latency, mimeType: blob.type
    };
    // Never insert a project reference to a recording that failed to persist.
    if (!await localAudioCache.saveAudioAsset(assetId, blob, { ...metadata, name })) throw new Error('cacheFailed');
    check();
    await audioAssetManager.addAsset({ id: assetId, name, buffer, type: 'audio', metadata });
    check();
    useProjectAudioStore.getState().addSample({
        id: assetId, assetId, name, type: 'recording', durationSeconds: buffer.duration,
        durationBeats: anchor.tempo.beatAfter(anchor.beat, buffer.duration) - anchor.beat, metadata
    });
    const clipId = useArrangementStore.getState().addRecordingTakes(anchor.trackId, assetId, name, regions);
    return { assetId, filename: name, clipId, takes: regions.length };
}
