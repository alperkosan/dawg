/** One take of a voice: counts in, records, and knows at which step of the pattern every moment was sung. */
import { createPcmCapture } from '@/lib/audio/PcmCapture';
import { speakers } from '@/lib/audio/speakers';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { trackPitch } from '@/lib/listening/melody';

const BEATS = 4;
const LONGEST = 90; // seconds
const EARLY = 0.12; // somebody who cannot wait for beat one still means it

function click(context, at, strong) {
  const tone = context.createOscillator(), gain = context.createGain();
  tone.frequency.value = strong ? 1200 : 1000;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(strong ? 0.4 : 0.25, at + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  tone.connect(gain).connect(speakers(context));
  tone.onended = () => gain.disconnect();
  tone.start(at); tone.stop(at + 0.06);
  return tone;
}

export const micError = (error) => ({ NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'noMic', OverconstrainedError: 'noMic', NotReadableError: 'busy' }[error?.name] || 'failed');

/** Pitches that were sung at a moment, for the line that follows the voice. */
function liveTrace(rate, clock, onPitch) {
  const keep = Math.round(0.2 * rate);
  let tail = new Float32Array(0);
  return ({ channels: [x], frames, start }) => {
    const joined = new Float32Array(Math.min(keep, tail.length + frames));
    const fresh = x.subarray(0, frames), old = joined.length - Math.min(frames, joined.length);
    joined.set(tail.subarray(tail.length - old)); joined.set(fresh.subarray(Math.max(0, frames - joined.length)), old);
    tail = joined;
    const { step, pitch, level } = trackPitch(joined, rate), begins = (start + frames - joined.length) / rate, points = [];
    for (let i = 0; i < pitch.length; i++) points.push({ at: clock(begins + i * step), pitch: level[i] > -52 ? pitch[i] : NaN });
    onPitch(points, Math.max(...level));
  };
}

/**
 * @param {{ bpm: number, startStep: number, beat: boolean, onPitch: Function, onEnd: () => void, onError: (kind: string) => void }} options
 *   `beat`: the pattern plays along from its beginning, round and round; the voice goes on over it
 */
export async function startTake({ bpm, startStep, beat, onPitch, onEnd, onError }) {
  const context = AudioContextService.getAudioContext();
  if (!context || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No microphone here'), { name: 'NotFoundError' });
  if (context.state === 'suspended') await context.resume();
  if (usePlaybackStore.getState().isPlaying) await usePlaybackStore.getState().handleStop();
  // A phone call's clean-up bends the pitch and swallows soft beginnings
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  let source, capture, over = false;
  const timers = [], clicks = [], beatSeconds = 60 / bpm, later = (run, at) => timers.push(setTimeout(run, Math.max(0, (at - context.currentTime) * 1000)));
  const close = () => {
    over = true;
    timers.forEach(clearTimeout);
    clicks.forEach((tone) => { try { tone.stop(); } catch { /* it has sounded */ } });
    source?.disconnect(); capture?.dispose();
    stream.getTracks().forEach((track) => track.stop());
    if (beat && usePlaybackStore.getState().isPlaying) usePlaybackStore.getState().handleStop();
  };
  try {
    const input = stream.getAudioTracks()[0]?.getSettings?.().latency || 0;
    const late = input + (context.baseLatency || 0) + (context.outputLatency || 0); // heard late, and recorded late
    let first = context.currentTime + 0.2, zero = first + BEATS * beatSeconds;
    const clock = (time) => time - zero - late; // context time of a sample -> seconds after beat one, as the singer heard it
    capture = await createPcmCapture(context, () => { if (!over) { close(); onError('failed'); } }, liveTrace(context.sampleRate, (time) => clock(time), onPitch));
    if (!capture) throw new Error('No audio worklet');
    source = context.createMediaStreamSource(stream);
    capture.start(source);
    stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (!over) onEnd(); }, { once: true });
    first = Math.max(first, context.currentTime + 0.08); zero = first + BEATS * beatSeconds;
    for (let i = 0; i < BEATS; i++) clicks.push(click(context, first + i * beatSeconds, i === 0));
    if (beat) {
      const engine = AudioContextService.getAudioEngine(), lead = engine?.playbackFacade?.getPlaybackService?.()?.getStartDelay?.() || 0;
      later(async () => {
        const playback = usePlaybackStore.getState();
        if (playback.playbackMode === 'song') await playback.setPlaybackMode('pattern');
        await playback.handleStop({ rewind: true });
        if (over) return;
        await usePlaybackStore.getState().togglePlayPause();
      }, zero - lead - 0.02);
      later(() => { // where the song really is, not where it was asked to be
        const now = context.currentTime, ticks = engine?.transport?.isPlaying ? engine.transport.getExactCurrentTick(now) : NaN;
        if (Number.isFinite(ticks)) zero = now - (ticks / (engine.transport.ppq || 96)) * beatSeconds;
      }, zero + 0.4);
    }
    later(() => { if (!over) onEnd(); }, zero + LONGEST);
    return {
      startStep: beat ? 0 : startStep, bpm, beats: BEATS,
      /** Seconds after beat one; below 0 while it counts in */
      now: () => context.currentTime - zero,
      cancel: close,
      async finish() {
        over = true;
        try {
          const { buffer, firstTime } = await capture.stop(), { sampleRate } = buffer;
          const cut = clamp(Math.round((-EARLY - clock(firstTime)) * sampleRate), 0, buffer.length);
          // Only the voice: what came before beat one is the count-in, heard by the microphone too
          return { samples: buffer.getChannelData(0).slice(cut), rate: sampleRate, from: clock(firstTime) + cut / sampleRate };
        } finally { close(); }
      },
    };
  } catch (error) { close(); throw error; }
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
