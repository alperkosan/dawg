/**
 * The sound behind a recording. An instrument with `back` plays its recordings in front and another sound behind
 * them, as one channel; without it nothing here is ever used.
 *
 *   back: {
 *     presetName, voicing,   a Nova sound, or
 *     recording,             other recordings, by their id in config/layers.js
 *     at, amount,            when it has caught up with the recording (seconds), and how far (0-1)
 *     start: { at, amount }  where the handle began
 *     front: { ... }         the recording's own envelope, for the day the back is taken away
 *     fit: {                 what was measured for it, see fit.js
 *       home,                the key around which the recording is at home
 *       octave, cut, dark,   where the back sits: octaves, Hz below which it leaves room, dB less treble
 *       attack, level, gain  seconds, dB of the back, dB of both together
 *     }
 *   }
 *
 * `fit` is measured once, when the sound is chosen or its handle moves, and kept in the project.
 * Opening, playing and exporting only read it.
 */
import { recordingById } from '@/config/layers.js';
import { getZenithPreset } from '../../synth/zenithPresets.js';
import { synthLatency } from '../../synth/synthLatency.js';

const LONGEST_RELEASE = 1.2; // seconds: longer tails pile up under a melody, and Nova cuts them short when played live
const TOUCH = 0.35; // hard playing brings out the recording, soft playing the sound behind it
const FEWER = 0.6; // of the voices of every unison: a back is 6 to 9 dB down, and pays for the recording too
const OPENS = 0.3; // seconds the filter takes at most; it does not follow the handle, so a recorded note fits any place of it
const CUT_DB = -18;
const DARK_HZ = 2200;

/** Only recordings that are played as a melody: a drum has nothing to turn into. */
export const canHaveBack = (instrument) => Boolean(instrument?.multiSamples?.length) && !instrument.pads && !instrument.oneShot;

/** What a project says about a back, or null when it cannot be played. */
export const usable = (back) => (back?.fit && (back.recording ? recordingById(back.recording) : back.presetName) ? back : null);

export const backStrength = (velocity) => 1 - TOUCH + (TOUCH * velocity) / 127;

/** The tone of a back: the sound's own, with what was measured for this place on top. */
const placed = (eq, { cut, dark }) => ({ ...eq, ...(cut && { low: CUT_DB, lowFreq: cut }), ...(dark && { high: eq.high + dark, highFreq: DARK_HZ }) });

/** Seconds. A straight fade is gone at once; one that dies away takes 2.7 times as long to be as quiet. */
const letGo = ({ release = 200, releaseShape }) => ((releaseShape === 'natural' ? 1 : 2.7) * release) / 1000;

/** The patch of a back: the sound as it was made, with what was measured for this place on top. */
export function backPatch({ presetName, voicing, recording, fit }) {
  if (recording) {
    return {
      amplitudeEnvelope: { attack: fit.attack, release: Math.min(LONGEST_RELEASE, letGo(recordingById(recording))), velocitySensitivity: TOUCH },
      effects: { eq: placed({ low: 0, mid: 0, high: 0 }, fit) },
    };
  }
  const sound = getZenithPreset(presetName, voicing);
  const { amplitudeEnvelope, filterEnvelope, effects = {}, modulation = [], oscillators } = sound;
  const eq = { low: 0, mid: 0, high: 0, ...effects.eq };
  return {
    // The recording has the strike, and it does not glide from key to key
    transient: { enabled: false, level: 0 },
    portamento: 0,
    oscillators: oscillators.map((osc) => (osc.unisonVoices > 2 ? { ...osc, unisonVoices: Math.round(osc.unisonVoices * FEWER) } : osc)),
    // A route that rests still costs a third of a voice. The wheel belongs to the recording's own filter
    modSlots: modulation.filter((slot) => slot.enabled && slot.amount && slot.source !== 'mod_wheel'),
    amplitudeEnvelope: { ...amplitudeEnvelope, attack: fit.attack, release: Math.min(LONGEST_RELEASE, amplitudeEnvelope.release), velocitySensitivity: TOUCH },
    filterEnvelope: { ...filterEnvelope, attack: Math.min(filterEnvelope.attack, OPENS) },
    effects: { ...effects, eq: placed(eq, fit) },
  };
}

/** Samples a back has to be asked for before the beat, so that it sounds on it. */
export const backLead = (back, rate) => (usable(back) && !back.recording ? synthLatency('zenith', getZenithPreset(back.presetName, back.voicing), rate) : 0);
