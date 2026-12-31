/**
 * Dev-only full-length Gunna Type Beat starter project ("WUNNA Drip").
 *
 * 132 BPM • D Natural Minor (Dm9 -> Bbmaj7 -> Gm7 -> A7b9)
 * 10 Studio Channels (Studio Sampler Acoustic Nylon Guitar + DAWG Nova Spinz 808 /
 * Felt Lo-Fi Piano / Nexus Glass Bell / Angelic Choir Pad + Crisp Atlanta Trap Drums)
 * 6 Distinct 8-Bar (128-step) Patterns arranged into a full 64-Bar (~1:56) Song
 * with realistic Mixer gain staging, stereo panning, EQ, and tempo-synced Insert FX.
 */

import { ENGINE as ORIGINAL_ROOM } from '@/lib/audio/effects/reverb/rules';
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
    id: `gunna_${prefix}_${index}`,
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
  const defaults = type === 'ModernReverb' ? ORIGINAL_ROOM : pluginRegistry[type]?.defaultSettings || {};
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

const NYLON_MULTISAMPLES = [
  { url: '/audio/samples/instruments/nylon/C2.wav', note: 'C2', midiNote: 36 },
  { url: '/audio/samples/instruments/nylon/F2.wav', note: 'F2', midiNote: 41 },
  { url: '/audio/samples/instruments/nylon/C3.wav', note: 'C3', midiNote: 48 },
  { url: '/audio/samples/instruments/nylon/F3.wav', note: 'F3', midiNote: 53 },
  { url: '/audio/samples/instruments/nylon/C4.wav', note: 'C4', midiNote: 60 },
  { url: '/audio/samples/instruments/nylon/F4.wav', note: 'F4', midiNote: 65 },
  { url: '/audio/samples/instruments/nylon/C5.wav', note: 'C5', midiNote: 72 },
  { url: '/audio/samples/instruments/nylon/F5.wav', note: 'F5', midiNote: 77 },
  { url: '/audio/samples/instruments/nylon/C6.wav', note: 'C6', midiNote: 84 },
];

