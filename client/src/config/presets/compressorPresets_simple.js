/**
 * COMPRESSOR SIMPLE PRESETS
 * Direct worklet parameters - no mode abstraction
 */

export const compressorPresets = [
  {
    id: 'vocal-control',
    name: 'Vocal Control',
    category: 'Musical',
    description: 'Slow, soft optical levelling, like an LA-2A',
    tags: ['vocal', 'smooth', 'transparent'],
    author: 'DAWG',
    settings: {
      threshold: -24,
      ratio: 3,
      attack: 0.01,
      release: 0.12,
      knee: 12,
      wet: 1.0,
      lookahead: 2,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1,
      compressorModel: 1 // Opto
    }
  },
  {
    id: 'drum-glue',
    name: 'Drum Glue',
    category: 'Musical',
    description: 'Bus compression for drum groups',
    tags: ['drums', 'bus', 'glue'],
    author: 'DAWG',
    settings: {
      threshold: -19,
      ratio: 4,
      attack: 0.025,
      release: 0.1,
      knee: 6,
      wet: 1.0,
      lookahead: 0,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1
    }
  },
  {
    id: 'bass-control',
    name: 'Bass Control',
    category: 'Musical',
    description: 'Even, musical bass compression',
    tags: ['bass', 'smooth', 'control'],
    author: 'DAWG',
    settings: {
      scFilterType: 0, // hear the lows: the default filter hides an 808 from the detector
      threshold: -15,
      ratio: 5,
      attack: 0.005,
      release: 0.2,
      knee: 8,
      wet: 1.0,
      lookahead: 3,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1
    }
  },
  {
    id: 'aggressive-1176',
    name: 'Aggressive 1176',
    category: 'Aggressive',
    description: 'Very fast FET compression with some bite, like an 1176',
    tags: ['aggressive', 'fast', 'punchy'],
    author: 'DAWG',
    settings: {
      threshold: -20,
      ratio: 8,
      attack: 0.0005,
      release: 0.05,
      knee: 0,
      wet: 1.0,
      lookahead: 0,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1,
      compressorModel: 2 // FET
    }
  },
  {
    id: 'master-glue',
    name: 'Master Glue',
    category: 'Mastering',
    description: 'Gentle bus compression for master',
    tags: ['master', 'bus', 'gentle'],
    author: 'DAWG',
    settings: {
      threshold: -22,
      ratio: 2,
      attack: 0.03,
      release: 0.3,
      knee: 15,
      wet: 1.0,
      lookahead: 5,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1
    }
  },
  {
    id: 'parallel-punch',
    name: 'Parallel Punch',
    category: 'Creative',
    description: 'Heavy compression for parallel processing',
    tags: ['parallel', 'punch', 'heavy'],
    author: 'DAWG',
    settings: {
      threshold: -30,
      ratio: 10,
      attack: 0.001,
      release: 0.04,
      knee: 0,
      wet: 0.3,
      lookahead: 2,
      stereoLink: 100,
      makeup: 1,
      autoMakeup: 1
    }
  }
];
