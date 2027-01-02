/**
 * DAWG AUDIO — PLUGIN DESIGN SYSTEM & BRAND REGISTRY v3.0
 *
 * Unified boutique studio identity across all 20 DSP effect plugins.
 * Single source of truth for:
 *  - 7 DAWG Audio Studio Series palettes
 *  - Per-plugin brand names, model codes, topologies, and taglines
 *  - Chassis surfaces, hardware typography, spacing, and motion tokens
 */

export const DAWG_BRAND = {
  company: 'DAWG AUDIO',
  suite: 'STUDIO DSP SERIES',
  dspBadge: '64-BIT FLOAT',
  version: '3.0',
};

export const PluginColorPalette = {
  backgrounds: {
    primary: 'linear-gradient(180deg, var(--zenith-bg-secondary) 0%, var(--zenith-bg-primary) 100%)',
    secondary: 'linear-gradient(180deg, var(--zenith-bg-tertiary) 0%, var(--zenith-bg-secondary) 100%)',
    surface: 'rgba(var(--zenith-bg-secondary-rgb), 0.85)',
    surfaceRaised: 'rgba(var(--zenith-bg-tertiary-rgb), 0.9)',
    recessed: 'rgba(var(--zenith-bg-primary-rgb), 0.78)',
    accent: 'linear-gradient(135deg, var(--zenith-bg-tertiary) 0%, var(--zenith-bg-secondary) 100%)',
  },
  meters: {
    green: 'var(--zenith-success)',
    yellow: 'var(--zenith-warning)',
    orange: 'var(--zenith-accent-hot)',
    red: 'var(--zenith-error)',
    blue: 'var(--zenith-accent-cool)',
  },
  controls: {
    knobTrack: 'var(--zenith-border-medium)',
    knobFill: 'var(--zenith-accent-cool)',
    knobHandle: 'var(--zenith-text-primary)',
    faderTrack: 'var(--zenith-bg-primary)',
    faderHandle: 'var(--zenith-accent-cool)',
    buttonActive: 'var(--zenith-accent-cool)',
    buttonInactive: 'var(--zenith-bg-tertiary)',
  },
  status: {
    bypass: 'var(--zenith-text-tertiary)',
    active: 'var(--zenith-success)',
    warning: 'var(--zenith-warning)',
    error: 'var(--zenith-error)',
  },
};

export const PluginSpacing = {
  xs: '0.25rem',
  sm: '0.5rem',
  md: '1rem',
  lg: '1.5rem',
  xl: '2rem',
  xxl: '3rem',
};

export const PluginSpacingHeader = {
  padding: '0 16px',
};

