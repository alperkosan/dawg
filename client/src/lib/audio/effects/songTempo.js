/**
 * Keeps beat-based effects on the song: tempo and position, whether or not their window is open,
 * live and in offline renders.
 *
 * Processors with a `bpm` parameter get the song tempo unless `tempoSync` is off.
 * Processors that care about bar lines handle { type: 'sync', beats, time }: the song is at `beats`
 * at audio context time `time`.
 */
let transport = null;
const live = new Set(); // WeakRefs to WorkletEffects with a tempo
const renders = new WeakMap(); // offline context -> { bpm, beats }

const isOffline = (context) => typeof OfflineAudioContext !== 'undefined' && context instanceof OfflineAudioContext;

/** An offline render starts at `beats` in the song */
export function setRenderPosition(context, bpm, beats = 0) {
  renders.set(context, { bpm, beats });
}

export function songTiming(context) {
  if (isOffline(context)) {
    const render = renders.get(context);
    return { bpm: render?.bpm ?? transport?.bpm ?? null, sync: { beats: render?.beats ?? 0, time: 0 } };
  }
  const playing = transport?.isPlaying && transport._playbackStartTime !== undefined;
  return {
    bpm: transport?.bpm ?? null,
    sync: playing ? { beats: transport._playbackStartTick / transport.ppq, time: transport._playbackStartTime } : null
  };
}

const setTempo = (effect, bpm, synced) => {
  const param = effect.workletNode?.parameters?.get('bpm');
  if (param && bpm && synced) param.setValueAtTime(Math.min(param.maxValue, Math.max(param.minValue, bpm)), effect.context.currentTime);
};

/** The tempo an effect with these settings runs at: the song's, or its own when tempoSync is off */
export function tempoFor(context, settings) {
  const own = settings?.bpm;
  return (settings?.tempoSync ?? 1) > 0.5 ? songTiming(context).bpm ?? own : own;
}

/** Called for every new effect, after its settings are in place */
export function joinSong(effect, settings) {
  const parameters = effect.workletNode?.parameters;
  if (!parameters?.get('bpm')) return;
  const own = settings?.tempoSync ?? parameters.get('tempoSync')?.defaultValue ?? 1;
  setTempo(effect, songTiming(effect.context).bpm, own > 0.5);
  if (!isOffline(effect.context)) live.add(new globalThis.WeakRef(effect));
}

export function leaveSong(effect) {
  for (const ref of live) if (ref.deref() === effect) live.delete(ref);
}

/** Tell every running effect where the song is */
export function syncEffects() {
  for (const ref of live) {
    const effect = ref.deref();
    if (!effect?.workletNode) {
      live.delete(ref);
      continue;
    }
    const { bpm, sync } = songTiming(effect.context);
    setTempo(effect, bpm, (effect.workletNode.parameters.get('tempoSync')?.value ?? 1) > 0.5);
    if (sync) effect.workletNode.port.postMessage({ type: 'sync', ...sync });
  }
}

export function followTransport(next) {
  transport = next;
  for (const event of ['start', 'position', 'loop']) next.on(event, syncEffects);
  next.on('bpm', () => {
    syncEffects();
    setTimeout(syncEffects, 60); // once more when the processors have taken the new tempo
  });
}
