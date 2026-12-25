/** Pulse presets. Anything not listed here loads at the plugin's default. */
export const rhythmFXPresets = [
  {
    id: 'gate-pattern',
    name: 'Gate Pattern',
    category: 'Gate',
    description: 'Classic trance gate',
    tags: ['gate', 'trance'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0],
      noteDivision: 0.25,
      division: 16,
      gateLength: 75,
      fadeTime: 5,
    }
  },
  {
    id: 'euclidean-dream',
    name: 'Euclidean Dream',
    category: 'Gate',
    description: 'Five hits spread evenly over the bar',
    tags: ['gate', 'even'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
      noteDivision: 0.25,
      division: 16,
      gateLength: 90,
      fadeTime: 5,
    }
  },
  {
    id: 'offbeat-pump',
    name: 'Offbeat Pump',
    category: 'Gate',
    description: 'Ducks on the beat and swells in between',
    tags: ['gate', 'pump'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0.2, 0.7, 1, 1, 0.2, 0.7, 1, 1, 0.2, 0.7, 1, 1, 0.2, 0.7, 1, 1],
      noteDivision: 0.25,
      division: 16,
      fadeTime: 30,
    }
  },
  {
    id: 'swing-chop',
    name: 'Swing Chop',
    category: 'Gate',
    description: 'Short swung chops with accents',
    tags: ['gate', 'swing'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [1, 0.4, 1, 0.4, 1, 0.4, 0.8, 0, 1, 0.4, 1, 0.4, 1, 0, 0.8, 0.4],
      noteDivision: 0.25,
      division: 16,
      gateLength: 55,
      swing: 62,
      fadeTime: 4,
    }
  },
  {
    id: 'trap-hihat',
    name: 'Trap Roll',
    category: 'Stutter',
    description: 'Rolls at the end of the bar',
    tags: ['trap', 'roll'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      sliceBeats: 0.125,
      fadeTime: 3,
      mode: 2,
    }
  },
  {
    id: 'stutter-roll',
    name: 'Stutter Roll',
    category: 'Stutter',
    description: 'Fast repeats on every second beat',
    tags: ['stutter', 'fast'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      sliceBeats: 0.125,
      fadeTime: 3,
      mode: 1,
    }
  },
  {
    id: 'gross-beat-style',
    name: 'Beat Hold',
    category: 'Stutter',
    description: 'Holds a sixteenth, then lets go',
    tags: ['repeat', 'hold'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1],
      noteDivision: 0.25,
      division: 16,
      sliceBeats: 0.25,
      fadeTime: 3,
      mode: 2,
    }
  },
  {
    id: 'repeat-loop',
    name: 'Repeat Loop',
    category: 'Stutter',
    description: 'Catches one beat and loops it',
    tags: ['repeat', 'loop'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      sliceBeats: 1,
      fadeTime: 3,
      mode: 2,
    }
  },
  {
    id: 'subtle-glitch',
    name: 'Subtle Glitch',
    category: 'Glitch',
    description: 'A few steps out of place',
    tags: ['glitch', 'subtle'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0.6, 0, 0, 0, 0.6, 0, 0, 0.6, 0, 0, 0, 0, 0.6],
      noteDivision: 0.25,
      division: 16,
      bufferSize: 400,
      glitchAmount: 60,
      mode: 4,
    }
  },
  {
    id: 'glitch-mayhem',
    name: 'Glitch Mayhem',
    category: 'Glitch',
    description: 'Cuts all over the bar',
    tags: ['glitch', 'intense'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      bufferSize: 300,
      glitchAmount: 90,
      chance: 85,
      mode: 4,
    }
  },
  {
    id: 'reverse-build',
    name: 'Reverse Build',
    category: 'Tape',
    description: 'Reverses the previous beat into the next bar',
    tags: ['reverse', 'build'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      sliceBeats: 1,
      fadeTime: 3,
      mode: 3,
    }
  },
  {
    id: 'tape-stop',
    name: 'Tape Stop',
    category: 'Tape',
    description: 'The tape stops over the last beat',
    tags: ['tape', 'stop'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      tapeSpeed: 0,
      mode: 5,
    }
  },
  {
    id: 'vinyl-brake',
    name: 'Vinyl Brake',
    category: 'Tape',
    description: 'Half a bar of slowing record',
    tags: ['vinyl', 'brake'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      pattern: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
      noteDivision: 0.25,
      division: 16,
      tapeSpeed: 0,
      mode: 5,
    }
  }
];
