/** Halftime presets. Anything not listed here loads at the plugin's default. */
export const halfTimePresets = [
  {
    id: 'clean-half',
    name: 'Clean Half',
    category: 'Slow',
    description: 'Each bar at half speed, an octave down',
    tags: ['clean', 'half'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
    }
  },
  {
    id: 'quarter-time',
    name: 'Quarter Time',
    category: 'Slow',
    description: 'The first beat stretched over the whole bar',
    tags: ['slow', 'quarter'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.25,
    }
  },
  {
    id: 'half-two-bars',
    name: 'Two Bar Half',
    category: 'Slow',
    description: 'Half speed over two bars, for longer phrases',
    tags: ['half', 'melody'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      cycle: 8,
    }
  },
  {
    id: 'half-same-key',
    name: 'Half, Same Pitch',
    category: 'Slow',
    description: 'Half speed with the original pitch kept',
    tags: ['half', 'pitch'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      pitchShift: 0,
      pitchLock: 1,
      grainSize: 80,
    }
  },
  {
    id: 'double-time',
    name: 'Double Time',
    category: 'Fast',
    description: 'Twice the speed, an octave up',
    tags: ['fast', 'double'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 2,
    }
  },
  {
    id: 'tape-slow',
    name: 'Tape Slow',
    category: 'Worn',
    description: 'Half speed on a warm tape machine',
    tags: ['tape', 'warm'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      mode: 1,
      smoothing: 60,
    }
  },
  {
    id: 'vinyl-33',
    name: 'Vinyl 33',
    category: 'Worn',
    description: 'A slow wow once per turn, like a warped record',
    tags: ['vinyl', 'wow'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      mode: 3,
      smoothing: 60,
    }
  },
  {
    id: 'cassette-slow',
    name: 'Cassette Slow',
    category: 'Worn',
    description: 'Dull, wobbly and saturated',
    tags: ['cassette', 'flutter'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      mode: 4,
      smoothing: 70,
      analogWarmth: 15,
    }
  },
  {
    id: 'granular-cloud',
    name: 'Granular Cloud',
    category: 'Broken',
    description: 'Scattered grains blur the beat into a texture',
    tags: ['grains', 'texture'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      mode: 2,
      grainSize: 220,
      grainDensity: 12,
    }
  },
  {
    id: 'grainy-stretch',
    name: 'Grainy Stretch',
    category: 'Broken',
    description: 'Short rough grains at the original pitch',
    tags: ['grains', 'rough'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      pitchShift: 0,
      pitchLock: 1,
      mode: 2,
      grainSize: 60,
      grainDensity: 16,
    }
  },
  {
    id: 'glitch-stretch',
    name: 'Glitch Stretch',
    category: 'Broken',
    description: 'Half speed that keeps tripping over itself',
    tags: ['glitch', 'skips'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      mode: 5,
      smoothing: 20,
    }
  },
  {
    id: 'stutter-half',
    name: 'Stutter Half',
    category: 'Broken',
    description: 'Half speed restarted every beat',
    tags: ['stutter', 'beat'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      cycle: 1,
      smoothing: 10,
    }
  },
  {
    id: 'reverse-half',
    name: 'Reverse Half',
    category: 'Backwards',
    description: 'The bar you just heard, backwards at half speed',
    tags: ['reverse'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      reverse: 1,
    }
  },
  {
    id: 'reverse-glitch',
    name: 'Reverse Glitch',
    category: 'Backwards',
    description: 'Backwards with skips, turned round every two beats',
    tags: ['reverse', 'glitch'],
    author: 'DAWG Factory',
    settings: {
      timing: 1,
      rate: 0.5,
      reverse: 1,
      cycle: 2,
      mode: 5,
    }
  }
];
