/**
 * TIDAL FILTER FACTORY PRESETS
 *
 * Professional filter presets for creative sound design
 * Organized by category: Classic Sweeps, Resonant, Creative, Subtle
 * filterType: 0 low pass, 0.33 band pass, 0.66 high pass, 1 notch
 */

export const tidalFilterPresets = [
  // ===================================
  // CLASSIC SWEEPS
  // ===================================
  {
    id: 'low-sweep',
    name: 'Low Sweep',
    description: 'Opens and closes once a bar',
    category: 'Classic Sweeps',
    tags: ['lowpass', 'sweep', 'classic'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 1400,
      resonance: 0.6,
      filterType: 0, // Lowpass
      drive: 1.5,
      wet: 1.0,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 5, // one bar
      lfoShape: 0, // sine
      lfoDepth: 0.8
    }
  },
  {
    id: 'high-rise',
    name: 'High Rise',
    description: 'Thins the low end out and brings it back every bar',
    category: 'Classic Sweeps',
    tags: ['highpass', 'sweep', 'bright'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 300,
      resonance: 0.5,
      filterType: 0.66, // High pass
      drive: 1.2,
      wet: 1.0,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 5, // one bar
      lfoShape: 1, // triangle
      lfoDepth: 0.9
    }
  },
  {
    id: 'band-wave',
    name: 'Band Wave',
    description: 'A narrow band that travels every half bar',
    category: 'Classic Sweeps',
    tags: ['bandpass', 'sweep', 'vocal'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 900,
      resonance: 0.6,
      filterType: 0.33, // Band pass
      drive: 1.8,
      wet: 0.9,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 4, // half a bar
      lfoShape: 0, // sine
      lfoDepth: 0.7
    }
  },

  // ===================================
  // RESONANT
  // ===================================
  {
    id: 'resonant-acid',
    name: 'Resonant Acid',
    description: 'Squelches on every beat, for bass lines',
    category: 'Resonant',
    tags: ['acid', 'resonant', 'bass'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 900,
      resonance: 0.9,
      filterType: 0,
      filterModel: 1, // Ladder
      drive: 2.0,
      wet: 1.0,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 3, // 1/4 note
      lfoShape: 0, // sine
      lfoDepth: 0.5
    }
  },
  {
    id: 'resonant-scream',
    name: 'Resonant Scream',
    description: 'Extreme resonance for piercing effects',
    category: 'Resonant',
    tags: ['extreme', 'resonant', 'scream'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      filterModel: 1,
      cutoff: 1200,
      resonance: 0.95,
      filterType: 0,
      drive: 3,
      wet: 0.85
    }
  },
  {
    id: 'ladder-warmth',
    name: 'Ladder Warmth',
    description: 'Moog-style ladder filter with warm resonance',
    category: 'Resonant',
    tags: ['moog', 'warm', 'analog'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 1500,
      resonance: 0.7,
      filterType: 0,
      filterModel: 1, // Ladder
      drive: 1.8,
      wet: 1.0
    }
  },

  // ===================================
  // CREATIVE
  // ===================================
  {
    id: 'notch-cut',
    name: 'Notch Cut',
    description: 'Surgical notch filter for removing frequencies',
    category: 'Creative',
    tags: ['notch', 'surgical', 'creative'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 800,
      resonance: 0.3,
      filterType: 1, // Notch
      drive: 1.0,
      wet: 1
    }
  },
  {
    id: 'telephone',
    name: 'Telephone',
    description: 'Narrow bandpass for telephone/radio effect',
    category: 'Creative',
    tags: ['telephone', 'lofi', 'bandpass'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 1200,
      resonance: 0.85,
      filterType: 0.33,
      drive: 2.5,
      wet: 1.0
    }
  },
  {
    id: 'vowel-morph',
    name: 'Vowel Morph',
    description: 'Wah like a mouth opening on every beat',
    category: 'Creative',
    tags: ['vocal', 'formant', 'bandpass'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 900,
      resonance: 0.6,
      filterType: 0.33,
      drive: 1.5,
      wet: 0.75,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 3, // 1/4 note
      lfoShape: 0, // sine
      lfoDepth: 0.4
    }
  },

  // ===================================
  // SUBTLE
  // ===================================
  {
    id: 'gentle-sweep',
    name: 'Gentle Sweep',
    description: 'A slow, soft movement on the top end',
    category: 'Subtle',
    tags: ['gentle', 'subtle', 'smooth'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 5000,
      resonance: 0.2,
      filterType: 0,
      drive: 1.0,
      wet: 0.5,
      lfoEnabled: 1,
      lfoTempoSync: 1,
      lfoNoteDivision: 5, // one bar
      lfoShape: 0, // sine
      lfoDepth: 0.35
    }
  },
  {
    id: 'air-filter',
    name: 'Air Filter',
    description: 'Eases everything below the air back a little',
    category: 'Subtle',
    tags: ['air', 'gentle', 'highpass'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 3000,
      resonance: 0.15,
      filterType: 0.66,
      drive: 1.0,
      wet: 0.18
    }
  },
  {
    id: 'warmth-low',
    name: 'Warmth Low',
    description: 'Subtle low-pass for adding warmth',
    category: 'Subtle',
    tags: ['warm', 'lowpass', 'subtle'],
    author: 'DAWG',
    settings: {
      sweep: 1,
      cutoff: 5000,
      resonance: 0.25,
      filterType: 0.05,
      drive: 1.2,
      wet: 0.7
    }
  }
];

export default tidalFilterPresets;
