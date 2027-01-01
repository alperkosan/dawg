import { faderGain } from '../utils/levelScale.js';
import { normalizeEffectSettings } from './effects/parameterMappings.js';

const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * What a channel does to its sound, as every kind of file needs it: fader, pan and effects.
 * What was set counts before the running nodes: they stand still while the studio sleeps, and Low Load switches their effects off.
 * The effects come in the order of the running channel, that is the one that is heard.
 * @param {MixerInsert|null} insert the running channel
 * @param {object|null} track the channel in the mixer store
 * @param {Set<string>} [restingEffects] `trackId:effectId` of those Low Load has switched off
 */
export function channelStrip(insert, track, restingEffects) {
  const set = Array.isArray(track?.insertEffects) ? track.insertEffects : [];
  const running = insert?.effects?.size > 0 ? insert.effects : null;
  const order = !running ? set.map((fx) => fx.id) : insert.effectOrder?.length > 0 ? insert.effectOrder : [...running.keys()];
  const insertEffects = [];
  for (const id of order) {
    const live = running?.get(id), stored = set.find((fx) => fx.id === id);
    if (running && !live) continue;
    const type = live?.type || stored?.type || stored?.effectType;
    const resting = Boolean(restingEffects?.has(`${insert?.insertId ?? track?.id}:${id}`));
    insertEffects.push({
      id, type,
      bypass: stored ? Boolean(stored.bypass) : !resting && Boolean(live.bypass),
      settings: normalizeEffectSettings(type, live?.settings || stored?.settings || {}),
    });
  }
  return {
    gain: isNumber(track?.volume) ? faderGain(track.volume) : insert?.gainNode?.gain?.value ?? 1,
    pan: isNumber(track?.pan) ? track.pan : insert?.panNode?.pan?.value ?? 0,
    insertEffects,
  };
}
