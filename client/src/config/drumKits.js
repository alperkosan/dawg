/**
 * Drum kits. A kit opens as channels of the rack, one per drum, that share a mixer bus: steps
 * are written in the rack and every drum keeps its own effects.
 *
 * Each drum has recordings of soft and hard hits and several takes of each, so repeated hits
 * are never the same recording. "effects" of the kit itself sit on the bus. Licences: public/audio/samples/CREDITS.md
 */
const LAYERS = {
  1: [[0, 127]],
  2: [[0, 79], [80, 127]],
  3: [[0, 59], [60, 99], [100, 127]],
  4: [[0, 45], [46, 79], [80, 107], [108, 127]],
};

/** Files are called Drum_v1_1.flac: the layer from soft to hard, then the take. */
const takes = (kit, drum, layers, perLayer) => LAYERS[layers].flatMap(([min, max], layer) => (
  Array.from({ length: perLayer }, (_, take) => ({
    url: `/audio/samples/drums/kits/${kit}/${drum}_v${layer + 1}_${take + 1}.flac`,
    note: 'C4', midiNote: 60, velocityRange: { min, max }, roundRobinIndex: take,
  }))));

const grit = (distortion, wet) => ['Saturator', { distortion, wet, driveCurve: 3, tapeWow: 0.15 }];
const eq = (highpass, [bodyHz, bodyDb], [highHz, highDb], lowpass, lowDb = 0) => ['MultiBandEQ', {
  bands: [
    { id: 'band-1', type: 'highpass', frequency: highpass, gain: 0, q: 0.71, active: true },
    { id: 'band-2', type: 'lowshelf', frequency: 120, gain: lowDb, q: 0.71, active: true },
    { id: 'band-3', type: 'peaking', frequency: bodyHz, gain: bodyDb, q: 1, active: true },
    { id: 'band-4', type: 'highshelf', frequency: highHz, gain: highDb, q: 0.71, active: true },
    { id: 'band-5', type: 'lowpass', frequency: lowpass, gain: 0, q: 0.71, active: true },
  ],
}];

/** Holds the drums of a bus together without flattening the kick. */
const glue = (threshold, ratio) => ['Compressor', { threshold, ratio, attack: 0.03, release: 0.12, knee: 8, lookahead: 0, autoMakeup: 0 }];

const BOOM_BAP = 'boom-bap';
const LOFI = 'lofi';
const HOUSE = 'house';
const TECHNO = 'techno';

