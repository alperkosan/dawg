/**
 * PITCH SHIFTER PRESETS v2.0
 *
 * Professional pitch-shifting presets
 * Categories: Intervals, Creative Effects, Subtle Shifts
 */

export const pitchShifterPresets = [
  // ============================================================================
  // INTERVALS
  // ============================================================================
  {
    id: 'octave-up',
    name: 'Octave Up',
    category: 'Intervals',
    description: 'An octave higher, and still the same instrument',
    tags: ['octave', 'bright', 'harmony'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      formantPreservation: 1,
      pitch: 12,
      wet: 1.0
    }
  },
  {
    id: 'octave-down',
    name: 'Octave Down',
    category: 'Intervals',
    description: 'An octave lower, and still the same instrument',
    tags: ['octave', 'deep', 'bass'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      formantPreservation: 1,
      pitch: -12,
      wet: 1.0
    }
  },
  {
    id: 'perfect-fifth',
    name: 'Perfect Fifth',
    category: 'Intervals',
    description: '+7 semitones - classic harmony interval',
    tags: ['harmony', 'fifth', 'musical'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 7,
      wet: 0.6
    }
  },
  {
    id: 'major-third',
    name: 'Major Third',
    category: 'Intervals',
    description: '+4 semitones - warm harmony',
    tags: ['harmony', 'third', 'warm'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 4,
      wet: 0.5
    }
  },
  {
    id: 'minor-third',
    name: 'Minor Third',
    category: 'Intervals',
    description: '+3 semitones - darker harmony',
    tags: ['harmony', 'minor', 'dark'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 3,
      wet: 0.5
    }
  },

  // ============================================================================
  // VOICE
  // ============================================================================
  {
    id: 'natural-up',
    name: 'Natural Third Up',
    category: 'Voice',
    description: 'Sings three semitones higher and still sounds like the same person',
    tags: ['vocal', 'natural', 'formant'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 3,
      formantPreservation: 1,
      wet: 1.0
    }
  },
  {
    id: 'bigger-voice',
    name: 'Bigger Voice',
    category: 'Voice',
    description: 'Same notes, larger throat',
    tags: ['vocal', 'deep', 'formant'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 0,
      formantShift: -5,
      wet: 1.0
    }
  },

  // ============================================================================
  // CREATIVE EFFECTS
  // ============================================================================
  {
    id: 'shimmer',
    name: 'Shimmer',
    category: 'Creative Effects',
    description: 'Octave up with subtle blend - ethereal effect',
    tags: ['shimmer', 'ethereal', 'octave', 'ambient'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 12,
      wet: 0.3
    }
  },
  {
    id: 'detune',
    name: 'Detune',
    category: 'Creative Effects',
    description: 'Slight detuning for chorus-like effect',
    tags: ['detune', 'chorus', 'width'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 0,
      fineTune: 15,
      wet: 0.4
    }
  },
  {
    id: 'chipmunk',
    name: 'Chipmunk',
    category: 'Creative Effects',
    description: 'An octave up with a tiny throat',
    tags: ['chipmunk', 'cartoon', 'extreme', 'fun'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: 12,
      wet: 1.0
    }
  },
  {
    id: 'deep-voice',
    name: 'Deep Voice',
    category: 'Creative Effects',
    description: 'An octave down with a huge throat',
    tags: ['deep', 'voice', 'extreme', 'bass'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: -12,
      wet: 1.0
    }
  },
  {
    id: 'harmonic-stack',
    name: 'Fourth Below',
    category: 'Creative Effects',
    description: 'Adds a voice five semitones lower, for weight',
    tags: ['harmonic', 'stack', 'complex', 'rich'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      pitch: -5,
      wet: 0.45
    }
  },

  // ============================================================================
  // SUBTLE SHIFTS
  // ============================================================================
  {
    id: 'subtle-bright',
    name: 'Subtle Bright',
    category: 'Subtle Shifts',
    description: 'Same notes, smaller body',
    tags: ['subtle', 'bright', 'gentle'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      formantShift: 2,
      pitch: 0,
      wet: 1
    }
  },
  {
    id: 'subtle-warm',
    name: 'Subtle Warm',
    category: 'Subtle Shifts',
    description: 'Same notes, bigger body',
    tags: ['subtle', 'warm', 'gentle'],
    author: 'DAWG Factory',
    settings: {
      steady: 1,
      timing: 1,
      formantShift: -2,
      pitch: 0,
      wet: 1
    }
  }
];

