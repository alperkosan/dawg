import { EffectFactory } from './effects/EffectFactory.js';

/** The bus a track plays through instead of going straight to the master, or null. */
export const outputBusOf = (track) => (track?.output && track.output !== 'master' ? track.output : null);

/** Every bus a track feeds: the one it plays through and those it sends to. */
export function busesFedBy(track) {
  const sends = Array.isArray(track?.sends) ? track.sends.map((send) => send?.busId) : [];
  return [outputBusOf(track), ...sends].filter(Boolean);
}

/** Delay in samples from the input of a track to the master, the buses on its way included. */
export function routeLatency(trackId, tracks, sampleRate) {
  let samples = 0;
  const seen = new Set();
  for (let id = trackId; id && tracks[id] && !seen.has(id); id = outputBusOf(tracks[id])) {
    seen.add(id);
    for (const fx of tracks[id].insertEffects || tracks[id].effects || []) {
      if (!fx.bypass) samples += EffectFactory.getLatencySamples(fx.type, fx.settings || fx.parameters, sampleRate);
    }
  }
  return samples;
}