export const DRUM_KITS = [
  {
    id: BOOM_BAP,
    name: 'Dusty Boom Bap',
    color: '#d97706',
    preview: `/audio/samples/drums/kits/${BOOM_BAP}/preview.mp3`,
    // `hats`: these silence each other, as one pair of cymbals does
    drums: [
      { name: 'Kick', color: '#ef4444', recordings: takes(BOOM_BAP, 'Kick', 4, 4), volume: 2, effects: [grit(0.55, 0.68), eq(22, [700, 4], [6000, 1], 12000, 2)] },
      { name: 'Snare', color: '#f97316', recordings: takes(BOOM_BAP, 'Snare', 4, 4), volume: 0, effects: [['TransientDesigner', { attack: 2 }], grit(0.5, 0.7), eq(130, [3000, 3], [6000, -2], 10000, 1)] },
      { name: 'Ghost Snare', color: '#fb923c', recordings: takes(BOOM_BAP, 'Ghost_Snare', 1, 4), volume: 0, pan: -0.05, effects: [eq(80, [1000, 1], [3000, 6], 16000)] },
      { name: 'Cross Stick', color: '#fdba74', recordings: takes(BOOM_BAP, 'Cross_Stick', 2, 4), volume: -4, pan: -0.05, effects: [] },
      { name: 'Hat', color: '#facc15', recordings: takes(BOOM_BAP, 'Hat', 4, 4), volume: 0, pan: 0.08, hats: true, effects: [eq(400, [5000, 0], [6000, -2], 11000)] },
      { name: 'Loose Hat', color: '#eab308', recordings: takes(BOOM_BAP, 'Loose_Hat', 3, 4), volume: -8, pan: 0.08, hats: true, effects: [] },
      { name: 'Open Hat', color: '#ca8a04', recordings: takes(BOOM_BAP, 'Open_Hat', 3, 3), volume: -6, pan: 0.08, hats: true, effects: [] },
      { name: 'Ride', color: '#a3e635', recordings: takes(BOOM_BAP, 'Ride', 2, 3), volume: 0, pan: -0.12, effects: [] },
      { name: 'Crash', color: '#38bdf8', recordings: takes(BOOM_BAP, 'Crash', 2, 2), volume: -8, pan: -0.15, effects: [] },
    ],
  },
  {
    id: LOFI,
    name: 'Worn Tape Lo-Fi',
    color: '#8b7bd8',
    preview: `/audio/samples/drums/kits/${LOFI}/preview.mp3`,
    // The whole kit plays off one worn record: dust, hiss and a slow drift in pitch
    effects: [grit(0.35, 0.5), ['Vinyl', { wear: 0.25, wow: 0.25, flutter: 0.15, crackle: 0.45, hiss: 0.25 }]],
    drums: [
      { name: 'Kick', color: '#ef4444', recordings: takes(LOFI, 'Kick', 3, 4), volume: -2, effects: [eq(28, [150, -4], [6000, 0], 5000, 2)] },
      { name: 'Snare', color: '#f97316', recordings: takes(LOFI, 'Snare', 3, 4), volume: -6, effects: [eq(120, [900, 1], [6000, -1], 8000)] },
      { name: 'Clap', color: '#fb7185', recordings: takes(LOFI, 'Clap', 2, 4), volume: -13, pan: 0.06, effects: [] },
      { name: 'Ghost Snare', color: '#fb923c', recordings: takes(LOFI, 'Ghost_Snare', 1, 4), volume: -6, pan: -0.05, effects: [] },
      { name: 'Rim', color: '#fdba74', recordings: takes(LOFI, 'Rim', 2, 3), volume: -7, pan: -0.1, effects: [] },
      { name: 'Hat', color: '#facc15', recordings: takes(LOFI, 'Hat', 4, 4), volume: -8, pan: 0.1, hats: true, effects: [eq(350, [3000, 0], [6000, -2], 9000)] },
      { name: 'Open Hat', color: '#ca8a04', recordings: takes(LOFI, 'Open_Hat', 2, 4), volume: -15, pan: 0.1, hats: true, effects: [eq(350, [3000, 0], [6000, -2], 9000)] },
      { name: 'Shaker', color: '#4ade80', recordings: takes(LOFI, 'Shaker', 1, 4), volume: -16, pan: -0.18, effects: [] },
      { name: 'Ride', color: '#a3e635', recordings: takes(LOFI, 'Ride', 2, 4), volume: -6, pan: -0.15, effects: [] },
    ],
  },
  {
    id: HOUSE,
    name: 'Jackin House',
    color: '#22b8a6',
    preview: `/audio/samples/drums/kits/${HOUSE}/preview.mp3`,
    effects: [grit(0.2, 0.4), glue(-14, 2)],
    drums: [
      { name: 'Kick', color: '#ef4444', recordings: takes(HOUSE, 'Kick', 2, 3), volume: -2, effects: [eq(28, [148, -3], [6000, 0], 14000, 1)] },
      { name: 'Clap', color: '#fb7185', recordings: takes(HOUSE, 'Clap', 2, 4), volume: -1, effects: [] },
      { name: 'Snare', color: '#f97316', recordings: takes(HOUSE, 'Snare', 2, 4), volume: -8.5, pan: -0.05, effects: [eq(140, [364, 2], [6000, 0], 14000)] },
      { name: 'Rim', color: '#fdba74', recordings: takes(HOUSE, 'Rim', 1, 4), volume: -6.5, pan: 0.12, effects: [] },
      { name: 'Hat', color: '#facc15', recordings: takes(HOUSE, 'Hat', 2, 4), volume: -4, pan: 0.08, hats: true, effects: [] },
      { name: 'Open Hat', color: '#ca8a04', recordings: takes(HOUSE, 'Open_Hat', 1, 3), volume: -9, pan: -0.08, hats: true, effects: [] },
      { name: 'Ride', color: '#a3e635', recordings: takes(HOUSE, 'Ride', 1, 3), volume: -11.5, pan: -0.15, effects: [] },
      { name: 'Shaker', color: '#4ade80', recordings: takes(HOUSE, 'Shaker', 1, 4), volume: -13, pan: 0.2, effects: [] },
      { name: 'Conga', color: '#38bdf8', recordings: takes(HOUSE, 'Conga', 2, 3), volume: -10, pan: -0.2, effects: [eq(120, [400, -2], [6000, 0], 12000)] },
    ],
  },
  {
    id: TECHNO,
    name: 'Warehouse Techno',
    color: '#64748b',
    preview: `/audio/samples/drums/kits/${TECHNO}/preview.mp3`,
    effects: [grit(0.35, 0.5), glue(-14, 2.5)],
    drums: [
      { name: 'Kick', color: '#ef4444', recordings: takes(TECHNO, 'Kick', 2, 3), volume: -3.5, effects: [eq(32, [500, -3], [6000, 0], 9000)] },
      { name: 'Rumble', color: '#b91c1c', recordings: takes(TECHNO, 'Rumble', 1, 3), volume: -14, effects: [] },
      { name: 'Clap', color: '#fb7185', recordings: takes(TECHNO, 'Clap', 2, 4), volume: -5.5, effects: [] },
      { name: 'Rim', color: '#fdba74', recordings: takes(TECHNO, 'Rim', 1, 4), volume: -12.5, pan: 0.15, effects: [] },
      { name: 'Hat', color: '#facc15', recordings: takes(TECHNO, 'Hat', 2, 4), volume: -7, pan: 0.08, hats: true, effects: [] },
      { name: 'Open Hat', color: '#ca8a04', recordings: takes(TECHNO, 'Open_Hat', 1, 3), volume: -14, pan: -0.06, hats: true, effects: [] },
      { name: 'Ride', color: '#a3e635', recordings: takes(TECHNO, 'Ride', 1, 3), volume: -16, pan: -0.1, effects: [] },
      { name: 'Shaker', color: '#4ade80', recordings: takes(TECHNO, 'Shaker', 1, 4), volume: -20, pan: 0.2, effects: [] },
      { name: 'Perc', color: '#38bdf8', recordings: takes(TECHNO, 'Perc', 1, 4), volume: -15, pan: -0.2, effects: [] },
    ],
  },
];

export const getDrumKit = (id) => DRUM_KITS.find((kit) => kit.id === id) || null;
