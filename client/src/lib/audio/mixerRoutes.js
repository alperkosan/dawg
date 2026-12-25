import { EffectFactory } from './effects/EffectFactory.js';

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
  for (let id = trackId; id && !seen.has(id);) {
    if (id === 'master' && !includeMaster) break;
    seen.add(id);
    const track = live ? tracks.get(id) : tracks[id];
    for (const fx of orderedEffects(track)) samples += latency(fx, sampleRate);
    if (id === 'master') break;
    id = (live ? track?.routedBusId : outputBusOf(track)) || 'master';
  }
  return samples;
}

// Walk backwards from the fader. Each processor sees the signal before its own delay.
export function mixerTiming(tracks, rate) {
  const live = tracks instanceof Map;
  const routes = new Map(), faders = new Map(), effects = new Map(), inserts = new Map();
  const visit = id => {
    if (routes.has(id)) return routes.get(id);
    routes.set(id, 0); // break malformed routing cycles
    const track = live ? tracks.get(id) : tracks[id];
    const output = live ? track?.routedBusId : outputBusOf(track);
    let samples = id === 'master' ? 0 : visit(output || 'master');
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
