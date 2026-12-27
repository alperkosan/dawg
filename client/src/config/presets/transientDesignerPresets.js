/**
 * Presets of the Transient. The first ones are for the engine of today: they say how hard, and in ms where a tail ends, so they fit any
 * drum. The others were made for the engine before it and keep its sound: projects play them, and `olderSettings` gives them
 * `engine: 0`.
 */

export const transientDesignerPresets = [
  {
    id: 'transient-harder',
    name: 'Harder',
    category: 'Transient',
    description: 'Every hit 4 dB harder',
    tags: ['hard', 'punch', 'sert', 'drums'],
    author: 'DAWG Factory',
    settings: { engine: 1, attack: 4 }
  },
  {
    id: 'transient-softer',
    name: 'Softer',
    category: 'Transient',
    description: 'Takes the edge off a hit',
    tags: ['soft', 'smooth', 'yumuşak'],
    author: 'DAWG Factory',
    settings: { engine: 1, attack: -5 }
  },
  {
    id: 'transient-short',
    name: 'Short tail',
    category: 'Transient',
    description: 'No tail longer than 120 ms',
    tags: ['short', 'tight', 'gate', 'kısa', 'kuyruk'],
    author: 'DAWG Factory',
    settings: { engine: 1, tail: 200 }
  },
  {
    id: 'transient-hard-short',
    name: 'Hard and short',
    category: 'Transient',
    description: 'Harder, and out of the way of the next hit',
    tags: ['punch', 'tight', 'sert', 'kısa'],
    author: 'DAWG Factory',
    settings: { engine: 1, attack: 4, tail: 200 }
  },
  {
    id: 'transient-long',
    name: 'Long tail',
    category: 'Transient',
    description: 'A dry drum rings on, the room stays where it is',
    tags: ['long', 'sustain', 'uzun', 'kuyruk'],
    author: 'DAWG Factory',
    settings: { engine: 1, ring: 0.35 }
  },
  // ============================================================================
  // DRUM PUNCH
  // ============================================================================
  {
    id: 'punchy-kick',
    name: 'Punchy Kick',
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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
    category: 'Earlier Transient',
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

