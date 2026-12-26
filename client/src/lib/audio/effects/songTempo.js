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
const downstream = new WeakMap();
const wraps = new WeakMap();
const listeners = new Set();

/** The same clock and route offset as beat-synced effects, with both loop locators. */
export function followInsert(node, callback) {
  const update = () => {
    const { bpm, sync } = songTiming(node.context, node);
    const { loop, loopStartTick, loopEndTick, ppq, timeSignature } = transport || {};
    callback(sync && bpm ? {
      ...sync, bpm, bar: timeSignature?.[0] || 4,
      start: loop && loopEndTick > loopStartTick ? loopStartTick / ppq : 0,
      end: loop && loopEndTick > loopStartTick ? loopEndTick / ppq : null,
    } : null);
  };
  listeners.add(update);
  update();
  return () => listeners.delete(update);
}

export function setLiveTiming(inserts) {
  for (const chain of inserts.values()) {
    for (const { node, seconds } of chain.values()) {
      if (node) downstream.set(node, seconds);
    }
  }
  listeners.forEach(update => update());
}

export const isOffline = (context) => renders.has(context) ||  typeof OfflineAudioContext !== 'undefined' && context instanceof OfflineAudioContext;

/** An offline render starts at `beats` in the song. `song`: { clips, patterns, instruments, tracks } for effects that read notes. */
export function setRenderPosition(context, bpm, beats = 0, offset = null, song = null) {
  renders.set(context, { bpm, beats, offset, song });
}

export const renderSong = (context) => { const { song, bpm } = renders.get(context) || {}; return song && { ...song, bpm }; };

export function songTiming(context, effect = null) {
  if (renders.has(context) || isOffline(context)) {
    const render = renders.get(context);
    const time = Array.isArray(effect) ? render?.offset?.(...effect) ?? 0 : 0;
    return { bpm: render?.bpm ?? transport?.bpm ?? null, sync: { beats: render?.beats ?? 0, time } };
  }
  const playing = transport?.isPlaying && transport._playbackStartTime !== undefined;
  return {
    bpm: transport?.bpm ?? null,
    sync: playing ? {
      beats: transport._playbackStartTick / transport.ppq,
      time: transport._playbackStartTime - (downstream.get(effect) || 0)
    } : null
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
  clearTimeout(wraps.get(effect));
  for (const ref of live) if (ref.deref() === effect) live.delete(ref);
}

// A processor upstream of a delay crosses the locator before the transport's loop event.
function sendPosition(effect, sync) {
  clearTimeout(wraps.get(effect));
  if (!sync || !effect.workletNode) return;
  const { loop, loopStartTick, loopEndTick, ppq, bpm } = transport;
  if (loop && loopEndTick > loopStartTick && downstream.get(effect)) {
    const beats = loopStartTick / ppq;
    const period = (loopEndTick - loopStartTick) / ppq * 60 / bpm;
    const now = effect.context.currentTime;
    let time = sync.time + (loopEndTick / ppq - sync.beats) * 60 / bpm;
    if (time <= now) {
      time += Math.floor((now - time) / period) * period;
      sync = { beats, time };
      time += period;
    }
    wraps.set(effect, setTimeout(() => {
      if (transport.isPlaying && transport.loop) sendPosition(effect, { beats, time });
    }, (time - now) * 1000));
  }
  effect.workletNode.port.postMessage({ type: 'sync', ...sync });
}

/** Tell every running effect where the song is */
export function syncEffects() {
  listeners.forEach(update => update());
  for (const ref of live) {
    const effect = ref.deref();
    if (!effect?.workletNode) {
      live.delete(ref);
      continue;
    }
    const { bpm, sync } = songTiming(effect.context, effect);
    setTempo(effect, bpm, (effect.workletNode.parameters.get('tempoSync')?.value ?? 1) > 0.5);
    sendPosition(effect, sync);
  }
}

export function followTransport(next) {
  transport = next;
  for (const event of ['start', 'position', 'loop', 'loopchange']) next.on(event, syncEffects);
  for (const event of ['pause', 'stop']) next.on(event, () => {
    listeners.forEach(update => update());
    for (const ref of live) clearTimeout(wraps.get(ref.deref()));
  });
  next.on('bpm', () => {
    syncEffects();
    setTimeout(syncEffects, 60); // once more when the processors have taken the new tempo
  });
}
