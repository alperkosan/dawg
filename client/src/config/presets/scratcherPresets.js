/** Scratcher turntable & battle-mixer factory presets. */
export const scratcherPresets = [
  {
    id: 'boom-bap-hook',
    name: 'Boom-Bap Hook',
    category: 'Hip-Hop',
    description: 'Chirp-chirp-tear-drag phrase (fik fik fikuuoğv)',
    tags: ['scratch', 'boombap', 'hook', 'chirp'],
    author: 'DAWG Factory',
    settings: {
      mode: 3, source: 1, triggerMode: 0, cycle: 2, range: 550,
      inertia: 4.5, faderCut: 1.8, stylus: 85, pitch: 0, wet: 1, fader: 1,
    },
  },
  {
    id: 'chirp-cuts',
    name: 'Chirp Cuts',
    category: 'Battle',
    description: 'Sharp forward chirps with razor crossfader cuts',
    tags: ['scratch', 'chirp', 'battle'],
    author: 'DAWG Factory',
    settings: {
      mode: 2, source: 2, triggerMode: 0, cycle: 2, range: 460,
      inertia: 3.5, faderCut: 1.4, stylus: 88, pitch: 2, wet: 1, fader: 1,
    },
  },
  {
    id: 'transformer-run',
    name: 'Transformer Run',
    category: 'Battle',
    description: 'Four rapid battle-mixer cuts into a smooth pull back',
    tags: ['scratch', 'transformer', 'cuts'],
    author: 'DAWG Factory',
    settings: {
      mode: 4, source: 1, triggerMode: 0, cycle: 2, range: 600,
      inertia: 4.2, faderCut: 1.5, stylus: 85, pitch: 0, wet: 1, fader: 1,
    },
  },
  {
    id: 'flare-crab',
    name: 'Flare / Crab',
    category: 'Battle',
    description: 'Fast multi-click battle flare forward and reverse',
    tags: ['scratch', 'flare', 'crab'],
    author: 'DAWG Factory',
    settings: {
      mode: 5, source: 2, triggerMode: 0, cycle: 2, range: 520,
      inertia: 3.2, faderCut: 1.3, stylus: 90, pitch: 1, wet: 1, fader: 1,
    },
  },
  {
    id: 'baby-groove',
    name: 'Baby Groove',
    category: 'Hip-Hop',
    description: 'Classic open-fader forward and back vinyl wave',
    tags: ['scratch', 'baby', 'oldschool'],
    author: 'DAWG Factory',
    settings: {
      mode: 1, source: 3, triggerMode: 0, cycle: 2, range: 540,
      inertia: 5.5, faderCut: 3.0, stylus: 80, pitch: -2, wet: 1, fader: 1,
    },
  },
  {
    id: 'tear-turnaround',
    name: 'Tear & Drag',
    category: 'Hip-Hop',
    description: 'Two-step forward tear into a deep reverse vinyl drag',
    tags: ['scratch', 'tear', 'turnaround'],
    author: 'DAWG Factory',
    settings: {
      mode: 6, source: 1, triggerMode: 0, cycle: 2, range: 640,
      inertia: 5.8, faderCut: 2.0, stylus: 86, pitch: -1, wet: 1, fader: 1,
    },
  },
  {
    id: 'live-track-scratch',
    name: 'Live Track Scratch',
    category: 'Creative',
    description: 'Captures and scratches live incoming track audio',
    tags: ['scratch', 'live', 'remix'],
    author: 'DAWG Factory',
    settings: {
      mode: 3, source: 0, triggerMode: 0, cycle: 2, range: 650,
      inertia: 4.5, faderCut: 1.8, stylus: 70, pitch: 0, wet: 1, fader: 1,
    },
  },
  {
    id: 'manual-deck',
    name: 'Manual Deck',
    category: 'Performance',
    description: 'Drag the platter live or automate Position and Fader on the timeline',
    tags: ['scratch', 'manual', 'automation'],
    author: 'DAWG Factory',
    settings: {
      mode: 0, source: 1, triggerMode: 0, cycle: 2, range: 600,
      inertia: 4.0, faderCut: 1.6, stylus: 85, pitch: 0, wet: 1, fader: 1,
    },
  },
];
