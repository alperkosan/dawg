/**
 * Dev-only musical starter project ("DAWG Night Session").
 * Automatically loaded when opening the studio in development (`import.meta.env.DEV`)
 * so Channel Rack, Piano Roll, Mixer (volume/pan/EQ/insert FX), and Arrangement
 * immediately have realistic, musical, playable studio data.
 */

import { pluginRegistry } from '@/config/pluginConfig.jsx';

const makeNote = (prefix, index, step, pitch, length = 1, velocity = 100) => {
  const durationMap = (steps) => {
    if (steps <= 0.5) return '32n';
    if (steps <= 1) return '16n';
    if (steps <= 2) return '8n';
    if (steps <= 4) return '4n';
    if (steps <= 8) return '2n';
    return '1n';
  };

  return {
    id: `dev_${prefix}_${index}`,
    startTime: step,
    time: step,
    pitch,
    length,
    visualLength: length,
    duration: durationMap(length),
    velocity,
    muted: false,
  };
};

const makeEffect = (id, type, overrides = {}) => {
  const defaults = pluginRegistry[type]?.defaultSettings || {};
  const cloned =
    typeof structuredClone === 'function'
      ? structuredClone(defaults)
      : JSON.parse(JSON.stringify(defaults));

  return {
    id,
    type,
    bypass: false,
    settings: {
      ...cloned,
      ...overrides,
    },
  };
};

