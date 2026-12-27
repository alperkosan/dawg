/**
 * What only this window hears: the song as it arrives, as loud as it is now, and two bars of it over and over. Nothing of it
 * reaches the project or a file, and it ends with the window.
 */
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { usePlaybackStore } from '@/store/usePlaybackStore';

export class Listening {
  constructor(node) { this.node = node; this.playing = null; }

  /** { gain, trim }: both sides as loud as each other, see rules.js; null ends the comparison */
  compare(plain, even) { this.node?.port?.postMessage({ type: 'before', on: Boolean(plain && even), gain: even?.gain ?? 0, trim: even?.trim ?? 0 }); }

  /** Two bars again and again, from where they arrive at the Limiter. `sound`: { x: [left, right], rate }. `share`: how far into them */
  start(sound, share = 0) {
    this.stop();
    // A chain that was opened with the project is made of effects, one that was built by hand of bare nodes
    const { node } = this, context = node?.context, input = node?.inputNode || node;
    if (!context || !sound) return false;
    if (context.state === 'suspended') context.resume();
    const buffer = new AudioBuffer({ length: sound.x[0].length, numberOfChannels: 2, sampleRate: sound.rate }), source = context.createBufferSource(), gain = context.createGain();
    sound.x.forEach((side, i) => buffer.copyToChannel(side, i));
    source.buffer = buffer;
    source.loop = true;
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(1, context.currentTime + 0.01);
    source.connect(gain).connect(input);
    source.start(0, share * buffer.duration);
    this.playing = { source, gain, at: context.currentTime - share * buffer.duration, seconds: buffer.duration };
    return true;
  }

  /** Seconds into what is repeated, or null */
  get place() { const { playing, node } = this; return playing ? Math.max(0, node.context.currentTime - (node.context.outputLatency || 0) - playing.at) % playing.seconds : null; }

  stop() {
    if (!this.playing) return;
    const { source, gain } = this.playing, { context } = this.node, now = context.currentTime;
    this.playing = null;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + 0.03);
    source.stop(now + 0.05);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
  }

  end() { this.stop(); this.compare(false, null); }
}

/** Beat of the song or pattern that is heard now, wherever its tempo has gone; null while it stands. */
export function beatNow() {
  if (!usePlaybackStore.getState().isPlaying) return null;
  const step = AudioEngineGlobal.get()?.transport?.getCurrentStep?.();
  return Number.isFinite(step) ? step / 4 : null;
}

/** Plays from a beat, in the song or in its pattern */
export async function playFrom(line, beat) {
  const mode = line === 'song' ? 'song' : 'pattern', store = usePlaybackStore.getState();
  if (store.playbackMode !== mode) await store.setPlaybackMode(mode);
  await usePlaybackStore.getState().jumpToStep(beat * 4);
  if (!usePlaybackStore.getState().isPlaying) await usePlaybackStore.getState().togglePlayPause();
}
export async function pause() { if (usePlaybackStore.getState().isPlaying) await usePlaybackStore.getState().togglePlayPause(); }
