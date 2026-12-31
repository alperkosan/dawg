/**
 * ARCADECRUSHER PRESETS v2.0
 *
 * Professional bit-crushing presets
 * Categories: Retro Arcade, Lo-Fi Vibes, Creative Destruction, Subtle Texture
 */

export const arcadeCrusherPresets = [
  // ============================================================================
  // RETRO ARCADE
  // ============================================================================
  {
    id: '4bit-classic',
    name: '4-Bit Classic',
    category: 'Retro Arcade',
    description: 'Four bits, like an early game console',
    tags: ['retro', 'arcade', '8-bit', 'gaming'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      bitDepth: 4,
      sampleRateReduction: 4, // ~12kHz
      crush: 0.3,
      wet: 1.0
    }
  },
  {
    id: '8bit-arcade',
    name: '8-Bit Arcade',
    category: 'Retro Arcade',
    description: 'Retro arcade crunch with balanced character',
    tags: ['retro', 'arcade', 'gaming'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      bitDepth: 8,
      sampleRateReduction: 2, // ~24kHz
      crush: 0.2,
      wet: 1.0
    }
  },
  {
    id: '12bit-warmth',
    name: '12-Bit Warmth',
    category: 'Retro Arcade',
    description: 'The round crunch of an early drum sampler',
    tags: ['retro', 'warm', 'digital'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      highCut: 8000,
      bitDepth: 12,
      sampleRateReduction: 2, // ~24kHz
      crush: 0.45,
      wet: 1
    }
  },
  {
    id: '16bit-crisp',
    name: '16-Bit Crisp',
    category: 'Retro Arcade',
    description: 'A game console with a soft top end',
    tags: ['retro', 'crisp', 'gaming'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      highCut: 7000,
      bitDepth: 16,
      sampleRateReduction: 3, // ~16kHz
      crush: 0.1,
      wet: 1
    }
  },

  // ============================================================================
  // LO-FI VIBES
  // ============================================================================
  {
    id: 'lo-fi-hiphop',
    name: 'Lo-Fi Hip Hop',
    category: 'Lo-Fi Vibes',
    description: 'Dusty, dull and gritty, for beats',
    tags: ['lo-fi', 'hip-hop', 'vintage', 'warm'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      lowCut: 23,
      highCut: 6000,
      bitDepth: 5,
      sampleRateReduction: 6, // ~8kHz
      crush: 0.3,
      wet: 0.7
    }
  },
  {
    id: 'vintage-tape',
    name: 'Vintage Tape',
    category: 'Lo-Fi Vibes',
    description: 'A tired tape copy',
    tags: ['lo-fi', 'tape', 'vintage', 'analog'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      lowCut: 25,
      highCut: 7000,
      bitDepth: 7,
      sampleRateReduction: 2,
      crush: 0.35,
      wet: 0.75
    }
  },
  {
    id: 'cassette-vibe',
    name: 'Cassette Vibe',
    category: 'Lo-Fi Vibes',
    description: 'A cheap cassette player',
    tags: ['lo-fi', 'cassette', '90s', 'nostalgic'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      lowCut: 24,
      highCut: 9000,
      bitDepth: 7,
      sampleRateReduction: 3, // ~16kHz
      crush: 0.25,
      wet: 0.8
    }
  },

  // ============================================================================
  // CREATIVE DESTRUCTION
  // ============================================================================
  {
    id: 'telephone',
    name: 'Telephone',
    category: 'Creative Destruction',
    description: 'The other end of a phone line',
    tags: ['telephone', 'lo-fi', 'creative', 'bandlimited'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      highCut: 3400,
      lowCut: 350,
      bitDepth: 6,
      sampleRateReduction: 6, // ~8kHz
      crush: 0.4,
      wet: 1.0
    }
  },
  {
    id: 'radio-static',
    name: 'Radio Static',
    category: 'Creative Destruction',
    description: 'A pocket radio at full volume',
    tags: ['radio', 'static', 'creative', 'extreme'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      highCut: 3000,
      lowCut: 450,
      bitDepth: 4,
      sampleRateReduction: 8, // ~6kHz
      crush: 0.5,
      wet: 1.0
    }
  },
  {
    id: 'glitch-madness',
    name: 'Glitch Madness',
    category: 'Creative Destruction',
    description: 'Extreme bit crushing for glitch effects',
    tags: ['glitch', 'extreme', 'creative', 'destruction'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      bitDepth: 2,
      sampleRateReduction: 10, // ~4.8kHz
      crush: 0.7,
      wet: 1.0
    }
  },

  // ============================================================================
  // SUBTLE TEXTURE
  // ============================================================================
  {
    id: 'subtle-warmth',
    name: 'Subtle Warmth',
    category: 'Subtle Texture',
    description: 'Takes the shine off, gently',
    tags: ['subtle', 'warm', 'gentle', 'texture'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      highCut: 11000,
      bitDepth: 12,
      sampleRateReduction: 2,
      crush: 0.25,
      wet: 0.6
    }
  },
  {
    id: 'slight-crunch',
    name: 'Slight Crunch',
    category: 'Subtle Texture',
    description: 'A thin layer of grit on top',
    tags: ['subtle', 'texture', 'light', 'crunch'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      level: 1,
      bitDepth: 6,
      sampleRateReduction: 3,
      crush: 0.1,
      wet: 0.4
    }
  }
];

