/**
 * A drum kit is one instrument whose keys are different drums. `pads` says what each key plays:
 *   { note, name, sound, gain, pan, pitch, decay, muted, choke?, keys? }
 * sound: the recordings (see config/drumKits.js), kept in `multiSamples` under the pad's own key
 * choke: pads with the same word end each other, like the open and closed sound of one pair of hi-hats
 * keys:  { from, to, root } further keys that play the pad in tune, one note at a time with `choke`: an 808
 */
export const FIRST_PAD = 36; // C2, bottom left, where drum machines have it
export const PAD_COUNT = 16;
/** A decay this long leaves the recording as it is. */
export const FULL_DECAY = 4000;

const ownKeys = (pad, note) => Boolean(pad.keys) && note >= pad.keys.from && note <= pad.keys.to;

export const padAt = (pads, note) => pads?.find((pad) => pad.note === note) || pads?.find((pad) => ownKeys(pad, note)) || null;

/** Semitones between the recording and what this key should sound like. */
export const padPitch = (pad, note) => pad.pitch + (note === pad.note ? 0 : note - pad.keys.root);
