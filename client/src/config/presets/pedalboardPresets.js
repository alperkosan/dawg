/** Whole boards. Each stands in the order it is written; `On: 0` is a pedal that waits for the foot. */
import { rig } from '@/lib/audio/effects/pedalboard/pedals';

const preset = (id, name, category, description, tags, pedals, rest) => ({ id: `pedalboard-${id}`, name, category, description, tags, author: 'DAWG Factory', settings: rig(pedals, rest) });

export const pedalboardPresets = [
  preset('porch-light', 'Porch Light', 'Clean', 'A clean amp in a small room, with a chorus you barely notice', ['clean', 'temiz', 'chorus'],
    { comp: { Sustain: 0.4 }, amp: { Voice: 0, Gain: 0.35, Bass: 0.45, Treble: 0.55 }, chorus: { Rate: 0.6, Depth: 0.35, Mix: 0.4 }, delay: { On: 0, Note: 1, Mix: 0.2 }, reverb: { Size: 0.4, Mix: 0.22 } }),
  preset('tide-pool', 'Tide Pool', 'Clean', 'Repeats and springs around a clean guitar, for slow parts', ['clean', 'ambient', 'geniş', 'delay'],
    { comp: { Sustain: 0.6 }, amp: { Voice: 0, Gain: 0.25, Mid: 0.4, Treble: 0.6, Cab: 2 }, chorus: { Rate: 0.35, Depth: 0.6, Mix: 0.6 }, delay: { Note: 1, Repeats: 0.55, Mix: 0.42 }, reverb: { Size: 0.85, Mix: 0.45 } }),
  preset('wet-boardwalk', 'Wet Boardwalk', 'Clean', 'Tremolo on the beat through a dripping spring tank', ['surf', 'tremolo', 'spring', 'yay'],
    { amp: { Voice: 0, Gain: 0.5, Bass: 0.4, Treble: 0.68 }, trem: { Note: 1, Depth: 0.6 }, delay: { On: 0, Note: 4, Repeats: 0.1, Mix: 0.3 }, reverb: { Size: 0.55, Mix: 0.5 } }),
  preset('half-lit', 'Half Lit', 'Breakup', 'On the edge of breaking up, for open chords', ['crunch', 'blues', 'breakup'],
    { amp: { Voice: 1, Gain: 0.05, Bass: 0.42, Mid: 0.55, Treble: 0.42 }, reverb: { Size: 0.35, Mix: 0.2 } }),
  preset('back-room', 'Back Room', 'Breakup', 'A small amp turned up, one pedal ready for the chorus', ['crunch', 'rock', 'garage'],
    { drive: { On: 0, Gain: 0.6, Tone: 0.45, Level: 3 }, amp: { Voice: 1, Gain: 0.25, Bass: 0.38, Mid: 0.6, Treble: 0.38, Cab: 2 }, reverb: { Size: 0.32, Mix: 0.18 } }),
  preset('iron-gate', 'Iron Gate', 'Heavy', 'Tight, for short low chords', ['metal', 'riff', 'heavy', 'sert'],
    { gate: { Level: -52 }, amp: { Voice: 1, Gain: 0.7, Bass: 0.45, Mid: 0.5, Treble: 0.4, Cab: 3 }, reverb: { Size: 0.25, Mix: 0.14 } }),
  preset('long-corridor', 'Long Corridor', 'Heavy', 'A singing lead that never seems to end', ['lead', 'solo', 'sustain'],
    { comp: { Sustain: 0.55 }, drive: { Gain: 0.12, Tone: 0.3 }, amp: { Voice: 1, Gain: 0.4, Bass: 0.45, Mid: 0.6, Treble: 0.3, Cab: 2 }, chorus: { Rate: 0.6, Depth: 0.25, Mix: 0.3 }, delay: { Note: 1, Repeats: 0.4, Mix: 0.32 }, reverb: { Size: 0.7, Mix: 0.32 } }),
  preset('velvet-saw', 'Velvet Saw', 'Heavy', 'A wall of fuzz with a slow phaser moving in it', ['fuzz', 'phaser', 'psychedelic', 'stoner'],
    { fuzz: { Gain: 0.25, Tone: 0.3 }, amp: { Voice: 0, Gain: 0.3, Bass: 0.35, Mid: 0.6, Treble: 0.3, Cab: 2 }, phaser: { Rate: 0.2, Depth: 0.5, Edge: 0.15 }, reverb: { Size: 0.55, Mix: 0.28 } }),
  preset('talking-back', 'Talking Back', 'Motion', 'The harder you play, the further the wah opens', ['wah', 'funk', 'auto wah'],
    { comp: { Sustain: 0.5 }, wah: { Pos: 0.15, Touch: 0.85 }, amp: { Voice: 0, Gain: 0.55, Mid: 0.55 }, reverb: { Size: 0.25, Mix: 0.12 } }),
  preset('night-bus', 'Night Bus', 'Motion', 'Dark and a little out of tune, for a lofi loop', ['lofi', 'dark', 'chill', 'karanlık'],
    { comp: { Sustain: 0.7 }, drive: { Gain: 0.15, Tone: 0.15 }, amp: { Voice: 0, Gain: 0.5, Bass: 0.55, Treble: 0.2 }, chorus: { Rate: 1.6, Depth: 0.55, Mix: 0.75 }, delay: { Note: 4, Repeats: 0.25, Mix: 0.25 }, reverb: { Size: 0.4, Mix: 0.25 } }),
  preset('basement', 'Basement', 'Bass', 'Grit for a bass guitar that keeps its low end', ['bass', 'bas', 'grit'],
    { comp: { Sustain: 0.55 }, drive: { Gain: 0.45, Tone: 0.55 }, amp: { Voice: 0, Gain: 0.45, Bass: 0.7, Mid: 0.55, Treble: 0.45, Cab: 3 } }),
];