export function createDevStarterProjectTemplate(version = '1.0.0') {
  const BPM = 132;
  const mixerColors = [
    '#ef4444', // Kick
    '#f97316', // Clap
    '#eab308', // Rim
    '#10b981', // Hi-Hat
    '#14b8a6', // Open Hat
    '#dc2626', // Spinz 808
    '#22c55e', // Nylon Guitar
    '#a855f7', // Felt Piano
    '#38bdf8', // Glass Bell
    '#8b5cf6', // Choir Atmos
  ];

  // =========================================================================
  // 10 STUDIO INSTRUMENTS (Gunna / Wheezy / Turbo Atlanta Trap Rig)
  // =========================================================================
  const instruments = [
    {
      id: 'kick-1',
      name: 'Punch Kick',
      type: 'sample',
      url: '/audio/samples/drums/kick.wav',
      mixerTrackId: 'track-1',
      color: mixerColors[0],
    },
    {
      id: 'clap-1',
      name: 'Trap Clap',
      type: 'sample',
      url: '/audio/samples/drums/clap.wav',
      mixerTrackId: 'track-2',
      color: mixerColors[1],
    },
    {
      id: 'rim-1',
      name: 'Dry Rim',
      type: 'sample',
      url: '/audio/samples/drums/rim.wav',
      mixerTrackId: 'track-3',
      color: mixerColors[2],
    },
    {
      id: 'hihat-1',
      name: 'Trap Hi-Hat',
      type: 'sample',
      url: '/audio/samples/drums/hihat.wav',
      mixerTrackId: 'track-4',
      color: mixerColors[3],
    },
    {
      id: 'openhat-1',
      name: 'Open Hat',
      type: 'sample',
      url: '/audio/samples/drums/openhat.wav',
      mixerTrackId: 'track-5',
      color: mixerColors[4],
    },
    {
      id: '808-1',
      name: 'Sub 808',
      type: 'zenith',
      presetName: 'Spinz 808 Sub',
      mixerTrackId: 'track-6',
      color: mixerColors[5],
    },
    {
      id: 'nylon-1',
      name: 'Nylon Guitar',
      type: 'sample',
      multiSamples: NYLON_MULTISAMPLES,
      mixerTrackId: 'track-7',
      color: mixerColors[6],
    },
    {
      id: 'keys-1',
      name: 'Felt Piano',
      type: 'zenith',
      presetName: 'Felt Lo-Fi Piano',
      mixerTrackId: 'track-8',
      color: mixerColors[7],
    },
    {
      id: 'bell-1',
      name: 'Glass Bell',
      type: 'zenith',
      presetName: 'Nexus Glass Bell',
      mixerTrackId: 'track-9',
      color: mixerColors[8],
    },
    {
      id: 'choir-1',
      name: 'Choir',
      type: 'zenith',
      presetName: 'Angelic Choir Pad',
      mixerTrackId: 'track-10',
      color: mixerColors[9],
    },
  ];

  // =========================================================================
  // MELODIC BUILDING BLOCKS — 8 BARS (128 STEPS) IN D MINOR
  // Progression: Dm9 (Bars 1-2) -> Bbmaj7 (Bars 3-4) -> Gm7 (Bars 5-6) -> A7b9 (Bars 7-8)
  // =========================================================================

  // 1. Acoustic Nylon Guitar: hypnotic Spanish/Wheezy picked arpeggio across 8 bars
  const nylonPattern = [
    // Bar 1 (Dm9: D3=50, A3=57, D4=62, E4=64, F4=65, A4=69)
    [0, 50, 4, 102], [2, 57, 3, 86], [4, 62, 3, 94], [6, 65, 3, 98],
    [8, 69, 4, 92], [10, 65, 2, 80], [12, 64, 3, 88], [14, 62, 2, 82],
    // Bar 2 (Dm9 resolve + top grace note C5=72)
    [16, 50, 4, 98], [18, 57, 3, 84], [20, 62, 3, 92], [22, 65, 3, 96],
    [24, 72, 4, 96], [26, 69, 2, 84], [28, 65, 3, 88], [30, 64, 2, 78],

    // Bar 3 (Bbmaj7: Bb2=46, F3=53, A3=57, D4=62, F4=65, A4=69)
    [32, 46, 4, 104], [34, 53, 3, 86], [36, 57, 3, 92], [38, 62, 3, 98],
    [40, 65, 4, 94], [42, 62, 2, 82], [44, 69, 3, 92], [46, 65, 2, 80],
    // Bar 4 (Bbmaj7 variation -> G4=67 pickup)
    [48, 46, 4, 100], [50, 53, 3, 84], [52, 57, 3, 90], [54, 62, 3, 94],
    [56, 69, 4, 96], [58, 67, 2, 86], [60, 65, 3, 90], [62, 62, 2, 82],

    // Bar 5 (Gm7: G2=43, D3=50, G3=55, Bb3=58, D4=62, F4=65)
    [64, 43, 4, 102], [66, 50, 3, 86], [68, 55, 3, 92], [70, 58, 3, 96],
    [72, 62, 4, 94], [74, 58, 2, 80], [76, 65, 3, 90], [78, 62, 2, 82],
    // Bar 6 (Gm7 lift -> G4=67 -> F4=65)
    [80, 43, 4, 98], [82, 50, 3, 84], [84, 55, 3, 90], [86, 58, 3, 94],
    [88, 67, 4, 96], [90, 65, 2, 84], [92, 62, 3, 88], [94, 58, 2, 78],

    // Bar 7 (A7sus4 -> A7b9 Spanish tension: A2=45, E3=52, A3=57, C#4=61, E4=64, Bb4=70)
    [96, 45, 4, 102], [98, 52, 3, 86], [100, 57, 3, 92], [102, 62, 3, 96],
    [104, 61, 4, 98], [106, 64, 2, 84], [108, 67, 3, 92], [110, 64, 2, 82],
    // Bar 8 (Dark flamenco turnaround resolving back to Dm)
    [112, 45, 4, 100], [114, 52, 3, 86], [116, 61, 3, 96], [118, 64, 3, 94],
    [120, 70, 3, 100], [123, 69, 2, 90], [125, 67, 1.5, 86], [126.5, 64, 1.5, 82],
  ];
  const makeNylonNotes = (tag) =>
    nylonPattern.map(([s, p, len, v], i) => makeNote(`nyl_${tag}`, i, s, p, len, v));

  // 2. Felt Lo-Fi Piano: warm dark minor chord beds supporting the guitar
  const keysChordDefs = [
    // Bars 1-2: Dm9
    { step: 0, dur: 14, notes: [50, 57, 60, 64, 65], vel: 76 },
    { step: 16, dur: 14, notes: [50, 57, 62, 65, 69], vel: 72 },
    // Bars 3-4: Bbmaj7
    { step: 32, dur: 14, notes: [46, 53, 57, 62, 65], vel: 78 },
    { step: 48, dur: 14, notes: [46, 53, 58, 62, 69], vel: 74 },
    // Bars 5-6: Gm7
    { step: 64, dur: 14, notes: [43, 50, 55, 58, 65], vel: 76 },
    { step: 80, dur: 14, notes: [43, 50, 58, 62, 67], vel: 72 },
    // Bars 7-8: A7sus4 -> A7(b9)
    { step: 96, dur: 14, notes: [45, 52, 57, 62, 67], vel: 78 },
    { step: 112, dur: 14, notes: [45, 52, 57, 61, 70], vel: 80 },
  ];
  const makeKeysNotes = (tag, velScale = 1) => {
    const out = [];
    let idx = 0;
    keysChordDefs.forEach((c) => {
      c.notes.forEach((p, nIdx) => {
        out.push(
          makeNote(
            `keys_${tag}`,
            idx++,
            c.step + nIdx * 0.125,
            p,
            c.dur - nIdx * 0.125,
            Math.round((c.vel - nIdx * 3) * velScale)
          )
        );
      });
    });
    return out;
  };

  // 3. Nexus Glass Bell: haunted, spacious Wheezy top-line counter-melody
  const hookBellPattern = [
    // Bars 1-2 (Dm)
    [0, 81, 4, 82], [6, 77, 4, 74], [12, 76, 4, 78], [24, 74, 6, 76],
    // Bars 3-4 (Bb)
    [32, 77, 4, 84], [38, 81, 4, 78], [46, 79, 4, 74], [56, 74, 6, 76],
    // Bars 5-6 (Gm)
    [64, 79, 4, 82], [70, 77, 4, 76], [76, 74, 4, 78], [88, 70, 6, 74],
    // Bars 7-8 (A7b9 tension)
    [96, 76, 4, 80], [104, 73, 4, 84], [112, 76, 4, 78], [120, 82, 4, 86], [124, 81, 4, 78],
  ];
  const makeHookBell = (tag) =>
    hookBellPattern.map(([s, p, len, v], i) => makeNote(`bell_${tag}`, i, s, p, len, v));

  // Sparse bell accents for Verse 1B (leaves huge vocal pocket)
  const verseBellPattern = [
    [0, 81, 4, 70], [28, 76, 4, 66],
    [64, 79, 4, 72], [92, 74, 4, 66],
    [120, 82, 4, 74], [124, 81, 4, 68],
  ];
  const makeVerseBell = (tag) =>
    verseBellPattern.map(([s, p, len, v], i) => makeNote(`vbell_${tag}`, i, s, p, len, v));

  // Final Hook high-energy bell shimmer (adds octave sparkle on Bar 2, 4, 6, 8)
  const finalBellPattern = [
    ...hookBellPattern,
    [16, 86, 4, 72], [48, 86, 4, 74], [80, 82, 4, 72], [116, 85, 4, 76],
  ];
  const makeFinalBell = (tag) =>
    finalBellPattern.map(([s, p, len, v], i) => makeNote(`fbell_${tag}`, i, s, p, len, v));

  // 4. Angelic Choir Pad: lush wide WUNNA atmosphere
  const choirDefs = [
    { step: 0, dur: 30, notes: [50, 57, 65, 69], vel: 74 },
    { step: 32, dur: 30, notes: [46, 53, 62, 65], vel: 76 },
    { step: 64, dur: 30, notes: [43, 50, 58, 62], vel: 74 },
    { step: 96, dur: 30, notes: [45, 52, 61, 67], vel: 78 },
  ];
  const makeChoirNotes = (tag, velScale = 1) => {
    const out = [];
    let idx = 0;
    choirDefs.forEach((c) => {
      c.notes.forEach((p) => {
        out.push(makeNote(`choir_${tag}`, idx++, c.step, p, c.dur, Math.round(c.vel * velScale)));
      });
    });
    return out;
  };

  // =========================================================================
  // ATLANTA TRAP RHYTHM SECTION (HALF-TIME @ 132 BPM, 128 STEPS / 8 BARS)
  // =========================================================================

  // 5. Spinz 808 Sub (DAWG Nova mono portamento): D3=50 (-> D2 73Hz), Bb2=46, G2=43, A2=45 + octave pops!
  const hook808Pattern = [
    // Bars 1-2 (Dm)
    [0, 50, 6, 118], [6, 50, 4, 102], [14, 53, 2, 106],
    [16, 50, 6, 116], [26, 62, 2.5, 108], [28, 50, 4, 112], // octave pop glide!
    // Bars 3-4 (Bb)
    [32, 46, 6, 118], [38, 46, 4, 100], [46, 50, 2, 104],
    [48, 46, 6, 116], [58, 58, 2.5, 108], [60, 46, 4, 112],
    // Bars 5-6 (Gm)
    [64, 43, 6, 118], [70, 43, 4, 102], [78, 46, 2, 104],
    [80, 43, 6, 116], [90, 55, 2.5, 106], [92, 43, 4, 110],
    // Bars 7-8 (A -> turnaround slide)
    [96, 45, 6, 118], [102, 45, 4, 102], [110, 46, 2, 108],
    [112, 45, 6, 116], [120, 57, 2.5, 110], [122, 55, 2.5, 106], [124, 52, 4, 112],
  ];
  const makeHook808 = (tag) =>
    hook808Pattern.map(([s, p, len, v], i) => makeNote(`808_${tag}`, i, s, p, len, v));

  // Cleaner, deeper Verse 808 (extra space for rap flow)
  const verse808Pattern = [
    [0, 50, 6, 114], [10, 50, 4, 98], [16, 50, 6, 112], [28, 53, 4, 102],
    [32, 46, 6, 114], [42, 46, 4, 98], [48, 46, 6, 112], [60, 50, 4, 102],
    [64, 43, 6, 114], [74, 43, 4, 98], [80, 43, 6, 112], [92, 46, 4, 102],
    [96, 45, 6, 114], [106, 45, 4, 100], [112, 45, 6, 112], [122, 57, 2.5, 108], [124, 45, 4, 110],
  ];
  const makeVerse808 = (tag) =>
    verse808Pattern.map(([s, p, len, v], i) => makeNote(`v808_${tag}`, i, s, p, len, v));

  // 6. Punch Kick: selective hard-hitting kicks reinforcing key 808 hits
  const hookKickSteps = [
    [0, 122], [6, 108], [16, 120], [28, 112],
    [32, 122], [38, 106], [48, 120], [58, 94], [60, 114],
    [64, 122], [70, 108], [80, 120], [92, 112],
    [96, 122], [102, 106], [112, 120], [120, 110], [124, 116],
  ];
  const makeHookKick = (tag) =>
    hookKickSteps.map(([s, v], i) => makeNote(`kick_${tag}`, i, s, 60, 1, v));

  // 7. Trap Clap: signature half-time clap on beat 3 of every bar (steps 8, 24, 40, ...)
  const makeTrapClap = (tag, withTurnaround = true) => {
    const steps = [];
    for (let bar = 0; bar < 8; bar++) {
      steps.push([bar * 16 + 8, 116]);
    }
    if (withTurnaround) {
      steps.push([126, 86]); // quick pre-drop flam
    }
    return steps.map(([s, v], i) => makeNote(`clap_${tag}`, i, s, 60, 1, v));
  };

  // 8. Dry Rim Bounce: Atlanta syncopated perk pocket
  const makeRimBounce = (tag, sparse = false) => {
    const steps = [];
    for (let bar = 0; bar < 8; bar++) {
      const b = bar * 16;
      if (!sparse) {
        steps.push([b + 6, 82], [b + 14, 92]);
        if (bar % 2 === 1) steps.push([b + 11, 66]);
      } else {
        if (bar % 2 === 1) steps.push([b + 6, 76], [b + 14, 88]);
      }
    }
    return steps.map(([s, v], i) => makeNote(`rim_${tag}`, i, s, 60, 1, v));
  };

  // 9. Trap Hi-Hat: bouncy 2-step + pitch-varied 32nd-note Gunna rolls!
  const makeTrapHiHat = (tag, intensity = 'hook') => {
    const notes = [];
    let idx = 0;
    for (let bar = 0; bar < 8; bar++) {
      const b = bar * 16;
      // Base bouncy 2-step (even steps)
      for (let s = 0; s < 16; s += 2) {
        // Skip steps replaced by rapid rolls
        if (bar % 2 === 0 && s === 12) continue;
        if (bar % 2 === 1 && (s === 6 || s === 14)) continue;
        if (intensity === 'final' && bar === 7 && s >= 10) continue;

        const accent = s === 0 || s === 8 ? 96 : s === 4 || s === 12 ? 84 : 68;
        notes.push(makeNote(`hh_${tag}`, idx++, b + s, 60, 1, accent));
      }

      // Even bars: classic crisp triplet/32nd roll leading into bar end (step 12..13.5)
      if (bar % 2 === 0) {
        const rollPitches = intensity === 'verse' ? [60, 60, 58, 58] : [60, 60, 58, 57];
        rollPitches.forEach((p, r) => {
          notes.push(makeNote(`hh_${tag}`, idx++, b + 12 + r * 0.5, p, 0.5, 64 + r * 9));
        });
      }

      // Odd bars: signature Wheezy double-step bounce at step 6 + descending roll at step 14
      if (bar % 2 === 1) {
        notes.push(makeNote(`hh_${tag}`, idx++, b + 6, 62, 0.5, 80));
        notes.push(makeNote(`hh_${tag}`, idx++, b + 6.5, 60, 0.5, 70));
        notes.push(makeNote(`hh_${tag}`, idx++, b + 7, 58, 1, 76));

        if (!(intensity === 'final' && bar === 7)) {
          [60, 58, 57, 55].forEach((p, r) => {
            notes.push(makeNote(`hh_${tag}`, idx++, b + 14 + r * 0.5, p, 0.5, 62 + r * 10));
          });
        }
      }

      // Final Hook Bar 8: explosive rising & falling rapid trap roll turnaround!
      if (intensity === 'final' && bar === 7) {
        const finaleSteps = [
          [10, 60, 74], [10.5, 62, 80], [11, 64, 86], [11.5, 62, 82],
          [12, 60, 88], [12.5, 60, 92], [13, 58, 96], [13.5, 58, 100],
          [14, 57, 102], [14.5, 55, 96], [15, 53, 92], [15.5, 55, 88],
        ];
        finaleSteps.forEach(([offset, p, v]) => {
          notes.push(makeNote(`hh_${tag}`, idx++, b + offset, p, 0.5, v));
        });
      }
    }
    return notes;
  };

  // 10. Open Hat: off-beat breath accents on steps 4, 20, 36, ...
  const makeOpenHat = (tag, everyBar = true) => {
    const steps = [];
    for (let bar = 0; bar < 8; bar++) {
      if (everyBar || bar % 2 === 0) {
        steps.push([bar * 16 + 4, 78]);
      }
    }
    return steps.map(([s, v], i) => makeNote(`oh_${tag}`, i, s, 60, 2, v));
  };

  // =========================================================================
  // 6 DISTINCT 8-BAR (128-STEP) PATTERNS
  // =========================================================================
  const patterns = {
    // Pattern 1: Intro / Outro (Nylon Guitar + Lush Choir Atmos + subtle Rim pickup on Bar 8)
    'pattern-1': {
      id: 'pattern-1',
      name: 'Intro — Guitar & Atmos',
      length: 128,
      data: {
        'nylon-1': makeNylonNotes('p1'),
        'choir-1': makeChoirNotes('p1', 0.92),
        'rim-1': [
          makeNote('rim_p1', 0, 118, 60, 1, 72),
          makeNote('rim_p1', 1, 126, 60, 1, 88),
        ],
      },
      settings: { length: 128, quantization: '16n' },
    },

    // Pattern 2 (ACTIVE ON LAUNCH): Main Hook — Full Drip (all 10 channels!)
    'pattern-2': {
      id: 'pattern-2',
      name: 'Main Hook — Full Drip',
      length: 128,
      data: {
        'kick-1': makeHookKick('p2'),
        'clap-1': makeTrapClap('p2', true),
        'rim-1': makeRimBounce('p2', false),
        'hihat-1': makeTrapHiHat('p2', 'hook'),
        'openhat-1': makeOpenHat('p2', true),
        '808-1': makeHook808('p2'),
        'nylon-1': makeNylonNotes('p2'),
        'keys-1': makeKeysNotes('p2', 0.95),
        'bell-1': makeHookBell('p2'),
        'choir-1': makeChoirNotes('p2', 0.85),
      },
      settings: { length: 128, quantization: '16n' },
    },

    // Pattern 3: Verse 1A — Pocket (stripped back for clean rap vocals)
    'pattern-3': {
      id: 'pattern-3',
      name: 'Verse A — Pocket',
      length: 128,
      data: {
        'clap-1': makeTrapClap('p3', false),
        'rim-1': makeRimBounce('p3', false),
        'hihat-1': makeTrapHiHat('p3', 'verse'),
        '808-1': makeVerse808('p3'),
        'nylon-1': makeNylonNotes('p3'),
        'keys-1': makeKeysNotes('p3', 0.8),
      },
      settings: { length: 128, quantization: '16n' },
    },

    // Pattern 4: Verse 1B — Bounce Escalation (Kick + Open Hat + sparse Glass Bell return)
    'pattern-4': {
      id: 'pattern-4',
      name: 'Verse B — Escalation',
      length: 128,
      data: {
        'kick-1': makeHookKick('p4'),
        'clap-1': makeTrapClap('p4', true),
        'rim-1': makeRimBounce('p4', false),
        'hihat-1': makeTrapHiHat('p4', 'hook'),
        'openhat-1': makeOpenHat('p4', false),
        '808-1': makeHook808('p4'),
        'nylon-1': makeNylonNotes('p4'),
        'keys-1': makeKeysNotes('p4', 0.9),
        'bell-1': makeVerseBell('p4'),
      },
      settings: { length: 128, quantization: '16n' },
    },

    // Pattern 5: Midnight Bridge / Breakdown (drums drop out, cinematic strings/choir/bells bloom)
    'pattern-5': {
      id: 'pattern-5',
      name: 'Midnight Bridge',
      length: 128,
      data: {
        'nylon-1': makeNylonNotes('p5'),
        'keys-1': makeKeysNotes('p5', 1.0),
        'bell-1': makeHookBell('p5'),
        'choir-1': makeChoirNotes('p5', 1.0),
        'rim-1': makeRimBounce('p5', true),
        'openhat-1': [
          makeNote('oh_p5', 0, 100, 60, 2, 68),
          makeNote('oh_p5', 1, 116, 60, 2, 76),
        ],
      },
      settings: { length: 128, quantization: '16n' },
    },

    // Pattern 6: Final Hook — Max Bounce (high-octave Bell sparkle + rapid 32nd-note Hi-Hat finale)
    'pattern-6': {
      id: 'pattern-6',
      name: 'Final Hook — Max Bounce',
      length: 128,
      data: {
        'kick-1': makeHookKick('p6'),
        'clap-1': makeTrapClap('p6', true),
        'rim-1': makeRimBounce('p6', false),
        'hihat-1': makeTrapHiHat('p6', 'final'),
        'openhat-1': makeOpenHat('p6', true),
        '808-1': makeHook808('p6'),
        'nylon-1': makeNylonNotes('p6'),
        'keys-1': makeKeysNotes('p6', 1.0),
        'bell-1': makeFinalBell('p6'),
        'choir-1': makeChoirNotes('p6', 0.95),
      },
      settings: { length: 128, quantization: '16n' },
    },
  };

  // =========================================================================
  // FULL STUDIO MIXER (10 MIXED CHANNELS + MASTER GLUE & LIMITER)
  // =========================================================================
  const masterTrack = {
    id: 'master',
    name: 'Master',
    type: 'master',
    volume: -0.4,
    pan: 0,
    muted: false,
    solo: false,
    color: '#6b7280',
    insertEffects: [
      makeEffect('gunna-fx-master-comp', 'Compressor', {
        threshold: -11,
        ratio: 2.2,
        attack: 0.02,
        release: 0.14,
        knee: 8,
        mix: 60,
      }),
      makeEffect('gunna-fx-master-lim', 'Limiter', {
        ceiling: -0.3,
        hold: 0,
        placed: true,
        release: 110,
        attack: 0.15,
        lookahead: 3,
        mode: 0,
        truePeak: 1,
      }),
    ],
    eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
  };

  const trackConfigs = [
    {
      name: 'Punch Kick',
      volume: -1.0,
      pan: 0,
      eq: { enabled: true, lowGain: 2.2, midGain: -1.8, highGain: 0.6 },
      insertEffects: [
        makeEffect('gunna-fx-kick-comp', 'Compressor', {
          threshold: -13,
          ratio: 3.5,
          attack: 0.01,
          release: 0.085,
          knee: 6,
          mix: 82,
        }),
        makeEffect('gunna-fx-kick-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 28, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 62, gain: 2.2, q: 0.8, active: true },
            { id: 'band-3', type: 'peaking', frequency: 290, gain: -2.4, q: 1.4, active: true },
            { id: 'band-4', type: 'peaking', frequency: 3400, gain: 1.4, q: 1.1, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 10000, gain: 0, q: 0.71, active: false },
          ],
        }),
      ],
    },
    {
      name: 'Trap Clap',
      volume: -3.2,
      pan: 0,
      eq: { enabled: true, lowGain: -3.0, midGain: 1.4, highGain: 1.8 },
      insertEffects: [
        makeEffect('gunna-fx-clap-sat', 'Saturator', {
          distortion: 0.14,
          wet: 0.35,
          lowCutFreq: 160,
          tone: 0.2,
        }),
        makeEffect('gunna-fx-clap-rev', 'ModernReverb', {
          size: 0.44,
          decay: 1.15,
          preDelay: 0.015,
          lowCut: 280,
          wet: 0.2,
        }),
      ],
    },
    {
      name: 'Dry Rim',
      volume: -6.2,
      pan: 0.16,
      eq: { enabled: true, lowGain: -4.0, midGain: 1.6, highGain: 1.0 },
      insertEffects: [
        makeEffect('gunna-fx-rim-rev', 'ModernReverb', {
          size: 0.36,
          decay: 0.85,
          preDelay: 0.012,
          lowCut: 320,
          wet: 0.18,
        }),
      ],
    },
    {
      name: 'Trap Hi-Hat',
      volume: -7.2,
      pan: -0.22,
      eq: { enabled: true, lowGain: -6.0, midGain: -0.8, highGain: 2.4 },
      insertEffects: [
        makeEffect('gunna-fx-hh-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 480, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 300, gain: -3.0, q: 0.71, active: true },
            { id: 'band-3', type: 'peaking', frequency: 2200, gain: -1.0, q: 1.0, active: true },
            { id: 'band-4', type: 'peaking', frequency: 7500, gain: 1.6, q: 1.0, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 11500, gain: 2.2, q: 0.71, active: true },
          ],
        }),
      ],
    },
    {
      name: 'Open Hat',
      volume: -8.8,
      pan: 0.28,
      eq: { enabled: true, lowGain: -5.0, midGain: 0, highGain: 1.5 },
      insertEffects: [],
    },
    {
      name: 'Sub 808',
      volume: -1.8,
      pan: 0,
      eq: { enabled: true, lowGain: 2.2, midGain: -0.8, highGain: -3.2 },
      insertEffects: [
        makeEffect('gunna-fx-808-sat', 'Saturator', {
          distortion: 0.24,
          wet: 0.48,
          lowCutFreq: 32,
          highCutFreq: 4200,
          tone: -0.12,
        }),
      ],
    },
    {
      name: 'Nylon Guitar',
      volume: -4.2,
      pan: -0.18,
      eq: { enabled: true, lowGain: -2.4, midGain: 1.2, highGain: 1.8 },
      insertEffects: [
        makeEffect('gunna-fx-nylon-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 135, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 220, gain: -1.6, q: 0.8, active: true },
            { id: 'band-3', type: 'peaking', frequency: 950, gain: 0.8, q: 1.0, active: true },
            { id: 'band-4', type: 'peaking', frequency: 3600, gain: 2.0, q: 1.1, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 9500, gain: 1.4, q: 0.71, active: true },
          ],
        }),
        makeEffect('gunna-fx-nylon-chorus', 'StardustChorus', {
          steady: 1,
          rate: 0.65,
          delayTime: 3.8,
          depth: 0.34,
          voices: 3,
          stereoWidth: 0.72,
          wet: 0.22,
        }),
        makeEffect('gunna-fx-nylon-rev', 'ModernReverb', {
          size: 0.66,
          decay: 2.1,
          damping: 0.42,
          preDelay: 0.02,
          lowCut: 220,
          wet: 0.26,
        }),
      ],
    },
    {
      name: 'Felt Piano',
      volume: -6.4,
      pan: 0.16,
      eq: { enabled: true, lowGain: -3.2, midGain: 0.8, highGain: -0.6 },
      insertEffects: [
        makeEffect('gunna-fx-keys-rev', 'ModernReverb', {
          size: 0.62,
          decay: 2.2,
          damping: 0.5,
          preDelay: 0.022,
          lowCut: 240,
          wet: 0.24,
        }),
      ],
    },
    {
      name: 'Glass Bell',
      volume: -7.0,
      pan: 0.26,
      eq: { enabled: true, lowGain: -5.0, midGain: 0.5, highGain: 2.2 },
      insertEffects: [
        makeEffect('gunna-fx-bell-delay', 'ModernDelay', {
          engine: 0, tempoSync: 0, noteDivision: 3, lowCut: 0, duck: 0,
          timing: 1,
          timeLeft: 0.341, // dotted 8th @ 132 BPM
          timeRight: 0.455, // quarter @ 132 BPM
          feedbackLeft: 0.36,
          feedbackRight: 0.4,
          pingPong: 1,
          filterFreq: 5600,
          wet: 0.26,
          bpm: BPM,
        }),
      ],
    },
    {
      name: 'Choir',
      volume: -8.6,
      pan: 0,
      eq: { enabled: true, lowGain: -6.0, midGain: 0.6, highGain: 1.8 },
      insertEffects: [
        makeEffect('gunna-fx-choir-eq', 'MultiBandEQ', {
          bands: [
            { id: 'band-1', type: 'highpass', frequency: 240, gain: 0, q: 0.71, active: true },
            { id: 'band-2', type: 'lowshelf', frequency: 320, gain: -2.0, q: 0.71, active: true },
            { id: 'band-3', type: 'peaking', frequency: 1400, gain: 1.0, q: 1.0, active: true },
            { id: 'band-4', type: 'peaking', frequency: 4800, gain: 1.2, q: 1.0, active: true },
            { id: 'band-5', type: 'highshelf', frequency: 10000, gain: 1.6, q: 0.71, active: true },
          ],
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

  // =========================================================================
  // FULL 64-BAR (256-BEAT ≈ 1:56) SONG ARRANGEMENT
  // Intro -> Hook 1 -> Verse 1A -> Verse 1B -> Bridge -> Hook 2 -> Final Hook -> Outro
  // =========================================================================
  const trackNames = [
    'Intro / Outro',
    'Main Hook',
    'Verse A (Pocket)',
    'Verse B (Build)',
    'Midnight Bridge',
    'Final Hook',
  ];

  const arrangementTrackColors = ['#22c55e', '#f43f5e', '#3b82f6', '#06b6d4', '#a855f7', '#f97316'];

  const arrangementTracks = Array.from({ length: 12 }, (_, i) => ({
    id: `arr-track-${i + 1}`,
    name: trackNames[i] || `Track ${i + 1}`,
    color: arrangementTrackColors[i % arrangementTrackColors.length],
    height: 80,
    volume: 1.0,
    pan: 0,
    muted: false,
    solo: false,
    locked: false,
    collapsed: false,
  }));

  const arrangementClips = [
    // Bars 1-8 (beats 0-32): Intro
    {
      id: 'gunna-clip-1',
      type: 'pattern',
      trackId: 'arr-track-1',
      startTime: 0,
      duration: 32,
      patternId: 'pattern-1',
      patternOffset: 0,
      loopCount: 1,
      name: 'Intro — Guitar & Atmos',
      muted: false,
      locked: false,
    },
    // Bars 9-16 (beats 32-64): Hook 1
    {
      id: 'gunna-clip-2',
      type: 'pattern',
      trackId: 'arr-track-2',
      startTime: 32,
      duration: 32,
      patternId: 'pattern-2',
      patternOffset: 0,
      loopCount: 1,
      name: 'Hook 1 — Full Drip',
      muted: false,
      locked: false,
    },
    // Bars 17-24 (beats 64-96): Verse 1A (Pocket)
    {
      id: 'gunna-clip-3',
      type: 'pattern',
      trackId: 'arr-track-3',
      startTime: 64,
      duration: 32,
      patternId: 'pattern-3',
      patternOffset: 0,
      loopCount: 1,
      name: 'Verse A — Pocket',
      muted: false,
      locked: false,
    },
    // Bars 25-32 (beats 96-128): Verse 1B (Escalation)
    {
      id: 'gunna-clip-4',
      type: 'pattern',
      trackId: 'arr-track-4',
      startTime: 96,
      duration: 32,
      patternId: 'pattern-4',
      patternOffset: 0,
      loopCount: 1,
      name: 'Verse B — Escalation',
      muted: false,
      locked: false,
    },
    // Bars 33-40 (beats 128-160): Midnight Bridge
    {
      id: 'gunna-clip-5',
      type: 'pattern',
      trackId: 'arr-track-5',
      startTime: 128,
      duration: 32,
      patternId: 'pattern-5',
      patternOffset: 0,
      loopCount: 1,
      name: 'Midnight Bridge',
      muted: false,
      locked: false,
    },
    // Bars 41-48 (beats 160-192): Hook 2
    {
      id: 'gunna-clip-6',
      type: 'pattern',
      trackId: 'arr-track-2',
      startTime: 160,
      duration: 32,
      patternId: 'pattern-2',
      patternOffset: 0,
      loopCount: 1,
      name: 'Hook 2 — Full Drip',
      muted: false,
      locked: false,
    },
    // Bars 49-56 (beats 192-224): Final Hook (Max Bounce)
    {
      id: 'gunna-clip-7',
      type: 'pattern',
      trackId: 'arr-track-6',
      startTime: 192,
      duration: 32,
      patternId: 'pattern-6',
      patternOffset: 0,
      loopCount: 1,
      name: 'Final Hook — Max Bounce',
      muted: false,
      locked: false,
    },
    // Bars 57-64 (beats 224-256): Outro
    {
      id: 'gunna-clip-8',
      type: 'pattern',
      trackId: 'arr-track-1',
      startTime: 224,
      duration: 32,
      patternId: 'pattern-1',
      patternOffset: 0,
      loopCount: 1,
      name: 'Outro — Fade Atmos',
      muted: false,
      locked: false,
    },
  ];

  const arrangementMarkers = [
    { id: 'mk-intro', label: 'Intro', name: 'Intro', time: 0, color: '#22c55e' },
    { id: 'mk-hook1', label: 'Hook 1', name: 'Hook 1', time: 32, color: '#f43f5e' },
    { id: 'mk-verse1', label: 'Verse 1', name: 'Verse 1', time: 64, color: '#3b82f6' },
    { id: 'mk-bridge', label: 'Bridge', name: 'Bridge', time: 128, color: '#a855f7' },
    { id: 'mk-hook2', label: 'Hook 2', name: 'Hook 2', time: 160, color: '#f43f5e' },
    { id: 'mk-outro', label: 'Outro', name: 'Outro', time: 224, color: '#64748b' },
  ];

  return {
    metadata: {
      version,
      dawg_version: '0.0.0',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      bpm: BPM,
      time_signature: '4/4',
      key_signature: 'Dm',
      scale: { root: 2, type: 'minor' }, // D Natural Minor
    },
    instruments,
    patterns,
    pattern_order: ['pattern-1', 'pattern-2', 'pattern-3', 'pattern-4', 'pattern-5', 'pattern-6'],
    active_pattern_id: 'pattern-2', // Opens straight on the full 8-bar Hook!
    arrangement: {
      tracks: arrangementTracks,
      clips: arrangementClips,
      markers: arrangementMarkers,
      loop_regions: [],
    },
    mixer: {
      tracks: channelTracks,
      send_channels: [],
      master: masterTrack,
    },
    timeline: {
      total_beats: 256,
      total_bars: 64,
      zoom: { x: 1, y: 1 },
      snap_mode: 'grid',
      grid_size: '1/4',
    },
    audio_assets: [],
    workspace: {
      viewMode: 'song', // Full 64-bar Song mode ready on Space, or switch to Pattern mode for 8-bar Hook loop!
      selectedTrackId: 'track-7',
      selectedClipIds: [],
    },
  };
}
