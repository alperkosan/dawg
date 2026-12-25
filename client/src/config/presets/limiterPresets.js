/**
 * LIMITER PRESETS v2.0
 *
 * Professional mastering-grade limiter presets
 * Categories: Mastering, Mixing, Creative, Streaming
 */

export const limiterPresets = [
  // ============================================================================
  // MASTERING
  // ============================================================================
  {
    id: 'transparent-master',
    name: 'Transparent Master',
    category: 'Mastering',
    description: 'Catches the last peaks, you should not hear it',
    tags: ['mastering', 'transparent', 'pristine'],
    author: 'DAWG Factory',
    settings: {
      gain: 1,
      ceiling: -0.1,
      release: 500,
      attack: 0.1,
      lookahead: 10,
      knee: 0.3,
      stereoLink: 100,
      autoGain: 0,
      mode: 0,
      truePeak: 1,
      oversample: 4
    }
  },
  {
    id: 'warm-master',
    name: 'Warm Master',
    category: 'Mastering',
    description: 'Leans in early and softly',
    tags: ['mastering', 'warm', 'musical'],
    author: 'DAWG Factory',
    settings: {
      gain: 3,
      ceiling: -0.2,
      release: 300,
      attack: 0.2,
      lookahead: 8,
      knee: 0.5,
      stereoLink: 100,
      autoGain: 0,
      mode: 4,
      truePeak: 1,
      oversample: 4
    }
  },
  {
    id: 'loud-master',
    name: 'Loud Master',
    category: 'Mastering',
    description: 'Pushes the mix up against the ceiling',
    tags: ['mastering', 'loud', 'competitive'],
    author: 'DAWG Factory',
    settings: {
      gain: 6,
      ceiling: -0.3,
      release: 80,
      attack: 0.1,
      lookahead: 4,
      knee: 0,
      stereoLink: 100,
      autoGain: 0,
      mode: 2,
      truePeak: 1,
      oversample: 4
    }
  },

  // ============================================================================
  // MIXING
  // ============================================================================
  {
    id: 'punchy-drums',
    name: 'Punchy Drums',
    category: 'Mixing',
    description: 'Keeps the hits in place and brings up what follows them',
    tags: ['mixing', 'drums', 'punch', 'fast'],
    author: 'DAWG Factory',
    settings: {
      gain: 4,
      ceiling: -0.5,
      release: 100,
      attack: 1.0,
      lookahead: 5,
      knee: 0,
      stereoLink: 100,
      autoGain: 0,
      mode: 1,
      truePeak: 1,
      oversample: 2
    }
  },
  {
    id: 'bass-limit',
    name: 'Bass Limit',
    category: 'Mixing',
    description: 'Keeps every bass note at the same height',
    tags: ['mixing', 'bass', 'control'],
    author: 'DAWG Factory',
    settings: {
      gain: 5,
      ceiling: -7.0,
      release: 200,
      attack: 0.5,
      lookahead: 8,
      knee: 0.2,
      stereoLink: 100,
      autoGain: 0,
      mode: 0,
      truePeak: 1,
      oversample: 2
    }
  },
  {
    id: 'vocal-safe',
    name: 'Vocal Safe',
    category: 'Mixing',
    description: 'Only steps in when a word jumps out',
    tags: ['mixing', 'vocal', 'gentle'],
    author: 'DAWG Factory',
    settings: {
      gain: 0,
      ceiling: -0.3,
      release: 400,
      attack: 0.3,
      lookahead: 10,
      knee: 0.4,
      stereoLink: 100,
      autoGain: 0,
      mode: 0,
      truePeak: 1,
      oversample: 4
    }
  },

  // ============================================================================
  // CREATIVE
  // ============================================================================
  {
    id: 'crush-limit',
    name: 'Crush Limit',
    category: 'Creative',
    description: 'Pumps and squashes, as an effect',
    tags: ['creative', 'crush', 'heavy'],
    author: 'DAWG Factory',
    settings: {
      gain: 10,
      ceiling: -10,
      release: 40,
      attack: 0.01,
      lookahead: 0,
      knee: 0,
      stereoLink: 50,
      autoGain: 0,
      mode: 2,
      truePeak: 0,
      oversample: 2
    }
  },

  // ============================================================================
  // STREAMING
  // ============================================================================
  {
    id: 'stream-safe',
    name: 'Stream Safe',
    category: 'Streaming',
    description: 'Leaves 1 dB free, so streaming services do not distort it',
    tags: ['streaming', 'safe', 'optimized'],
    author: 'DAWG Factory',
    settings: {
      gain: 0,
      ceiling: -1.0,
      release: 200,
      attack: 0.1,
      lookahead: 8,
      knee: 0.3,
      stereoLink: 100,
      autoGain: 0,
      mode: 3,
      truePeak: 1,
      oversample: 4
    }
  }
];

