/**
 * Drum kits. A kit is one instrument: every pad is a key with its own drum (see instruments/sample/pads.js),
 * so a beat is written in one piano roll and keeps its sense when the kit changes.
 *
 * Each drum has recordings of soft and hard hits and several takes of each, so repeated hits
 * are never the same recording. A kit's own "effects" sit on its mixer channel; what a single drum
 * needed (docs/drum-kits/miks.mjs) is already in its recordings. Licences: public/audio/samples/CREDITS.md
 */
import { FULL_DECAY } from '@/lib/audio/instruments/sample/pads';

const LAYERS = {
  1: [[0, 127]],
  2: [[0, 79], [80, 127]],
  3: [[0, 59], [60, 99], [100, 127]],
  4: [[0, 45], [46, 79], [80, 107], [108, 127]],
};

/** The same drum has the same pad in every kit; the keys follow General MIDI, so pad controllers fit too. */
const PADS = { kick: 36, rim: 37, snare: 38, clap: 39, ghost: 40, low: 41, hat: 42, shaker: 44, perc: 45, openHat: 46, crash: 49, ride: 51 };
const HATS = { hat: { choke: 'hats' }, openHat: { choke: 'hats' } };

const grit = (distortion, wet) => ['Saturator', { distortion, wet, driveCurve: 3, tapeWow: 0.15 }];
/** Holds the drums together without flattening the kick. */
const glue = (threshold, ratio) => ['Compressor', { threshold, ratio, attack: 0.03, release: 0.12, knee: 8, lookahead: 0, autoMakeup: 0 }];

/** sound -> how many layers of velocity it has, and how many takes of each */
const RECORDED = {};
const drum = (kit, [place, file, name, layers, takes, volume, pan, more]) => {
  const sound = `${kit}/${file}`;
  RECORDED[sound] = { layers, takes };
  return { note: PADS[place], name, sound, gain: Math.round(10 ** (volume / 20) * 1000) / 1000, pan, pitch: 0, decay: FULL_DECAY, muted: false, ...HATS[place], ...more };
};