export function createDevStarterProjectTemplate(version = '1.0.0') {
  const mixerColors = ['#ef4444', '#3b82f6', '#f97316', '#10b981', '#14b8a6', '#f59e0b', '#a855f7', '#ec4899'];

  // 8 instruments: tight drum kit + 808 sub + Velvet Keys + Night Pluck
  const instruments = [
    {
      id: 'kick-1',
      name: 'Kick',
      type: 'sample',
      url: '/audio/samples/drums/kick.wav',
      mixerTrackId: 'track-1',
      color: '#ef4444',
    },
    {
      id: 'snare-1',
      name: 'Snare',
      type: 'sample',
      url: '/audio/samples/drums/snare.wav',
      mixerTrackId: 'track-2',
      color: '#3b82f6',
    },
    {
      id: 'clap-1',
      name: 'Clap',
      type: 'sample',
      url: '/audio/samples/drums/clap.wav',
      mixerTrackId: 'track-3',
      color: '#f97316',
    },
    {
      id: 'hihat-1',
      name: 'Hi-Hat',
      type: 'sample',
      url: '/audio/samples/drums/hihat.wav',
      mixerTrackId: 'track-4',
      color: '#10b981',
    },
    {
      id: 'openhat-1',
      name: 'Open Hat',
      type: 'sample',
      url: '/audio/samples/drums/openhat.wav',
      mixerTrackId: 'track-5',
      color: '#14b8a6',
    },
    {
      id: '808-1',
      name: '808 Sub',
      type: 'sample',
      url: '/audio/samples/drums/808.wav',
      cutItself: true,
      mixerTrackId: 'track-6',
      color: '#f59e0b',
    },
    {
      id: 'epiano-1',
      name: 'Velvet Keys',
      type: 'zenith',
      presetName: 'Midnight Rhodes',
      mixerTrackId: 'track-7',
      color: '#a855f7',
    },
    {
      id: 'pluck-1',
      name: 'Night Pluck',
      type: 'zenith',
      presetName: 'Skyline Trance Pluck',
      mixerTrackId: 'track-8',
      color: '#ec4899',
    },
  ];

  // =========================================================================
  // PATTERN 1: "Night Groove" (64 steps / 4 bars @ 126 BPM, C Minor)
  // =========================================================================

  // Kick: punchy bounce with ghost pickups
  const kickSteps = [
    [0, 122], [6, 108], [10, 114], [14, 78],
    [16, 120], [22, 102], [26, 116],
    [32, 124], [38, 106], [42, 114], [46, 82],
    [48, 122], [54, 108], [58, 118], [62, 86],
  ];
  const kickNotes = kickSteps.map(([s, v], i) => makeNote('kick', i, s, 60, 1, v));

  // Snare: crisp backbeats + subtle ghost accents
  const snareSteps = [
    [4, 114], [12, 118], [15, 52],
    [20, 112], [28, 118], [31, 48],
    [36, 116], [44, 118], [47, 56],
    [52, 114], [60, 120], [63, 62],
  ];
  const snareNotes = snareSteps.map(([s, v], i) => makeNote('snare', i, s, 60, 1, v));

  // Clap: layered emphasis on 2nd backbeats + turnaround flam
  const clapSteps = [
    [12, 98], [28, 104], [44, 98], [58, 66], [60, 110],
  ];
  const clapNotes = clapSteps.map(([s, v], i) => makeNote('clap', i, s, 60, 1, v));

  // Hi-Hat: detailed 16th-note groove with velocity contour & rapid rolls
  const hihatPattern = [
    // Bar 1
    [0, 1, 96], [2, 1, 68], [4, 1, 90], [6, 1, 62],
    [8, 1, 94], [10, 1, 70], [12, 0.5, 64], [12.5, 0.5, 76], [13, 0.5, 86], [13.5, 0.5, 96], [14, 1, 72], [15, 1, 56],
    // Bar 2
    [16, 1, 94], [18, 1, 64], [20, 1, 88], [22, 1, 60],
    [24, 1, 96], [26, 1, 72], [28, 1, 90], [29, 0.5, 62], [29.5, 0.5, 74], [30, 1, 84], [31, 1, 58],
    // Bar 3
    [32, 1, 98], [34, 1, 66], [36, 1, 90], [38, 1, 62],
    [40, 1, 94], [42, 1, 72], [44, 0.5, 60], [44.5, 0.5, 72], [45, 0.5, 84], [45.5, 0.5, 94], [46, 1, 78], [47, 1, 58],
    // Bar 4 (rising turnaround roll)
    [48, 1, 96], [50, 1, 68], [52, 1, 92], [54, 1, 64],
    [56, 1, 96], [58, 0.5, 64], [58.5, 0.5, 72], [59, 0.5, 80], [59.5, 0.5, 88],
    [60, 0.5, 92], [60.5, 0.5, 96], [61, 0.5, 100], [61.5, 0.5, 106], [62, 1, 88], [63, 1, 70],
  ];
  const hihatNotes = hihatPattern.map(([s, len, v], i) => makeNote('hh', i, s, 60, len, v));

  // Open Hat: off-beat shimmer breaths
  const openhatSteps = [
    [6, 76], [22, 72], [38, 78], [54, 82],
  ];
  const openhatNotes = openhatSteps.map(([s, v], i) => makeNote('oh', i, s, 60, 2, v));

  // 808 Sub: C Minor progression (C4=60, Ab3=56, F3=53, G3=55) tuned cleanly for 808.wav root C4
  const bassPattern = [
    // Bar 1: C
    [0, 60, 6, 114], [6, 60, 4, 100], [10, 63, 4, 106], [14, 60, 2, 92],
    // Bar 2: Ab
    [16, 56, 6, 112], [22, 56, 4, 98], [26, 58, 6, 104],
    // Bar 3: F
    [32, 53, 6, 114], [38, 53, 4, 98], [42, 56, 4, 104], [46, 55, 2, 92],
    // Bar 4: G -> C turnaround
    [48, 55, 6, 112], [54, 55, 4, 100], [58, 58, 3, 106], [61, 55, 3, 96],
  ];
  const bassNotes = bassPattern.map(([s, pitch, len, v], i) => makeNote('808', i, s, pitch, len, v));

  // Velvet Keys: lush Cm9 -> Abmaj7 -> Fm9 -> G7sus4 chord pads
  const chordSpec = [
    // Bar 1: Cm9 (C4, Eb4, G4, Bb4, D5)
    { start: 0, len: 14, pitches: [60, 63, 67, 70, 74], vel: [82, 76, 78, 72, 74] },
    // Bar 2: Abmaj7 (Ab3, C4, Eb4, G4)
    { start: 16, len: 14, pitches: [56, 60, 63, 67], vel: [80, 74, 76, 72] },
    // Bar 3: Fm9 (F3, Ab3, C4, Eb4, G4)
    { start: 32, len: 14, pitches: [53, 56, 60, 63, 67], vel: [82, 75, 76, 72, 70] },
    // Bar 4: G7sus4 -> G7 (G3, C4, D4, F4 then G3, B3, D4, F4)
    { start: 48, len: 8, pitches: [55, 60, 62, 65], vel: [80, 74, 72, 70] },
    { start: 56, len: 7, pitches: [55, 59, 62, 65], vel: [84, 78, 76, 74] },
  ];
  const epianoNotes = [];
  let epIdx = 0;
  chordSpec.forEach(({ start, len, pitches, vel }) => {
    pitches.forEach((p, pi) => {
      epianoNotes.push(makeNote('ep', epIdx++, start, p, len, vel[pi] ?? 76));
    });
  });

  // Night Pluck: syncopated melodic counter-hook in C Natural Minor
  const pluckPattern = [
    // Bar 1
    [0, 79, 2, 92], [3, 75, 1.5, 78], [6, 74, 2, 86], [10, 72, 2, 94], [14, 70, 2, 76],
    // Bar 2
    [16, 72, 2, 90], [19, 75, 1.5, 82], [22, 79, 2, 96], [26, 77, 2, 84], [30, 75, 2, 74],
    // Bar 3
    [32, 77, 2, 94], [35, 75, 1.5, 80], [38, 72, 2, 88], [42, 70, 2, 84], [46, 72, 2, 76],
    // Bar 4
    [48, 74, 2, 96], [51, 75, 1.5, 84], [54, 79, 2, 102], [58, 77, 2, 90], [60, 74, 2, 86], [62, 72, 2, 78],
  ];
  const pluckNotes = pluckPattern.map(([s, pitch, len, v], i) => makeNote('plk', i, s, pitch, len, v));

  // =========================================================================
  // PATTERN 2: "Intro / Keys" (Atmospheric breakdown for Arrangement)
  // =========================================================================
  const introHihat = hihatPattern
    .filter((_, i) => i % 2 === 0)
    .map(([s, len, v], i) => makeNote('ihh', i, s, 60, len, Math.max(40, v - 18)));
  const introEpiano = epianoNotes.map((n, i) => ({ ...n, id: `dev_iep_${i}` }));

  // =========================================================================
  // MIXER CONFIGURATION — Real studio balance, stereo panning & insert FX
  // =========================================================================
  const masterTrack = {
    id: 'master',
    name: 'Master',
    type: 'master',
    volume: -0.5,
    pan: 0,
    muted: false,
    solo: false,
    color: '#8b5cf6',
    output: null,
    sends: [],
    insertEffects: [
      makeEffect('dev-fx-master-limiter', 'Limiter', {
        ceiling: -1.0,
        release: 85,
        attack: 0.1,
        lookahead: 5,
        truePeak: 1,
      }),
    ],
    eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
  };

  const trackConfigs = [
    {
      name: 'Kick',
      volume: -1.2,
      pan: 0,
      eq: { enabled: true, lowGain: 2.0, midGain: -1.5, highGain: 0.5 },
      insertEffects: [
        makeEffect('dev-fx-kick-comp', 'Compressor', {
          threshold: -14,
          ratio: 3.5,
          attack: 0.012,
          release: 0.09,
          knee: 6,
          mix: 85,
        }),
        makeEffect('dev-fx-kick-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 28, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 65, gain: 2.4, q: 0.8, active: true },
            { id: 'band-3', type: 'peaking', frequency: 320, gain: -2.2, q: 1.4, active: true },
            { id: 'band-4', type: 'peaking', frequency: 3200, gain: 1.6, q: 1.1, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 10000, gain: 0, q: 0.71, active: false },
          ],
        }),
      ],
    },
    {
      name: 'Snare',
      volume: -2.8,
      pan: 0,
      eq: { enabled: true, lowGain: -2.0, midGain: 1.2, highGain: 1.8 },
      insertEffects: [
        makeEffect('dev-fx-snare-sat', 'Saturator', {
          distortion: 0.18,
          wet: 0.42,
          lowCutFreq: 120,
          tone: 0.15,
        }),
        makeEffect('dev-fx-snare-rev', 'ModernReverb', {
          size: 0.34,
          decay: 0.85,
          preDelay: 0.012,
          lowCut: 260,
          wet: 0.16,
        }),
      ],
    },
    {
      name: 'Clap',
      volume: -5.2,
      pan: 0.1,
      eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      insertEffects: [
        makeEffect('dev-fx-clap-rev', 'ModernReverb', {
          size: 0.48,
          decay: 1.25,
          preDelay: 0.018,
          lowCut: 300,
          wet: 0.24,
        }),
      ],
    },
    {
      name: 'Hi-Hat',
      volume: -7.5,
      pan: -0.22,
      eq: { enabled: true, lowGain: -6.0, midGain: 0, highGain: 2.2 },
      insertEffects: [
        makeEffect('dev-fx-hh-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 420, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 250, gain: -3.0, q: 0.71, active: true },
            { id: 'band-3', type: 'peaking', frequency: 1800, gain: -1.0, q: 1.0, active: true },
            { id: 'band-4', type: 'peaking', frequency: 6500, gain: 1.5, q: 1.0, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 11000, gain: 2.2, q: 0.71, active: true },
          ],
        }),
      ],
    },
    {
      name: 'Open Hat',
      volume: -9.2,
      pan: 0.28,
      eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      insertEffects: [],
    },
    {
      name: '808 Sub',
      volume: -2.4,
      pan: 0,
      eq: { enabled: true, lowGain: 1.8, midGain: -1.0, highGain: -3.0 },
      insertEffects: [
        makeEffect('dev-fx-808-sat', 'Saturator', {
          distortion: 0.22,
          wet: 0.52,
          lowCutFreq: 35,
          highCutFreq: 4500,
          tone: -0.1,
        }),
      ],
    },
    {
      name: 'Velvet Keys',
      volume: -6.0,
      pan: -0.14,
      eq: { enabled: true, lowGain: -2.5, midGain: 0.8, highGain: 1.2 },
      insertEffects: [
        makeEffect('dev-fx-keys-chorus', 'StardustChorus', {
          rate: 0.85,
          delayTime: 4.2,
          depth: 0.48,
          voices: 3,
          stereoWidth: 0.78,
          wet: 0.34,
        }),
        makeEffect('dev-fx-keys-rev', 'ModernReverb', {
          size: 0.68,
          decay: 2.35,
          damping: 0.45,
          preDelay: 0.022,
          lowCut: 180,
          wet: 0.28,
        }),
      ],
    },
    {
      name: 'Night Pluck',
      volume: -5.4,
      pan: 0.2,
      eq: { enabled: true, lowGain: -3.0, midGain: 1.5, highGain: 1.5 },
      insertEffects: [
        makeEffect('dev-fx-pluck-delay', 'ModernDelay', {
          timeLeft: 0.357, // dotted 8th @ 126 BPM
          timeRight: 0.476, // quarter @ 126 BPM
          feedbackLeft: 0.34,
          feedbackRight: 0.38,
          pingPong: 1,
          filterFreq: 5200,
          wet: 0.26,
          bpm: 126,
        }),
        makeEffect('dev-fx-pluck-rev', 'ModernReverb', {
          size: 0.54,
          decay: 1.65,
          preDelay: 0.015,
          lowCut: 240,
          wet: 0.2,
        }),
      ],
    },
  ];

  const channelTracks = Array.from({ length: 20 }, (_, i) => {
    const cfg = trackConfigs[i];
    return {
      id: `track-${i + 1}`,
      name: cfg ? cfg.name : `Channel ${i + 1}`,
      type: 'track',
      volume: cfg ? cfg.volume : 0,
      pan: cfg ? cfg.pan : 0,
      muted: false,
      solo: false,
      color: mixerColors[i % mixerColors.length],
      output: 'master',
      sends: [],
      insertEffects: cfg ? cfg.insertEffects : [],
      eq: cfg ? cfg.eq : { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
    };
  });

  const arrangementTracks = Array.from({ length: 12 }, (_, i) => ({
    id: `arr-track-${i + 1}`,
    name: i === 0 ? 'Intro / Breakdown' : i === 1 ? 'Main Groove' : `Track ${i + 1}`,
    height: 80,
    volume: 1.0,
    pan: 0,
    muted: false,
    solo: false,
    locked: false,
    collapsed: false,
  }));

  const arrangementClips = [
    {
      id: 'dev-clip-1',
      type: 'pattern',
      trackId: 'arr-track-1',
      startTime: 0,
      duration: 16, // 4 bars (beats)
      patternId: 'pattern-2',
      name: 'Intro / Keys',
      muted: false,
      locked: false,
    },
    {
      id: 'dev-clip-2',
      type: 'pattern',
      trackId: 'arr-track-2',
      startTime: 16,
      duration: 16,
      patternId: 'pattern-1',
      name: 'Night Groove',
      muted: false,
      locked: false,
    },
    {
      id: 'dev-clip-3',
      type: 'pattern',
      trackId: 'arr-track-2',
      startTime: 32,
      duration: 16,
      patternId: 'pattern-1',
      name: 'Night Groove',
      muted: false,
      locked: false,
    },
  ];

  return {
    metadata: {
      version,
      dawg_version: '0.0.0',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      bpm: 126,
      time_signature: '4/4',
      key_signature: 'Cm',
      scale: { root: 0, type: 'minor' },
    },
    instruments,
    patterns: {
      'pattern-1': {
        id: 'pattern-1',
        name: 'Night Groove',
        length: 64,
        data: {
          'kick-1': kickNotes,
          'snare-1': snareNotes,
          'clap-1': clapNotes,
          'hihat-1': hihatNotes,
          'openhat-1': openhatNotes,
          '808-1': bassNotes,
          'epiano-1': epianoNotes,
          'pluck-1': pluckNotes,
        },
        settings: {
          length: 64,
          quantization: '16n',
        },
      },
      'pattern-2': {
        id: 'pattern-2',
        name: 'Intro / Keys',
        length: 64,
        data: {
          'hihat-1': introHihat,
          'epiano-1': introEpiano,
        },
        settings: {
          length: 64,
          quantization: '16n',
        },
      },
    },
    pattern_order: ['pattern-1', 'pattern-2'],
    active_pattern_id: 'pattern-1',
    arrangement: {
      tracks: arrangementTracks,
      clips: arrangementClips,
      markers: [],
      loop_regions: [],
    },
    mixer: {
      tracks: channelTracks,
      send_channels: [],
      master: masterTrack,
    },
    timeline: {
      total_beats: 64,
      total_bars: 4,
      zoom: { x: 1, y: 1 },
      snap_mode: 'grid',
      grid_size: '1/4',
    },
    audio_assets: [],
    workspace: {
      viewMode: 'pattern',
      selectedTrackId: 'track-1',
      selectedClipIds: [],
    },
  };
}
