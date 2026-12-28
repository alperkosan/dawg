import { fresh } from '@/lib/audio/effects/delay/rules';
import { olderSettings } from '@/lib/audio/effects/olderSettings';

const original = [
  {
    id: 'slapback',
    name: 'Slapback',
    category: 'Vintage',
    description: 'Classic rockabilly/50s slapback echo (80-120ms)',
    tags: ['vintage', 'mono', 'short'],
    author: 'DAWG',
    settings: {
      timing: 1,
      delayModel: 1,          // Tape
      timeLeft: 0.095,        // 95ms - classic slapback range
      timeRight: 0.105,       // 105ms - slight stereo width
      feedbackLeft: 0.15,     // Minimal feedback (single repeat)
      feedbackRight: 0.15,
      pingPong: 0,            // No ping-pong (straight)
      wet: 0.35,              // Balanced mix
      filterFreq: 5000,       // Roll off highs (vintage tape)
      saturation: 0.25,       // Light tape warmth
      diffusion: 0,           // No diffusion (tight)
      wobble: 0.1,            // Subtle tape wobble
      flutter: 0.05,          // Light flutter
      width: 1.0              // Normal stereo width
    }
  },

  {
    id: 'pingpong',
    name: 'Ping-Pong',
    category: 'Stereo',
    description: 'Bounces left and right in dotted eighths of the song',
    tags: ['stereo', 'rhythmic', 'creative'],
    author: 'DAWG',
    settings: {
      timing: 1,
      tempoSync: 1,
      noteDivision: 6,        // Dotted 8th
      timeLeft: 0.375,        // Used when sync is turned off
      timeRight: 0.375,
      feedbackLeft: 0.5,
      feedbackRight: 0.5,
      pingPong: 1,
      wet: 0.28,
      filterFreq: 8000,       // Bright (clear bounces)
      saturation: 0,          // Clean digital
      diffusion: 0.15,        // Slight diffusion (smoother tail)
      wobble: 0,
      flutter: 0,
      width: 1.0              // Normal stereo width
    }
  },

  {
    id: 'dub',
    name: 'Dub Echo',
    category: 'Creative',
    description: 'Dark, dirty echoes on the beat that keep coming back',
    tags: ['dub', 'reggae', 'creative', 'long'],
    author: 'DAWG',
    settings: {
      timing: 1,
      tempoSync: 1,
      noteDivision: 3,        // Quarter note
      timeLeft: 0.5,          // Used when sync is turned off
      timeRight: 0.5,
      feedbackLeft: 0.8,
      feedbackRight: 0.8,
      pingPong: 0.3,          // Moderate cross-feed
      wet: 0.23,
      filterFreq: 3500,       // Dark (muddy dub vibe)
      saturation: 0.4,        // Tape saturation (warmth)
      diffusion: 0.25,        // Moderate diffusion (smeared)
      wobble: 0.2,            // Noticeable wobble
      flutter: 0.1,           // Some grit
      width: 1.0              // Normal stereo width
    }
  },

  {
    id: 'ambient',
    name: 'Ambient',
    category: 'Atmospheric',
    description: 'Lush atmospheric delay with heavy diffusion and long tail',
    tags: ['ambient', 'atmospheric', 'long', 'diffuse'],
    author: 'DAWG',
    settings: {
      timing: 1,
      timeLeft: 0.8,          // Long delay time
      timeRight: 1.0,         // Even longer right
      feedbackLeft: 0.65,
      feedbackRight: 0.65,
      pingPong: 0.2,          // Light cross-feed (subtle movement)
      wet: 0.45,
      filterFreq: 6000,       // Slightly rolled off
      saturation: 0.1,        // Very light warmth
      diffusion: 0.7,         // Heavy diffusion (washy, reverb-like)
      wobble: 0.15,           // Slow drift
      flutter: 0,
      width: 1.0              // Normal stereo width
    }
  },

  {
    id: 'tape',
    name: 'Tape Echo',
    category: 'Vintage',
    description: 'Warm analog tape echo with flutter and saturation',
    tags: ['vintage', 'analog', 'warm', 'tape'],
    author: 'DAWG',
    settings: {
      timing: 1,
      delayModel: 1,          // Tape
      timeLeft: 0.3,          // Medium delay
      timeRight: 0.35,        // Slight stereo offset
      feedbackLeft: 0.55,     // Multiple repeats (degrading)
      feedbackRight: 0.5,
      pingPong: 0.1,          // Minimal cross-feed
      wet: 0.24,
      filterFreq: 4500,       // Dark (vintage tape)
      saturation: 0.35,
      diffusion: 0.2,         // Light diffusion (tape smear)
      wobble: 0.2,
      flutter: 0.2,           // Noticeable flutter
      width: 1.0              // Normal stereo width
    }
  },

  {
    id: 'chorus_echo',
    name: 'Chorus Echo',
    category: 'Modulation',
    description: 'Short modulated delay creating a thick chorus effect',
    tags: ['chorus', 'modulation', 'short', 'wide'],
    author: 'DAWG',
    settings: {
      timing: 1,
      timeLeft: 0.02,         // 20ms (chorus range)
      timeRight: 0.025,       // 25ms
      feedbackLeft: 0.15,
      feedbackRight: 0.15,
      pingPong: 0.1,
      wet: 0.45,
      filterFreq: 12000,
      saturation: 0.1,
      diffusion: 0,
      wobble: 0.2,
      flutter: 0.05,
      width: 1.5              // Extra wide
    }
  },

  {
    id: 'lofi_cassette',
    name: 'Lo-Fi Cassette',
    category: 'Vintage',
    description: 'Degraded cassette tape delay with heavy flutter and saturation',
    tags: ['lofi', 'cassette', 'degraded', 'noise'],
    author: 'DAWG',
    settings: {
      timing: 1,
      delayModel: 1,          // Tape
      timeLeft: 0.4,
      timeRight: 0.41,
      feedbackLeft: 0.4,
      feedbackRight: 0.4,
      pingPong: 0,
      wet: 0.23,
      filterFreq: 2500,       // Very dark (cheap tape)
      saturation: 0.7,        // Heavy distortion
      diffusion: 0,
      wobble: 0.4,            // Unstable transport
      flutter: 0.5,           // Damaged tape
      width: 0.8              // Narrow stereo
    }
  },

  {
    id: 'custom',
    name: 'Start',
    category: 'Default',
    description: 'Neutral starting point for custom delay settings',
    tags: ['default', 'init'],
    author: 'DAWG',
    settings: {
      timing: 1,
      timeLeft: 0.375,        // Default values
      timeRight: 0.5,
      feedbackLeft: 0.4,
      feedbackRight: 0.4,
      pingPong: 0,
      wet: 0.21,
      filterFreq: 8000,
      saturation: 0,
      diffusion: 0,
      wobble: 0,
      flutter: 0,
      width: 1.0
    }
  }
];

export const delayPresets = [
  { id: 'clear', name: 'Clear eighths', settings: fresh(3, 0.35) },
  { id: 'bounce', name: 'Tape bounce', settings: fresh(4, 0.28, { delayModel: 1, noteDivision: 6, pingPong: 1 }) },
  { id: 'shade', name: 'Dark quarter', settings: fresh(5, 0.27, { delayModel: 3, noteDivision: 3, duck: 0.6 }) },
  { id: 'mist', name: 'Soft triplets', settings: fresh(3, 0.32, { delayModel: 4, noteDivision: 8 }) },
  ...original.map((preset) => ({ ...preset, category: 'Legacy', settings: { ...olderSettings('ModernDelay'), ...preset.settings } })),
];

/**
 * Get preset by ID
 */
export function getDelayPreset(id) {
  return delayPresets.find(p => p.id === id);
}

/**
 * Get all presets for a category
 */
export function getDelayPresetsByCategory(category) {
  return delayPresets.filter(p => p.category === category);
}

/**
 * Get all preset names for UI dropdown
 */
export function getDelayPresetNames() {
  return delayPresets.map(p => ({
    id: p.id,
    name: p.name,
    category: p.category
  }));
}
