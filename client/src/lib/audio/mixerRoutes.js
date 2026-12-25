import { EffectFactory } from './effects/EffectFactory.js';

/** The bus a track plays through instead of going straight to the master, or null. */
export const outputBusOf = (track) => (track?.output && track.output !== 'master' ? track.output : null);

/** Every bus a track feeds: the one it plays through and those it sends to. */
export function busesFedBy(track) {
  const sends = Array.isArray(track?.sends) ? track.sends.map((send) => send?.busId) : [];
  return [outputBusOf(track), ...sends].filter(Boolean);
}

/** Live inserts use Maps, offline snapshots use plain objects. Master is common to all routes. */
export function routeLatency(trackId, tracks, sampleRate, includeMaster = true) {
  let samples = 0;
  const seen = new Set();
  const live = tracks instanceof Map;
  for (let id = trackId; id && !seen.has(id);) {
    if (id === 'master' && !includeMaster) break;
    seen.add(id);
    const track = live ? tracks.get(id) : tracks[id];
    const effects = track?.insertEffects || track?.effects || [];
    for (const fx of effects instanceof Map ? effects.values() : effects) {
      if (!fx.bypass) samples += EffectFactory.getLatencySamples(fx.type, fx.settings || fx.parameters, sampleRate);
    }
    if (id === 'master') break;
    id = (live ? track?.routedBusId : outputBusOf(track)) || 'master';
  }
  return samples;
}
