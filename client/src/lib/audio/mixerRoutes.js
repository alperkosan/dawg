import { EffectFactory } from './effects/EffectFactory.js';
import { keysOf } from './effects/make-room/settings.js';

/** The bus a track plays through instead of going straight to the master, or null. */
export const outputBusOf = (track) => (track?.output && track.output !== 'master' ? track.output : null);

/** Every bus a track feeds: the one it plays through and those it sends to. */
export function busesFedBy(track) {
  const sends = Array.isArray(track?.sends) ? track.sends.map((send) => send?.busId) : [];
  return [outputBusOf(track), ...sends].filter(Boolean);
}

function orderedEffects(track) {
  const effects = track?.insertEffects || track?.effects || [];
  if (!(effects instanceof Map)) return effects;
  return Array.from(track.effectOrder || effects.keys(), id => {
    const fx = effects.get(id);
    return fx && fx.id == null ? { ...fx, id } : fx;
  }).filter(Boolean);
}

const latency = (fx, rate) => fx.bypass ? 0 :
  EffectFactory.getLatencySamples(fx.type, fx.settings || fx.parameters, rate) || 0;

/** Live inserts use Maps, offline snapshots use plain objects. Master is common to all routes. */
export function routeLatency(trackId, tracks, sampleRate, includeMaster = true) {
  let samples = 0;
  const seen = new Set();
  const live = tracks instanceof Map;
  const waits = waitsOf(tracks, sampleRate);
  for (let id = trackId; id && !seen.has(id);) {
    if (id === 'master' && !includeMaster) break;
    seen.add(id);
    const track = live ? tracks.get(id) : tracks[id];
    for (const fx of orderedEffects(track)) samples += latency(fx, sampleRate);
    samples += waits.get(id) || 0;
    if (id === 'master') break;
    id = (live ? track?.routedBusId : outputBusOf(track)) || 'master';
  }
  return samples;
}

const NONE = new Map();

/** Every effect that listens to other channels: { trackId, effectId, sources }. */
function listenersOf(tracks) {
  const found = [];
  for (const [trackId, track] of tracks instanceof Map ? tracks : Object.entries(tracks)) {
    orderedEffects(track).forEach((fx, i) => { const sources = keysOf(fx).filter((id) => id !== trackId); if (sources.length) found.push({ trackId, effectId: fx.id ?? i, sources }); });
  }
  return found;
}

/**
 * A Yer aç has to hear the kick at the sample at which it meets the bass. When the bass has a longer way to go behind it
 * than the kick has behind its fader, the kick is held back there, after it was listened to: samples per channel.
 */
function waitsOf(tracks, rate, listeners = listenersOf(tracks), plain = null) {
  if (!listeners.length) return NONE;
  const { faders, effects } = plain || walk(tracks, rate, NONE), waits = new Map();
  for (const { effectId, sources } of listeners) for (const id of sources) {
    const wait = Math.round(((effects.get(effectId)?.seconds ?? 0) - (faders.get(id) ?? Infinity)) * rate);
    if (wait > (waits.get(id) || 0)) waits.set(id, wait);
  }
  return waits;
}

/**
 * How late every place of the mixer is, in seconds or samples. `keys`: what each listening effect hears, and how long that
 * has to wait on its way there. `waits`: how long a channel is held back behind its fader for those who listen to it.
 */
export function mixerTiming(tracks, rate) {
  const listeners = listenersOf(tracks), plain = walk(tracks, rate, NONE), waits = waitsOf(tracks, rate, listeners, plain);
  const timing = waits.size ? walk(tracks, rate, waits) : plain;
  const keys = listeners.map(({ trackId, effectId, sources }) => ({
    trackId, effectId,
    sources: sources.filter((id) => timing.faders.has(id)).map((id) => ({ id, seconds: Math.max(0, timing.faders.get(id) - timing.effects.get(effectId).seconds) })),
  }));
  return { ...timing, waits, keys };
}

/** Puts the waits and the listening into running inserts, live or of a render. */
export function connectKeys(inserts, { waits, keys }, rate) {
  for (const [id, insert] of inserts) insert.setWait?.((waits.get(id) || 0) / rate);
  const heard = new Map(keys.map(({ trackId, effectId, sources }) => [`${trackId} ${effectId}`, sources]));
  for (const [trackId, insert] of inserts) {
    // One that was switched off hears nobody
    for (const effectId of new Set([...(insert.keys?.keys() || []), ...keys.filter((key) => key.trackId === trackId).map((key) => key.effectId)])) {
      insert.setKeys?.(effectId, (heard.get(`${trackId} ${effectId}`) || []).map((source) => ({ ...source, insert: inserts.get(source.id) })).filter((source) => source.insert?.output));
    }
  }
}

// Walk backwards from the fader. Each processor sees the signal before its own delay.
function walk(tracks, rate, waits) {
  const live = tracks instanceof Map;
  const routes = new Map(), faders = new Map(), effects = new Map(), inserts = new Map();
  const visit = id => {
    if (routes.has(id)) return routes.get(id);
    routes.set(id, 0); // break malformed routing cycles
    const track = live ? tracks.get(id) : tracks[id];
    const output = live ? track?.routedBusId : outputBusOf(track);
    let samples = (id === 'master' ? 0 : visit(output || 'master')) + (waits.get(id) || 0);
    faders.set(id, samples / rate);
    const chain = orderedEffects(track);
    const offsets = new Map();
    inserts.set(id, offsets);
    for (let i = chain.length - 1; i >= 0; --i) {
      const fx = chain[i];
      samples += latency(fx, rate);
      const position = { node: fx.node, seconds: samples / rate };
      offsets.set(fx.id ?? i, position);
      effects.set(fx.id ?? i, position);
    }
    routes.set(id, samples);
    return samples;
  };
  for (const id of live ? tracks.keys() : Object.keys(tracks)) visit(id);
  return { routes, faders, effects, inserts };
}

export function renderOffsets(tracks, rate, trimSamples) {
  const { inserts } = mixerTiming(tracks, rate);
  return (trackId, effectId) => trimSamples / rate - (inserts.get(trackId)?.get(effectId)?.seconds ?? 0);
}