// place, file, name, layers, takes, volume in dB, pan
export const DRUM_KITS = [
  {
    id: 'boom-bap',
    name: 'Dusty Boom Bap',
    color: '#d97706',
    added: '2026-12-25',
    effects: [],
    pads: [
      ['kick', 'Kick_mix', 'Kick', 4, 4, 5, 0],
      ['rim', 'Cross_Stick', 'Cross Stick', 2, 4, -4, -0.05],
      ['snare', 'Snare_mix', 'Snare', 4, 4, 1.3, 0],
      ['ghost', 'Ghost_Snare_mix', 'Ghost Snare', 1, 4, -0.5, -0.05],
      ['hat', 'Hat_mix', 'Hat', 4, 4, -3.3, 0.08],
      ['shaker', 'Loose_Hat', 'Loose Hat', 3, 4, -8, 0.08, { choke: 'hats' }],
      ['openHat', 'Open_Hat', 'Open Hat', 3, 3, -6, 0.08],
      ['crash', 'Crash', 'Crash', 2, 2, -8, -0.15],
      ['ride', 'Ride', 'Ride', 2, 3, 0, -0.12],
    ],
  },
  {
    id: 'lofi',
    name: 'Worn Tape Lo-Fi',
    color: '#8b7bd8',
    added: '2026-12-25',
    // The tone and slow drift of worn tape. No dust or hiss: that lies under a whole song, not under its drums
    effects: [grit(0.35, 0.5), ['Vinyl', { wear: 0.25, wow: 0.25, flutter: 0.15, crackle: 0, hiss: 0 }]],
    pads: [
      ['kick', 'Kick_mix', 'Kick', 3, 4, -2.2, 0],
      ['rim', 'Rim', 'Rim', 2, 3, -7, -0.1],
      ['snare', 'Snare_mix', 'Snare', 3, 4, -3.8, 0],
      ['clap', 'Clap', 'Clap', 2, 4, -13, 0.06],
      ['ghost', 'Ghost_Snare', 'Ghost Snare', 1, 4, -6, -0.05],
      ['hat', 'Hat_mix', 'Hat', 4, 4, -8.7, 0.1],
      ['shaker', 'Shaker', 'Shaker', 1, 4, -16, -0.18],
      ['openHat', 'Open_Hat_mix', 'Open Hat', 2, 4, -14.1, 0.1],
      ['ride', 'Ride', 'Ride', 2, 4, -6, -0.15],
    ],
  },
  {
    id: 'house',
    name: 'Jackin House',
    color: '#22b8a6',
    added: '2026-12-25',
    effects: [grit(0.2, 0.4), glue(-14, 2)],
    pads: [
      ['kick', 'Kick_mix', 'Kick', 2, 3, -1.7, 0],
      ['rim', 'Rim', 'Rim', 1, 4, -6.5, 0.12],
      ['snare', 'Snare_mix', 'Snare', 2, 4, -5, -0.05],
      ['clap', 'Clap', 'Clap', 2, 4, -1, 0],
      ['hat', 'Hat', 'Hat', 2, 4, -4, 0.08],
      ['shaker', 'Shaker', 'Shaker', 1, 4, -13, 0.2],
      ['perc', 'Conga_mix', 'Conga', 2, 3, -8.4, -0.2],
      ['openHat', 'Open_Hat', 'Open Hat', 1, 3, -9, -0.08],
      ['ride', 'Ride', 'Ride', 1, 3, -11.5, -0.15],
    ],
  },
  {
    id: 'techno',
    name: 'Warehouse Techno',
    color: '#64748b',
    added: '2026-12-25',
    effects: [grit(0.35, 0.5), glue(-14, 2.5)],
    pads: [
      ['kick', 'Kick_mix', 'Kick', 2, 3, -3, 0],
      ['rim', 'Rim', 'Rim', 1, 4, -12.5, 0.15],
      ['clap', 'Clap', 'Clap', 2, 4, -5.5, 0],
      ['low', 'Rumble', 'Rumble', 1, 3, -14, 0],
      ['hat', 'Hat', 'Hat', 2, 4, -7, 0.08],
      ['shaker', 'Shaker', 'Shaker', 1, 4, -20, 0.2],
      ['perc', 'Perc', 'Perc', 1, 4, -15, -0.2],
      ['openHat', 'Open_Hat', 'Open Hat', 1, 3, -14, -0.06],
      ['ride', 'Ride', 'Ride', 1, 3, -16, -0.1],
    ],
  },
  {
    id: 'trap',
    name: 'Night Drive Trap',
    color: '#7c3aed',
    added: '2026-12-25',
    effects: [grit(0.25, 0.4), glue(-12, 1.8)],
    pads: [
      ['kick', 'Kick_mix', 'Kick', 2, 3, 1.7, 0],
      ['rim', 'Rim', 'Rim', 1, 4, -3.5, 0.12],
      ['snare', 'Snare_mix', 'Snare', 2, 4, -5.6, 0],
      ['clap', 'Clap_mix', 'Clap', 2, 4, -3.4, 0],
      ['low', '808', '808', 2, 2, -3.5, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 3, 4, -3, 0.08],
      ['perc', 'Perc', 'Perc', 1, 4, -7, -0.2],
      ['openHat', 'Open_Hat', 'Open Hat', 1, 3, -9, -0.06],
      ['crash', 'Crash', 'Crash', 1, 2, -11, -0.1],
    ],
  },
  {
    id: 'dry-room',
    name: 'Dry Room Breaks',
    color: '#b5654a',
    added: '2026-12-29',
    effects: [grit(0.2, 0.4), glue(-14, 2)],
    pads: [
      ['kick', 'Kick', 'Kick', 4, 4, 0.8, 0],
      ['rim', 'Side_Stick', 'Side Stick', 2, 4, -5.4, -0.05],
      ['snare', 'Snare', 'Snare', 4, 4, -0.5, 0],
      ['clap', 'Rimshot', 'Rimshot', 2, 4, -2.5, 0],
      ['ghost', 'Ghost', 'Ghost Snare', 1, 8, -3.3, -0.05],
      ['low', 'Tom', 'Floor Tom', 3, 4, -2.7, -0.15],
      ['hat', 'Hat', 'Hat', 4, 4, -6.3, 0.08],
      ['shaker', 'Loose_Hat', 'Loose Hat', 3, 4, -7.9, 0.08, { choke: 'hats' }],
      ['openHat', 'Open_Hat', 'Open Hat', 3, 4, -8.3, 0.08],
    ],
  },
  {
    id: 'circuit-808',
    name: 'Warm Circuit 808',
    color: '#e0912f',
    added: '2026-12-29',
    effects: [grit(0.3, 0.45), glue(-12, 1.8)],
    pads: [
      ['kick', 'Kick', 'Kick', 2, 3, 0.6, 0],
      ['rim', 'Rim', 'Rim', 1, 4, -7.9, 0.12],
      ['snare', 'Snare', 'Snare', 2, 4, -2.2, 0],
      ['clap', 'Clap', 'Clap', 2, 4, -2.4, 0],
      ['low', 'Bass', '808', 2, 2, 0.5, 0, { choke: '808', keys: { from: 12, to: 35, root: 31 } }],
      ['hat', 'Hat', 'Hat', 2, 4, -10.7, 0.08],
      ['shaker', 'Maraca', 'Maraca', 1, 4, -13, 0.18],
      ['perc', 'Cowbell', 'Cowbell', 1, 4, -11, -0.18],
      ['openHat', 'Open_Hat', 'Open Hat', 1, 3, -11.5, 0.08],
      ['crash', 'Cymbal', 'Cymbal', 1, 3, -11.8, -0.12],
    ],
  },
  {
    id: 'open-shell',
    name: 'Open Shell',
    color: '#4f8f8b',
    added: '2026-12-30',
    effects: [grit(0.2, 0.4), glue(-14, 2)],
    pads: [
      ['kick', 'Kick', 'Kick', 4, 4, 0.9, 0],
      ['rim', 'Side_Stick', 'Side Stick', 2, 4, -5.1, -0.05],
      ['snare', 'Main', 'Snare', 3, 6, 1.3, 0],
      ['clap', 'Ring', 'Ringing Snare', 3, 6, 0.4, 0],
      ['ghost', 'Ghost', 'Ghost Snare', 1, 8, -3.7, -0.05],
      ['hat', 'Hat', 'Hat', 4, 4, -8.0, 0.08],
      ['openHat', 'Open_Hat', 'Open Hat', 3, 4, -9.3, 0.08],
    ],
  },
].map((kit) => ({
  ...kit,
  preview: `/audio/samples/drums/kits/${kit.id}/preview.mp3`,
  pads: kit.pads.map((row) => drum(kit.id, row)),
}));

/** Files are called Drum_v1_1.flac: the layer from soft to hard, then the take. */
export const padRecordings = (pads) => pads.flatMap(({ note, sound }) => {
  const { layers, takes } = RECORDED[sound] || { layers: 1, takes: 0 };
  return LAYERS[layers].flatMap(([min, max], layer) => Array.from({ length: takes }, (_, take) => ({
    url: `/audio/samples/drums/kits/${sound}_v${layer + 1}_${take + 1}.flac`,
    midiNote: note, velocityRange: { min, max }, roundRobinIndex: take,
  })));
});

/** Every drum of every kit, to put on any pad. */
export const DRUM_SOUNDS = DRUM_KITS.flatMap((kit) => kit.pads.map((pad) => ({ ...pad, kit: kit.name })));
