import { faderGain, MIN_DB } from '../utils/levelScale.js';

/**
 * The volume (dB) and pan (-1 to 1) a channel of the rack has of its own, before the mixer: `rackVolume` and `rackPan` of an
 * instrument. Most have neither, and then there is nothing in their way: a project without them sounds as it always did.
 */
export const MAX_RACK_DB = 6;
const within = (value, low, high) => (Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : 0);

export const rackLevelOf = (instrument) => ({ volume: within(instrument?.rackVolume, MIN_DB, MAX_RACK_DB), pan: within(instrument?.rackPan, -1, 1) });
export const hasRackLevel = (instrument) => { const { volume, pan } = rackLevelOf(instrument); return volume !== 0 || pan !== 0; };
export const rackGain = (instrument) => faderGain(rackLevelOf(instrument).volume);

/** The fields as a project keeps them: none for a channel that was left alone. */
export function savedRackLevel(instrument) {
  const { volume, pan } = rackLevelOf(instrument);
  return { ...(volume !== 0 && { rackVolume: volume }), ...(pan !== 0 && { rackPan: pan }) };
}