export const PluginTypography = {
  title: {
    fontSize: '0.95rem',
    fontWeight: '800',
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    lineHeight: 1.1,
  },
  label: {
    fontSize: '0.625rem',
    fontWeight: '600',
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    lineHeight: 1.2,
  },
  value: {
    fontSize: '0.8125rem',
    fontWeight: '600',
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  description: {
    fontSize: '0.72rem',
    fontWeight: '400',
    opacity: 0.75,
    lineHeight: 1.4,
  },
};

export const PluginAnimations = {
  quick: '150ms cubic-bezier(0.4, 0, 0.2, 1)',
  normal: '240ms cubic-bezier(0.4, 0, 0.2, 1)',
  slow: '450ms cubic-bezier(0.4, 0, 0.2, 1)',
  easeOut: 'cubic-bezier(0, 0, 0.2, 1)',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
  easeInOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
};

/**
 * CATEGORY PALETTE REGISTRY v3.0 (Single Source of Truth)
 * Shared category palette consumed by useControlTheme and category lookup helpers.
 */
export const CATEGORY_PALETTE = {
  'dynamics-forge': {
    id: 'dynamics-forge',
    name: 'Dynamics Series',
    shortName: 'DYNAMICS',
    code: 'DYN',
    icon: 'DYN',
    primary: '#0EA5E9',
    secondary: '#38BDF8',
    accent: '#0C4A6E',
    glow: 'rgba(14, 165, 233, 0.35)',
    background: 'rgba(14, 165, 233, 0.08)',
    surfaceTint: 'rgba(14, 165, 233, 0.04)',
    gradient: 'linear-gradient(135deg, #0EA5E9 0%, #0369A1 100%)',
    description: 'Precision dynamics control — Compressors, limiters, transient shapers',
  },

  'spacetime-chamber': {
    id: 'spacetime-chamber',
    name: 'Spacetime Series',
    shortName: 'SPACETIME',
    code: 'SPC',
    icon: 'SPC',
    primary: '#A855F7',
    secondary: '#22D3EE',
    accent: '#581C87',
    glow: 'rgba(168, 85, 247, 0.35)',
    background: 'rgba(168, 85, 247, 0.08)',
    surfaceTint: 'rgba(168, 85, 247, 0.04)',
    gradient: 'linear-gradient(135deg, #A855F7 0%, #22D3EE 100%)',
    description: 'Algorithmic space & time — Reverbs and multi-tap delays',
  },

  'texture-lab': {
    id: 'texture-lab',
    name: 'Texture Series',
    shortName: 'TEXTURE',
    code: 'TXT',
    icon: 'TXT',
    primary: '#F97316',
    secondary: '#FDBA74',
    accent: '#7C2D12',
    glow: 'rgba(249, 115, 22, 0.35)',
    background: 'rgba(249, 115, 22, 0.08)',
    surfaceTint: 'rgba(249, 115, 22, 0.04)',
    gradient: 'linear-gradient(135deg, #F97316 0%, #C2410C 100%)',
    description: 'Analog warmth & harmonic drive — Tube, tape, clip, and bit-crush',
  },

  'modulation-machines': {
    id: 'modulation-machines',
    name: 'Modulation Series',
    shortName: 'MODULATION',
    code: 'MOD',
    icon: 'MOD',
    primary: '#EC4899',
    secondary: '#F472B6',
    accent: '#831843',
    glow: 'rgba(236, 72, 153, 0.35)',
    background: 'rgba(236, 72, 153, 0.08)',
    surfaceTint: 'rgba(236, 72, 153, 0.04)',
    gradient: 'linear-gradient(135deg, #EC4899 0%, #A855F7 100%)',
    description: 'Stereo motion & ensemble — Chorus, phaser, auto-panner',
  },

  'master-chain': {
    id: 'master-chain',
    name: 'Mastering Series',
    shortName: 'MASTERING',
    code: 'MST',
    icon: 'MST',
    primary: '#F59E0B',
    secondary: '#FCD34D',
    accent: '#78350F',
    glow: 'rgba(245, 158, 11, 0.35)',
    background: 'rgba(245, 158, 11, 0.08)',
    surfaceTint: 'rgba(245, 158, 11, 0.04)',
    gradient: 'linear-gradient(135deg, #F59E0B 0%, #B45309 100%)',
    description: 'Final-stage loudness & width — Maximizers, imagers, multiband OTT',
  },

  'spectral-weave': {
    id: 'spectral-weave',
    name: 'Spectral Series',
    shortName: 'SPECTRAL',
    code: 'EQS',
    icon: 'EQS',
    primary: '#10B981',
    secondary: '#34D399',
    accent: '#064E3B',
    glow: 'rgba(16, 185, 129, 0.35)',
    background: 'rgba(16, 185, 129, 0.08)',
    surfaceTint: 'rgba(16, 185, 129, 0.04)',
    gradient: 'linear-gradient(135deg, #10B981 0%, #047857 100%)',
    description: 'Surgical tone shaping — Dynamic EQ, analog filters, sub-harmonic bass',
  },

  'creative-chaos': {
    id: 'creative-chaos',
    name: 'Creative Series',
    shortName: 'CREATIVE',
    code: 'CRT',
    icon: 'CRT',
    primary: '#8B5CF6',
    secondary: '#C4B5FD',
    accent: '#4C1D95',
    glow: 'rgba(139, 92, 246, 0.35)',
    background: 'rgba(139, 92, 246, 0.08)',
    surfaceTint: 'rgba(139, 92, 246, 0.04)',
    gradient: 'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 100%)',
    description: 'Time, pitch & rhythmic transformation — Half-time, glitch, formant shift',
  },
};

/**
 * Legacy / human-readable category alias resolver
 */
const CATEGORY_ALIASES = {
  'cosmic-modulation': 'modulation-machines',
  'Cosmic Modulation': 'modulation-machines',
  'Modulation Machines': 'modulation-machines',
  'Modulation Series': 'modulation-machines',
  'rhythm-forge': 'creative-chaos',
  'The Rhythm Forge': 'creative-chaos',
  'Creative Chaos': 'creative-chaos',
  'Creative Series': 'creative-chaos',
  'The Dynamics Forge': 'dynamics-forge',
  'Dynamics Series': 'dynamics-forge',
  'The Spacetime Chamber': 'spacetime-chamber',
  'Spacetime Series': 'spacetime-chamber',
  'The Texture Lab': 'texture-lab',
  'Texture Series': 'texture-lab',
  'The Master Chain': 'master-chain',
  'Mastering Series': 'master-chain',
  'The Spectral Weave': 'spectral-weave',
  'Spectral Series': 'spectral-weave',
};

export const normalizeCategoryId = (categoryId) => {
  if (!categoryId) return 'dynamics-forge';
  if (CATEGORY_PALETTE[categoryId]) return categoryId;
  return CATEGORY_ALIASES[categoryId] || 'dynamics-forge';
};

export const getCategoryColors = (categoryId) => {
  return CATEGORY_PALETTE[normalizeCategoryId(categoryId)] || CATEGORY_PALETTE['dynamics-forge'];
};

export const getCategoryIds = () => Object.keys(CATEGORY_PALETTE);

/**
 * Individual Boutique Brand Registry for All 20 DAWG Audio Plugins
 */
export const PLUGIN_BRAND_REGISTRY = {
  // === DYNAMICS SERIES ===
  Compressor: {
    type: 'Compressor',
    brandName: 'PRESSURE VCA',
    modelCode: 'DYN-01',
    category: 'dynamics-forge',
    tagline: 'VCA / Opto / FET Dynamics Processor',
    topology: 'MULTIMODE COMP',
  },
  Limiter: {
    type: 'Limiter',
    brandName: 'BRICKWALL TP',
    modelCode: 'DYN-02',
    category: 'dynamics-forge',
    tagline: 'True-Peak Mastering Limiter',
    topology: '4X TRUE-PEAK',
  },
  Pedalboard: {
    type: 'Pedalboard',
    brandName: 'PEDALBOARD',
    modelCode: 'TEX-07',
    category: 'texture-lab',
    tagline: 'Guitar pedals and an amp, in any order',
    topology: 'SERIAL CHAIN',
  },
  DeEsser: {
    type: 'DeEsser',
    brandName: 'DE-ESSER',
    modelCode: 'DYN-04',
    category: 'dynamics-forge',
    tagline: 'Softens the S of a voice',
    topology: 'VOICE RELATIVE',
  },
  Gate: {
    type: 'Gate',
    brandName: 'GATE',
    modelCode: 'DYN-05',
    category: 'dynamics-forge',
    tagline: 'Keeps the quiet out',
    topology: 'GATE / EXPANDER',
  },
  Multiband: {
    type: 'Multiband',
    brandName: 'MULTIBAND',
    modelCode: 'DYN-06',
    category: 'dynamics-forge',
    tagline: 'A compressor for every part',
    topology: '2-4 BAND',
  },
  TransientDesigner: {
    type: 'TransientDesigner',
    brandName: 'SNAP SHAPER',
    modelCode: 'DYN-03',
    category: 'dynamics-forge',
    tagline: 'Multiband Transient Sculptor',
    topology: '3-BAND ENVELOPE',
  },

  // === MASTERING SERIES ===
  Maximizer: {
    type: 'Maximizer',
    brandName: 'APEX MAXIMIZER',
    modelCode: 'MST-01',
    category: 'master-chain',
    tagline: 'Loudness Maximizer & Soft Limiter',
    topology: 'LUFS / TP ENGINE',
  },
  Imager: {
    type: 'Imager',
    brandName: 'HORIZON IMAGER',
    modelCode: 'MST-02',
    category: 'master-chain',
    tagline: '4-Band Stereo Field Processor',
    topology: 'MID-SIDE MATRIX',
  },
  OTT: {
    type: 'OTT',
    brandName: 'HYPERDRIVE OTT',
    modelCode: 'MST-03',
    category: 'master-chain',
    tagline: '3-Band Upward/Downward Compressor',
    topology: 'X-OVER MULTIBAND',
  },

  // === SPECTRAL SERIES ===
  MultiBandEQ: {
    type: 'MultiBandEQ',
    brandName: 'PRISM EQ',
    modelCode: 'EQS-01',
    category: 'spectral-weave',
    tagline: 'Dynamic Parametric Equalizer',
    topology: 'WEBGL SPECTRAL',
  },
  TidalFilter: {
    type: 'TidalFilter',
    brandName: 'TIDAL VCF',
    modelCode: 'EQS-02',
    category: 'spectral-weave',
    tagline: 'Analog-Modeled Morphing Filter',
    topology: 'LADDER / SVF / LFO',
  },
  BassEnhancer808: {
    type: 'BassEnhancer808',
    brandName: 'SUBFORGE 808',
    modelCode: 'EQS-03',
    category: 'spectral-weave',
    tagline: 'Sub-Harmonic Bass Exciter',
    topology: '808 HARMONIC GEN',
  },

  // === TEXTURE SERIES ===
  Saturator: {
    type: 'Saturator',
    brandName: 'EMBER TUBE',
    modelCode: 'TXT-01',
    category: 'texture-lab',
    tagline: 'Multiband Tube & Tape Saturator',
    topology: 'TUBE / TAPE / OS',
  },
  Clipper: {
    type: 'Clipper',
    brandName: 'SHEAR CLIP',
    modelCode: 'TXT-02',
    category: 'texture-lab',
    tagline: 'Zero-Latency Harmonic Clipper',
    topology: 'HARD / SOFT CLIP',
  },
  ArcadeCrusher: {
    type: 'ArcadeCrusher',
    brandName: 'BITFORGE 8',
    modelCode: 'TXT-03',
    category: 'texture-lab',
    tagline: 'Lo-Fi Bit & Sample-Rate Crusher',
    topology: 'QUANTIZE / SRR',
  },
  Vinyl: {
    type: 'Vinyl',
    brandName: 'CRATE',
    modelCode: 'TXT-04',
    category: 'texture-lab',
    tagline: 'Old Record, Dust and Drift',
    topology: 'WEAR / WOW / CRACKLE',
  },
  MakeRoom: {
    type: 'MakeRoom',
    brandName: 'DALGAKIRAN',
    modelCode: 'DYN-07',
    category: 'dynamics-forge',
    tagline: 'Room for the Kick in the Bass',
    topology: 'SONG / LOW PART / PHASE',
  },
  Bugu: {
    type: 'Bugu',
    brandName: 'CRATE',
    modelCode: 'TXT-04',
    category: 'texture-lab',
    tagline: 'Misted Window for Melodies',
    topology: 'BREATH / TRACE / AIR',
  },

  // === SPACETIME SERIES ===
  ModernReverb: {
    type: 'ModernReverb',
    brandName: 'AETHER VERB',
    modelCode: 'SPC-01',
    category: 'spacetime-chamber',
    tagline: 'Algorithmic Space & Shimmer Reverb',
    topology: 'FDN / SHIMMER',
  },
  ModernDelay: {
    type: 'ModernDelay',
    brandName: 'CHRONO DELAY',
    modelCode: 'SPC-02',
    category: 'spacetime-chamber',
    tagline: 'Multi-Tap Tape & Digital Delay',
    topology: 'STEREO PING-PONG',
  },

  // === MODULATION SERIES ===
  StardustChorus: {
    type: 'StardustChorus',
    brandName: 'STARDUST CHORUS',
    modelCode: 'MOD-01',
    category: 'modulation-machines',
    tagline: 'Multi-Voice Ensemble Chorus',
    topology: '5-VOICE ENSEMBLE',
  },
  VortexPhaser: {
    type: 'VortexPhaser',
    brandName: 'VORTEX PHASER',
    modelCode: 'MOD-02',
    category: 'modulation-machines',
    tagline: '12-Stage Stereo Notch Phaser',
    topology: 'ALL-PASS LADDER',
  },
  OrbitPanner: {
    type: 'OrbitPanner',
    brandName: 'ORBIT PAN',
    modelCode: 'MOD-03',
    category: 'modulation-machines',
    tagline: 'Tempo-Synced Spatial Auto-Panner',
    topology: 'BINAURAL LFO',
  },

  // === CREATIVE SERIES ===
  HalfTime: {
    type: 'HalfTime',
    brandName: 'CHRONOS HALF',
    modelCode: 'CRT-01',
    category: 'creative-chaos',
    tagline: 'Granular Half-Speed Engine',
    topology: 'GRANULAR STRETCH',
  },
  RhythmFX: {
    type: 'RhythmFX',
    brandName: 'PULSE MATRIX',
    modelCode: 'CRT-02',
    category: 'creative-chaos',
    tagline: '16-Step Gate & Glitch Sequencer',
    topology: 'STEP MODULATOR',
  },
  PitchShifter: {
    type: 'PitchShifter',
    brandName: 'FORMANT SHIFT',
    modelCode: 'CRT-03',
    category: 'creative-chaos',
    tagline: 'Spectral Pitch & Formant Engine',
    topology: 'PVOC / PSOLA',
  },
};

export const PLUGIN_CATEGORY_MAP = Object.fromEntries(
  Object.entries(PLUGIN_BRAND_REGISTRY).map(([type, info]) => [type, info.category])
);

export const getPluginCategory = (pluginType) => {
  return PLUGIN_CATEGORY_MAP[pluginType] || 'dynamics-forge';
};

export const getPluginBrand = (pluginType) => {
  if (PLUGIN_BRAND_REGISTRY[pluginType]) {
    return PLUGIN_BRAND_REGISTRY[pluginType];
  }
  const readable = String(pluginType || 'Effect')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toUpperCase();
  return {
    type: pluginType,
    brandName: readable,
    modelCode: 'DSP-00',
    category: getPluginCategory(pluginType),
    tagline: 'DAWG Audio Studio Processor',
    topology: '64-BIT DSP',
  };
};
