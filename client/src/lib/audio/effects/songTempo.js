/**
 * Keeps beat-based effects on the song: tempo and position, whether or not their window is open,
 * live and in offline renders.
 *
 * Processors with a `bpm` parameter get the song tempo unless `tempoSync` is off.
 * Processors that care about bar lines handle { type: 'sync', beats, time }: the song is at `beats`
 * at audio context time `time`. With `then` that is still to come, and `later` lists all that will.
 *
 * Where the song moves the tempo, the effects are told a tempo and a place for every sixteenth (see tempoMap).
 */
import { TempoMap, stepAt, stepsOf } from '@/lib/automation/tempoMap';

let transport = null;
const live = new Set(); // WeakRefs to WorkletEffects with a tempo
const renders = new WeakMap(); // offline context -> { bpm, beats, offset, song, map, steps }
const downstream = new WeakMap();
const wraps = new WeakMap();
const listeners = new Set();
const told = new WeakMap(); // effect -> the last sixteenth it knows of

/** The same clock and route offset as beat-synced effects, with both loop locators. */
export function followInsert(node, callback) {
  const update = () => {
    const { bpm, sync } = songTiming(node.context, node);
    const { loop, loopStartTick, loopEndTick, ppq, timeSignature } = transport || {};
    callback(sync && bpm ? {
      ...sync, bpm, moves: Boolean(transport.tempoMap?.moves), bar: timeSignature?.[0] || 4,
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

/** The tempo map of the song that is open in the player, or null where it keeps one tempo. */
export const movingTempo = () => (transport?.tempoMap?.moves ? transport.tempoMap : null);

/** An offline render starts at `beats` in the song. `song`: { clips, patterns, instruments, tracks } for effects that read notes. */
export function setRenderPosition(context, bpm, beats = 0, offset = null, song = null, map = null, end = beats) {
  const steps = map?.moves ? stepsOf(map, beats, end) : null;
  renders.set(context, { bpm, beats, offset, song, map, steps });
}

/** Seconds of the song before a part of it that is rendered to stand in its place. */
export const songBefore = (context) => renders.get(context)?.song?.before || 0;

/** The song of a render. `tempo`: its map, only where the tempo moves. */
export const renderSong = (context) => { const { song, bpm, map } = renders.get(context) || {}; return song && { ...song, bpm, ...(map?.moves && { tempo: map }) }; };

export function songTiming(context, effect = null) {
  if (renders.has(context) || isOffline(context)) {
    const render = renders.get(context);
    const time = Array.isArray(effect) ? render?.offset?.(...effect) ?? 0 : 0;
    const [first, ...rest] = render?.steps || [];
    return {
      bpm: first?.bpm ?? render?.bpm ?? transport?.bpm ?? null,
      sync: { beats: render?.beats ?? 0, time, ...(render?.song?.before && { before: render.song.before }), ...(rest.length && { later: rest.map(({ beat, seconds, bpm }) => ({ beats: beat, time: time + seconds, bpm })) }) }
    };
  }
  if (transport?.tempoMap?.moves) return movingTiming(downstream.get(effect) || 0, context.currentTime);
  const playing = transport?.isPlaying && transport._playbackStartTime !== undefined;
  return {
    bpm: transport?.bpm ?? null,
    sync: playing ? {
      beats: transport._playbackStartTick / transport.ppq,
      time: transport._playbackStartTime - (downstream.get(effect) || 0)
    } : null
  };
}

/** The sixteenth of the song an effect is in at `now`; `late`: seconds from there to the ear. */
function movingTiming(late, now) {
  const { tempoMap, ppq } = transport;
  if (!transport.isPlaying || transport._playbackStartTime === undefined) {
    return { bpm: tempoMap.bpmAt(transport.currentTick / ppq), sync: null };
  }
  const heard = Math.max(now + late, transport._playbackStartTime);
  const { loop, loopStartTick, loopEndTick } = transport;
  let tick = transport.getExactCurrentTick(heard);
  if (loop && loopEndTick > loopStartTick && tick >= loopEndTick) tick = loopStartTick + ((tick - loopStartTick) % (loopEndTick - loopStartTick));
  const { beat, bpm } = stepAt(tempoMap, tick / ppq);
  return { bpm, sync: { beats: beat, time: heard - late - tempoMap.secondsBetween(beat, tick / ppq) } };
}

const setTempo = (effect, bpm, synced, time = null) => {
  const param = effect.workletNode?.parameters?.get('bpm');
  if (!param || !bpm || !synced) return;
  const now = effect.context.currentTime;
  if (time === null) param.cancelScheduledValues?.(now); // what was written ahead no longer counts
  param.setValueAtTime(Math.min(param.maxValue, Math.max(param.minValue, bpm)), Math.max(now, time ?? now));
};
const isSynced = (effect) => (effect.workletNode.parameters.get('tempoSync')?.value ?? 1) > 0.5;

/** The tempo an effect with these settings runs at: the song's, or its own when tempoSync is off */
export function tempoFor(context, settings) {
  const own = settings?.bpm;
  return (settings?.tempoSync ?? 1) > 0.5 ? songTiming(context).bpm ?? own : own;
}

/** Called for every new effect, after its settings are in place */
export function joinSong(effect, settings, place = null) {
  const parameters = effect.workletNode?.parameters;
  if (!parameters?.get('bpm')) return;
  const own = settings?.tempoSync ?? parameters.get('tempoSync')?.defaultValue ?? 1;
  const { bpm, sync } = songTiming(effect.context, place);
  setTempo(effect, bpm, own > 0.5);
  for (const step of sync?.later || []) setTempo(effect, step.bpm, own > 0.5, step.time);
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
  const { loop, loopStartTick, loopEndTick, ppq, bpm, tempoMap = new TempoMap(bpm) } = transport;
  told.delete(effect);
  if (loop && loopEndTick > loopStartTick && downstream.get(effect)) {
    const beats = loopStartTick / ppq;
    const period = tempoMap.secondsBetween(beats, loopEndTick / ppq);
    const now = effect.context.currentTime;
    let time = sync.time + tempoMap.secondsBetween(sync.beats, loopEndTick / ppq);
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
    setTempo(effect, bpm, isSynced(effect));
    sendPosition(effect, sync);
  }
}

const AHEAD = 0.1; // seconds
let step = null; // the sixteenth that is heard, for those who follow

/** While the song moves the tempo: tell the effects about the next sixteenth. Call often. @returns the tempo that is heard */
export function moveTempo() {
  const { tempoMap, ppq, loop, loopStartTick, loopEndTick } = transport;
  let bpm = null;
  for (const ref of live) {
    const effect = ref.deref();
    if (!effect?.workletNode || !isSynced(effect)) continue;
    const now = effect.context.currentTime;
    const { sync } = movingTiming(downstream.get(effect) || 0, now);
    if (!sync) continue;
    const next = stepAt(tempoMap, stepAt(tempoMap, sync.beats).end);
    const time = sync.time + tempoMap.secondsBetween(sync.beats, next.beat);
    // At the end of a loop the song goes on somewhere else, see sendPosition
    const ends = loop && loopEndTick > loopStartTick && sync.beats * ppq < loopEndTick && next.beat * ppq >= loopEndTick;
    if (ends || time > now + AHEAD || told.get(effect) === next.beat) continue;
    told.set(effect, next.beat);
    setTempo(effect, next.bpm, true, time);
    effect.workletNode.port.postMessage({ type: 'sync', beats: next.beat, time, then: true });
  }
  if (transport.isPlaying) {
    const here = movingTiming(0, transport.audioContext.currentTime);
    bpm = here.bpm;
    if (here.sync && here.sync.beats !== step) {
      step = here.sync.beats;
      listeners.forEach(update => update());
    }
  }
  return bpm;
}

export function followTransport(next) {
  transport = next;
  for (const event of ['start', 'position', 'loop', 'loopchange', 'tempomap']) next.on(event, syncEffects);
  for (const event of ['pause', 'stop']) next.on(event, () => {
    listeners.forEach(update => update());
    for (const ref of live) clearTimeout(wraps.get(ref.deref()));
  });
  next.on('bpm', () => {
    syncEffects();
    setTimeout(syncEffects, 60); // once more when the processors have taken the new tempo
  });
}
