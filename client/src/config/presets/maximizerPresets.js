/**
 * MAXIMIZER PRESETS v2.0
 *
 * Professional loudness maximizer presets
 * Categories: Mastering, Streaming, Creative
 */

export const maximizerPresets = [
  // ============================================================================
  // MASTERING
  // ============================================================================
  {
    id: 'gentle-loudness',
    name: 'Gentle Loudness',
    category: 'Mastering',
    description: 'A little louder, nothing else you would notice',
    tags: ['gentle', 'mastering', 'subtle'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 2,
      saturation: 0.2,
      ceiling: -0.3,
      release: 0.2,
      wet: 1.0,
      lookahead: 3,
      truePeak: 1
    }
  },
  {
    id: 'moderate-master',
    name: 'Moderate Master',
    category: 'Mastering',
    description: 'Clearly louder, still open',
    tags: ['moderate', 'balanced', 'mastering'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 4,
      saturation: 0.3,
      ceiling: -0.3,
      release: 0.1,
      wet: 1.0,
      lookahead: 3,
      truePeak: 1
    }
  },
  {
    id: 'transparent-master',
    name: 'Transparent Master',
    category: 'Mastering',
    description: 'Louder with no colour at all',
    tags: ['transparent', 'clean', 'mastering'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 3,
      saturation: 0,
      ceiling: -0.5,
      release: 0.2,
      wet: 1.0,
      lookahead: 5,
      truePeak: 1
    }
  },
  {
    id: 'warm-glue',
    name: 'Warm Glue',
    category: 'Mastering',
    description: 'Rounds the peaks and holds the mix together',
    tags: ['warm', 'analog', 'glue'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 3,
      saturation: 0.8,
      ceiling: -0.2,
      release: 0.15,
      wet: 1.0,
      lookahead: 3,
      truePeak: 1
    }
  },
  {
    id: 'cd-master',
    name: 'CD Master',
    category: 'Mastering',
    description: 'Loud and firm, like a finished record',
    tags: ['cd', 'traditional', 'mastering'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 6,
      saturation: 0.4,
      ceiling: -0.3,
      release: 0.12,
      wet: 1.0,
      lookahead: 6,
      truePeak: 1
    }
  },

  // ============================================================================
  // STREAMING
  // ============================================================================
  {
    id: 'streaming-optimized',
    name: 'Streaming Optimized',
    category: 'Streaming',
    description: 'Leaves 1 dB free, so streaming services do not distort it',
    tags: ['streaming', 'optimized', 'lufs'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 2,
      saturation: 0.2,
      ceiling: -1.0,
      release: 0.18,
      wet: 1.0,
      lookahead: 4,
      truePeak: 1
    }
  },
  // ============================================================================
  // CREATIVE
  // ============================================================================
  {
    id: 'aggressive-loud',
    name: 'Aggressive Loud',
    category: 'Creative',
    description: 'Very loud; quiet parts come right up',
    tags: ['aggressive', 'loud', 'competitive'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 8,
      saturation: 0.6,
      ceiling: -0.3,
      release: 0.05,
      wet: 1.0,
      lookahead: 3,
      truePeak: 1
    }
  },
  {
    id: 'brick-wall',
    name: 'Brick Wall',
    category: 'Creative',
    description: 'As loud as it goes, squashed on purpose',
    tags: ['brick-wall', 'hard', 'limiting'],
    author: 'DAWG Factory',
    settings: {
      inputGain: 11,
      saturation: 0.8,
      ceiling: -0.3,
      release: 0.02,
      wet: 1.0,
      lookahead: 2,
      truePeak: 1
    }
  }
];


