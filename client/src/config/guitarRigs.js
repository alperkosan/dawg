/**
 * Guitars and basses that come with their pedals: a recording on a channel of its own and a Pedalboard on its mixer track, so
 * every pedal can still be moved, switched or taken away.
 *
 * The dirty ones are an Overdrive in front of a clean amp: it leaves the string underneath. An amp driven hard holds a note as
 * still as an organ, and the low strings of a chord melt into one.
 *
 * A lead also needs a hand on the strings: held through this much gain, a note that never moves turns into an organ too.
 * Its envelope lets the string die away before the pedal, so that the overtones come apart as they do on a real one.
 *
 * `Output` brings each of them to the loudness of the plain recording.
 */
import { INSTRUMENT_TYPES } from './constants';
import { recordingById } from './layers';
import { rig } from '@/lib/audio/effects/pedalboard/pedals';

// id, name, colour, recording, phrase it is heard with (see lib/audio/instruments/layer/phrases.js), pedals in order, output dB, how it is played
export const GUITAR_RIGS = [
  ['glass-porch', 'Glass Porch', '#8ec5c8', 'electric-guitar', 'arpeggio', { comp: { Sustain: 0.4 }, amp: { Voice: 0, Gain: 0.35, Bass: 0.42, Treble: 0.58 }, chorus: { Rate: 0.5, Depth: 0.4, Mix: 0.45 }, reverb: { Size: 0.45, Mix: 0.24 } }, -0.7],
  ['tidewater', 'Tidewater', '#5e8fb8', 'electric-guitar', 'slow', { comp: { Sustain: 0.6 }, amp: { Voice: 0, Gain: 0.25, Mid: 0.42, Treble: 0.55, Cab: 2 }, chorus: { Rate: 0.35, Depth: 0.5, Mix: 0.45 }, delay: { Note: 1, Repeats: 0.5, Mix: 0.35 }, reverb: { Size: 0.8, Mix: 0.36 } }, -1.4],
  ['wet-boardwalk', 'Wet Boardwalk', '#d8a48f', 'electric-guitar', 'chords', { amp: { Voice: 0, Gain: 0.5, Bass: 0.4, Treble: 0.62 }, trem: { Note: 1, Depth: 0.5 }, reverb: { Size: 0.5, Mix: 0.38 } }, 2.2],
  ['velvet-thumb', 'Velvet Thumb', '#7a5d74', 'electric-guitar', 'chords', { comp: { Sustain: 0.35 }, amp: { Voice: 0, Gain: 0.4, Bass: 0.55, Mid: 0.55, Treble: 0.18 }, reverb: { Size: 0.3, Mix: 0.14 } }, 2.1],
  ['night-bus', 'Night Bus', '#6c6a8a', 'electric-guitar', 'arpeggio', { comp: { Sustain: 0.6 }, drive: { Gain: 0.12, Tone: 0.2 }, amp: { Voice: 0, Gain: 0.45, Bass: 0.5, Treble: 0.25 }, chorus: { Rate: 1.2, Depth: 0.4, Mix: 0.6 }, delay: { Note: 4, Repeats: 0.2, Mix: 0.2 }, reverb: { Size: 0.4, Mix: 0.22 } }, 2.6],
  ['copper-orbit', 'Copper Orbit', '#c98a4b', 'electric-guitar', 'arpeggio', { comp: { Sustain: 0.5 }, amp: { Voice: 0, Gain: 0.45, Treble: 0.55 }, phaser: { Rate: 0.25, Depth: 0.6, Edge: 0.2 }, reverb: { Size: 0.45, Mix: 0.22 } }, -0.7],
  ['half-lit', 'Half Lit', '#d9b44a', 'electric-guitar', 'chords', { drive: { Gain: 0.2, Tone: 0.35 }, amp: { Voice: 0, Gain: 0.3, Bass: 0.33, Mid: 0.45, Treble: 0.45, Cab: 2 }, reverb: { Size: 0.35, Mix: 0.18 } }, 3.1],
  ['back-room', 'Back Room', '#b5623c', 'electric-guitar', 'chords', { drive: { Gain: 0.4, Tone: 0.35 }, amp: { Voice: 0, Gain: 0.25, Bass: 0.32, Mid: 0.45, Treble: 0.42, Cab: 3 }, reverb: { Size: 0.3, Mix: 0.16 } }, 3.6],
  ['iron-gate', 'Iron Gate', '#7d858c', 'electric-guitar', 'riff', { drive: { Gain: 0.6, Tone: 0.4 }, amp: { Voice: 0, Gain: 0.25, Bass: 0.3, Mid: 0.42, Treble: 0.45, Cab: 3 }, reverb: { Size: 0.3, Mix: 0.16 } }, 2.1],
  ['long-corridor', 'Long Corridor', '#a8505a', 'electric-guitar', 'slow', { drive: { Gain: 0.3, Tone: 0.38 }, amp: { Voice: 0, Gain: 0.3, Bass: 0.33, Mid: 0.45, Treble: 0.42, Cab: 2 }, chorus: { Rate: 0.4, Depth: 0.3, Mix: 0.25 }, delay: { Note: 1, Repeats: 0.42, Mix: 0.32 }, reverb: { Size: 0.75, Mix: 0.34 } }, -0.6],
  ['velvet-saw', 'Velvet Saw', '#9b7bb8', 'electric-guitar', 'arpeggio', { drive: { Gain: 0.35, Tone: 0.4 }, amp: { Voice: 0, Gain: 0.3, Bass: 0.34, Mid: 0.45, Treble: 0.42, Cab: 2 }, phaser: { Rate: 0.2, Depth: 0.5, Edge: 0.15 }, reverb: { Size: 0.5, Mix: 0.25 } }, 2.1],
  ['talking-back', 'Talking Back', '#4f9d69', 'electric-guitar', 'arpeggio', { comp: { Sustain: 0.45 }, wah: { Pos: 0.12, Touch: 0.8 }, amp: { Voice: 0, Gain: 0.5, Mid: 0.5 }, reverb: { Size: 0.3, Mix: 0.14 } }, -1.9],
  ['high-wire', 'High Wire', '#c23b6b', 'electric-guitar', 'solo', { drive: { Gain: 0.7, Tone: 0.25 }, amp: { Voice: 0, Gain: 0.25, Bass: 0.55, Mid: 0.35, Treble: 0.35, Cab: 2 }, chorus: { Rate: 0.6, Depth: 0.45, Mix: 0.5 }, delay: { Note: 1, Repeats: 0.45, Mix: 0.38 }, reverb: { Size: 0.85, Mix: 0.42 } }, 1.1, { vibrato: 22, legato: true, cutItself: true, attack: 0, decay: 2800, sustain: 15, thickString: { from: 78, note: 64, gain: 6, tone: -9 } }],
  ['smoked-nylon', 'Smoked Nylon', '#8a6a4d', 'spanish-guitar', 'arpeggio', { comp: { Sustain: 0.4 }, drive: { Gain: 0.1, Tone: 0.35 }, amp: { Voice: 0, Gain: 0.4, Treble: 0.42 }, delay: { Note: 1, Repeats: 0.3, Mix: 0.18 }, reverb: { Size: 0.5, Mix: 0.24 } }, 2.2],
  ['drift-nylon', 'Drift Nylon', '#6fae93', 'spanish-guitar', 'slow', { comp: { Sustain: 0.45 }, amp: { Voice: 0, Gain: 0.2, Bass: 0.42, Treble: 0.55, Cab: 0 }, chorus: { Rate: 0.4, Depth: 0.5, Mix: 0.45 }, delay: { Note: 0, Repeats: 0.4, Mix: 0.24 }, reverb: { Size: 0.75, Mix: 0.32 } }, 1.4],
  ['basement', 'Basement', '#c9a13b', 'finger-bass', 'bass', { comp: { Sustain: 0.5 }, drive: { Gain: 0.35, Tone: 0.5 }, amp: { Voice: 0, Gain: 0.4, Bass: 0.66, Mid: 0.55, Treble: 0.45, Cab: 3 } }, -3.7],
  ['cellar-moth', 'Cellar Moth', '#6b5a80', 'finger-bass', 'bass', { comp: { Sustain: 0.7 }, drive: { Gain: 0.3, Tone: 0.3 }, amp: { Voice: 0, Gain: 0.15, Bass: 0.4, Mid: 0.6, Treble: 0.4, Cab: 3 } }, 1.8],
].map(([id, name, color, recording, phrase, pedals, output, hand]) => ({ id, name, color, recording, phrase, hand, added: '2027-01-01', effects: [['Pedalboard', rig(pedals, { output })]] }));

const ENVELOPE = ['envelopeEnabled', 'attack', 'decay', 'sustain', 'release', 'releaseShape'];

/** The channel of a rig, without its pedals. */
export function riggedInstrument({ id, name, color, recording, hand }, as = name) {
  const source = recordingById(recording);
  return {
    type: INSTRUMENT_TYPES.SAMPLE, name: as, color, presetId: `factory:rig-${id}`, multiSamples: source.multiSamples, pianoRoll: true,
    ...Object.fromEntries(ENVELOPE.filter((key) => source[key] !== undefined).map((key) => [key, source[key]])),
    ...hand,
  };
}
