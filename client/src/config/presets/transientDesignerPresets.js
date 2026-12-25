/**
 * TRANSIENT DESIGNER PRESETS v2.0
 *
 * Professional transient shaping presets
 * Categories: Drum Punch, Bass Control, Percussion, Subtle Enhancement
 */

export const transientDesignerPresets = [
  // ============================================================================
  // DRUM PUNCH
  // ============================================================================
  {
    id: 'punchy-kick',
    name: 'Punchy Kick',
    category: 'Drum Punch',
    description: 'More knock, shorter tail',
    tags: ['kick', 'punch', 'attack', 'drums'],
    author: 'DAWG Factory',
    settings: {
      attack: 3,
      sustain: -4,
      mix: 1.0
    }
  },
  {
    id: 'snap-snare',
    name: 'Snap Snare',
    category: 'Drum Punch',
    description: 'Sharpens the crack in the mids, leaves kick and hats alone',
    tags: ['snare', 'snap', 'sharp', 'drums'],
    author: 'DAWG Factory',
    settings: {
      highCrossover: 3000,
      lowCrossover: 800,
      midSustain: -6,
      midAttack: 8,
      frequencyTargeting: 2,
      attack: 0,
      sustain: 0,
      mix: 1.0
    }
  },
  {
    id: 'crisp-drums',
    name: 'Crisp Drums',
    category: 'Drum Punch',
    description: 'Every hit a little clearer',
    tags: ['drums', 'crisp', 'attack', 'enhance'],
    author: 'DAWG Factory',
    settings: {
      attack: 5,
      sustain: -3,
      mix: 0.7
    }
  },

  // ============================================================================
  // BASS CONTROL
  // ============================================================================
  {
    id: 'tight-bass',
    name: 'Tight Bass',
    category: 'Bass Control',
    description: 'Reduce bass sustain for tightness',
    tags: ['bass', 'tight', 'control', 'sustain'],
    author: 'DAWG Factory',
    settings: {
      attack: 3,
      sustain: -3,
      mix: 1.0
    }
  },
  {
    id: 'punchy-808',
    name: 'Punchy 808',
    category: 'Bass Control',
    description: 'Add attack to 808 for more punch',
    tags: ['808', 'bass', 'punch', 'attack'],
    author: 'DAWG Factory',
    settings: {
      attack: 4,
      sustain: -2,
      mix: 0.8
    }
  },

  // ============================================================================
  // PERCUSSION
  // ============================================================================
  {
    id: 'sharp-hihats',
    name: 'Sharp Hi-Hats',
    category: 'Percussion',
    description: 'Sharpens the top end only',
    tags: ['hihats', 'sharp', 'attack', 'percussion'],
    author: 'DAWG Factory',
    settings: {
      highSustain: -3,
      highAttack: 3,
      frequencyTargeting: 3,
      attack: 0,
      sustain: 0,
      mix: 1.0
    }
  },
  {
    id: 'smooth-strings',
    name: 'Smooth Strings',
    category: 'Percussion',
    description: 'Smooth out string attacks',
    tags: ['strings', 'smooth', 'gentle', 'reduce'],
    author: 'DAWG Factory',
    settings: {
      attack: -4,
      sustain: 1,
      mix: 1.0
    }
  },

  // ============================================================================
  // SUBTLE ENHANCEMENT
  // ============================================================================
  {
    id: 'gentle-punch',
    name: 'Gentle Punch',
    category: 'Subtle Enhancement',
    description: 'Subtle attack enhancement',
    tags: ['subtle', 'gentle', 'enhance', 'light'],
    author: 'DAWG Factory',
    settings: {
      attack: 3,
      sustain: -1,
      mix: 0.6
    }
  },
  {
    id: 'balanced',
    name: 'Balanced',
    category: 'Subtle Enhancement',
    description: 'Neutral settings for fine-tuning',
    tags: ['balanced', 'neutral', 'custom'],
    author: 'DAWG Factory',
    settings: {
      attack: 0,
      sustain: 0,
      mix: 1.0
    }
  },
  {
    id: 'body-enhance',
    name: 'Body Enhance',
    category: 'Subtle Enhancement',
    description: 'Longer lows, for thin drums',
    tags: ['body', 'warmth', 'sustain', 'enhance'],
    author: 'DAWG Factory',
    settings: {
      lowSustain: 5,
      lowAttack: -1,
      frequencyTargeting: 1,
      attack: 0,
      sustain: 0,
      mix: 0.8
    }
  }
];

