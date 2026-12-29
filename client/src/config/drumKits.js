/**
 * Drum kits. A kit is one instrument: every pad is a key with its own drum (see instruments/sample/pads.js),
 * so a beat is written in one piano roll and keeps its sense when the kit changes.
 *
 * Pads rotate through takes within each velocity range, including for synthesised hits.
 * A kit's own "effects" sit on its mixer channel; what a single drum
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
    id: 'balkan',
    name: 'Balkan 9/8 Hybrid',
    color: '#c95c36',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Davul', 'Kick', 3, 3, -4.6, 0],
      ['rim', 'Tek', 'Darbuka Tek', 3, 3, -3, -0.1],
      ['snare', 'Slap', 'Frame Slap', 3, 3, -1, 0],
      ['low', 'Dum', 'Darbuka Dum', 3, 3, -3.9, -0.1],
      ['hat', 'Hat', 'Hat', 2, 3, -6.7, 0.1],
      ['shaker', 'Def', 'Def', 2, 3, -11.3, 0.16],
      ['perc', 'Bendir', 'Bendir', 3, 3, -7.9, 0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -9.1, 0.1],
      ['crash', 'Zil', 'Zil', 2, 3, -11.4, -0.16],
    ],
  },
  {
    id: 'brush-rap',
    name: 'Brush FX Jazz Rap',
    color: '#b28b60',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Felt', 'Kick', 3, 3, -4.1, 0],
      ['rim', 'Stick', 'Stick Tap', 2, 3, -2, -0.08],
      ['snare', 'Brush', 'Brush Snare', 3, 3, -1.3, 0],
      ['ghost', 'Sweep', 'Sweep', 3, 3, -11.8, -0.1],
      ['hat', 'Hat', 'Hat', 3, 3, -8.1, 0.12],
      ['perc', 'Shell', 'Shell', 2, 3, -7.7, 0.16],
      ['openHat', 'Open', 'Open Hat', 2, 3, -8.2, 0.12],
      ['ride', 'Tip', 'Ride Tip', 2, 3, -0.4, -0.15],
    ],
  },
  {
    id: 'drill',
    name: 'Razor Drill',
    color: '#488cdb',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Punch', 'Kick', 2, 3, 0.6, 0],
      ['rim', 'Knock', 'Knock', 2, 3, -7, -0.06],
      ['snare', 'Snap', 'Snap Snare', 2, 3, -4, 0],
      ['clap', 'Stack', 'Stack Clap', 2, 3, -11.3, 0.04],
      ['low', 'Dive', 'Dive 808', 2, 2, -3.5, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 2, 4, -2.2, 0.08],
      ['perc', 'Bolt', 'Bolt', 2, 3, -12.9, -0.16],
      ['openHat', 'Open', 'Open Hat', 2, 3, -4.3, 0.08],
    ],
  },
  {
    id: 'phonk',
    name: 'Clipped Phonk',
    color: '#d44979',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Clip', 'Kick', 2, 3, -3.1, 0],
      ['rim', 'Tick', 'Tick', 2, 3, -8.8, -0.12],
      ['snare', 'Crush', 'Crush Snare', 2, 3, -10, 0],
      ['clap', 'Smack', 'Smack', 2, 3, -13.3, 0.06],
      ['hat', 'Hat', 'Hat', 2, 3, -11.8, 0.1],
      ['shaker', 'Chain', 'Chain', 2, 3, -8.8, -0.17],
      ['perc', 'Bell', 'Synth Bell', 2, 3, -12.1, 0, { choke: 'bell', keys: { from: 60, to: 84, root: 72 } }],
      ['openHat', 'Open', 'Open Hat', 2, 3, -17.4, 0.1],
    ],
  },
  {
    id: 'cinematic',
    name: 'Scoring Drums FX',
    color: '#627aa9',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Deep', 'Kick', 2, 3, -3.7, 0],
      ['rim', 'Sticks', 'Sticks', 2, 3, -8.3, -0.12],
      ['snare', 'March', 'March Snare', 3, 3, -7.2, 0],
      ['low', 'Skin', 'Big Skin', 3, 3, -9.9, -0.08],
      ['hat', 'Hat', 'Hat', 2, 3, -2.9, 0.13],
      ['perc', 'Mallet', 'High Skin', 3, 3, -11.5, 0.14],
      ['openHat', 'Open', 'Open Hat', 2, 3, -3.6, 0.13],
      ['crash', 'Impact', 'Impact', 2, 2, -10.2, 0],
      ['ride', 'Rise', 'Reverse Rise', 2, 2, -16.3, 0],
    ],
  },
  {
    id: 'objects',
    name: 'Wood & Metal FX',
    color: '#769550',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Box', 'Kick', 2, 3, -2.7, 0],
      ['rim', 'Clave', 'Clack', 2, 3, -3.3, -0.11],
      ['snare', 'Latch', 'Latch Snare', 2, 3, -2.3, 0],
      ['low', 'Tube', 'Tube', 2, 3, -4.3, 0.1],
      ['hat', 'Hat', 'Hat', 2, 3, -6.4, 0.13],
      ['shaker', 'Scrape', 'Scrape', 2, 3, -11.9, -0.18],
      ['perc', 'Block', 'Block', 2, 3, -5.9, 0.16],
      ['openHat', 'Open', 'Open Hat', 2, 3, -10, 0.13],
      ['ride', 'Spring', 'Spring', 2, 3, -10.2, -0.13],
    ],
  },
  {
    id: 'jerk',
    name: 'Jerk',
    color: '#e35586',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Pop', 'Kick', 2, 3, 1.1, 0],
      ['rim', 'Pin', 'Pin', 2, 3, -2, -0.08],
      ['snare', 'Loose', 'Loose Snare', 3, 3, -5.5, 0],
      ['clap', 'Dry', 'Dry Clap', 3, 3, -4, 0],
      ['ghost', 'Tic', 'Tic Snare', 3, 3, -2, 0.05],
      ['low', 'Pure', 'Pure 808', 2, 2, -0.4, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 3, 3, -0.8, 0.08],
      ['perc', 'Bead', 'Bead', 2, 3, -0.9, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -3.4, 0.08],
      ['ride', 'Zip', 'Zip FX', 2, 3, -13.2, -0.14],
    ],
  },
  {
    id: 'plugg',
    name: 'Plugg',
    color: '#8c86df',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Round', 'Round 808', 2, 2, -1.3, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['rim', 'Rim', 'Rim', 2, 3, -0.7, -0.08],
      ['snare', 'Accent', 'Accent Snare', 3, 3, -4.7, 0],
      ['clap', 'Hush', 'Hush Clap', 3, 3, -5.9, 0],
      ['hat', 'Hat', 'Hat', 3, 3, -1.1, 0.08],
      ['shaker', 'Maraca', 'Maraca', 2, 3, -5.4, 0.14],
      ['perc', 'Coin', 'Coin Bell', 2, 3, -10.5, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -3.4, 0.08],
      ['crash', 'Mist', 'Crash', 2, 2, -8.5, 0.1],
    ],
  },
  {
    id: 'terror-plugg',
    name: 'Terror Plugg',
    color: '#ce364f',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Shred', 'Shred 808', 2, 2, -1.7, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['rim', 'Edge', 'Edge', 2, 3, -9.4, -0.08],
      ['snare', 'Rip', 'Rip Snare', 3, 3, -9.2, 0],
      ['clap', 'Slash', 'Slash Clap', 3, 3, -7.5, 0],
      ['hat', 'Hat', 'Hat', 3, 3, -8.9, 0.08],
      ['shaker', 'Dust', 'Dust', 2, 3, -3.9, 0.14],
      ['perc', 'Alarm', 'Alarm', 2, 3, -16.2, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -12.9, 0.08],
      ['crash', 'Tear', 'Torn Crash', 2, 2, -17.9, 0.1],
    ],
  },
  {
    id: 'krush-club',
    name: 'Krush Club',
    color: '#dc54f3',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Club', 'Kick', 3, 3, 1.9, 0],
      ['rim', 'Squeak', 'Squeak', 2, 3, -14.2, -0.08],
      ['snare', 'Snap', 'Snap Snare', 3, 3, -3.6, 0],
      ['clap', 'Bits', 'Bit Clap', 3, 3, -7.1, 0],
      ['low', 'Jump', 'Jump Bass', 2, 2, -1.6, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 3, 3, 1.4, 0.08],
      ['perc', 'Vowel', 'Vowel Chop', 2, 3, -6.2, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -0.1, 0.08],
      ['ride', 'Flick', 'Flick', 2, 3, -1.1, -0.14],
    ],
  },
  {
    id: 'warehouse-uk',
    name: 'Warehouse UK',
    color: '#669eb8',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Gate', 'Kick', 2, 3, 0.9, 0],
      ['rim', 'Rail', 'Rail', 2, 3, -2.2, -0.08],
      ['snare', 'Wire', 'Wire Snare', 3, 3, -4.3, 0],
      ['clap', 'Crack', 'Crack Clap', 3, 3, -6.6, 0],
      ['low', 'Steel', 'Steel Reese', 2, 2, 2.6, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 3, 3, 2, 0.08],
      ['shaker', 'Ratchet', 'Ratchet', 2, 3, -10.2, 0.14],
      ['perc', 'Tank', 'Tank', 2, 3, -3.9, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -1.2, 0.08],
    ],
  },
  {
    id: 'bruxaria',
    name: 'Bruxaria / Baile',
    color: '#ed8039',
    added: '2026-12-29',
    effects: [],
    pads: [
      ['kick', 'Stomp', 'Kick', 2, 3, 0.6, 0],
      ['snare', 'Caixa', 'Caixa', 3, 3, -8.6, 0],
      ['clap', 'Palm', 'Palm', 3, 3, -4.4, 0],
      ['low', 'Burst', 'Burst Bass', 2, 2, -1.6, 0, { choke: '808', keys: { from: 12, to: 35, root: 24 } }],
      ['hat', 'Hat', 'Hat', 3, 3, 1.1, 0.08],
      ['shaker', 'High', 'High Drum', 3, 3, -5.9, 0.14],
      ['perc', 'Deep', 'Low Drum', 3, 3, -4.5, -0.12],
      ['openHat', 'Open', 'Open Hat', 2, 3, -2, 0.08],
      ['crash', 'Horn', 'Horn', 2, 2, -6.7, 0.1],
      ['ride', 'Tuin', 'Tuin', 2, 3, -16, -0.14],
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
