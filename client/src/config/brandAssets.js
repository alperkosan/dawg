/**
 * Centralized AI Brand, Instrument & FX Visual Asset Registry for DAWG.
 * All assets are same-origin under /brand/ (compatible with COEP/coi-serviceworker).
 */

export const BRAND_ASSETS = {
  mark: '/brand/dawg-mark.png',
  icon64: '/brand/dawg-icon-64.png',
  splashBg: '/brand/studio-splash-bg.jpg',
  socialHero: '/brand/social-hero.jpg',
  inspectorEmpty: '/brand/inspector-empty.jpg',
};

export const INSTRUMENT_CATEGORY_ICONS = {
  sampler: '/brand/inst-sampler.jpg',
  multiSampler: '/brand/inst-drift.jpg',
  vaSynth: '/brand/inst-volt.jpg',
  zenithSynth: '/brand/inst-nova.jpg',
  aiInstrument: '/brand/inst-pulse.jpg',
};

const FX_ICON_MAP = {
  // EQ & Spectral
  MultiBandEQ: '/brand/fx-eq.jpg',
  AdvancedEQ: '/brand/fx-eq.jpg',
  TidalFilter: '/brand/fx-eq.jpg',
  Imager: '/brand/fx-eq.jpg',

  // Dynamics
  Compressor: '/brand/fx-compressor.jpg',
  OTT: '/brand/fx-compressor.jpg',
  SidechainCompressor: '/brand/fx-compressor.jpg',
  DeEsser: '/brand/fx-compressor.jpg',
  Gate: '/brand/fx-compressor.jpg',
  Multiband: '/brand/fx-compressor.jpg',
  Pedalboard: '/brand/fx-saturator.jpg',
  TransientDesigner: '/brand/fx-compressor.jpg',

  // Limiting & Loudness
  Limiter: '/brand/fx-limiter.jpg',
  Clipper: '/brand/fx-limiter.jpg',
  Maximizer: '/brand/fx-limiter.jpg',

  // Reverb & Space
  Reverb: '/brand/fx-reverb.jpg',
  ModernReverb: '/brand/fx-reverb.jpg',
  AtmosMachine: '/brand/fx-reverb.jpg',
  StardustChorus: '/brand/fx-reverb.jpg',

  // Delay & Time / Modulation
  Delay: '/brand/fx-delay.jpg',
  ModernDelay: '/brand/fx-delay.jpg',
  FeedbackDelay: '/brand/fx-delay.jpg',
  HalfTime: '/brand/fx-delay.jpg',
  VortexPhaser: '/brand/fx-delay.jpg',
  OrbitPanner: '/brand/fx-delay.jpg',
  PitchShifter: '/brand/fx-delay.jpg',
  RhythmFX: '/brand/fx-delay.jpg',
  Scratcher: '/brand/fx-saturator.jpg',

  // Saturation & Tone
  Saturator: '/brand/fx-saturator.jpg',
  ArcadeCrusher: '/brand/fx-saturator.jpg',
  Vinyl: '/brand/fx-saturator.jpg',
  MakeRoom: '/brand/fx-compressor.jpg',
  Bugu: '/brand/fx-reverb.jpg',
  BassEnhancer808: '/brand/fx-saturator.jpg',
};

/** The cover of a record of the Crate; the small one is for the box, the large one comes when it is looked at. */
export const crateCover = (id, small = false) => `/brand/crate/${small ? 'small/' : ''}${id}.webp`;

export function getEffectIconSrc(effectType) {
  if (!effectType) return '/brand/fx-eq.jpg';
  if (FX_ICON_MAP[effectType]) return FX_ICON_MAP[effectType];
  const lower = String(effectType).toLowerCase();
  if (lower.includes('eq') || lower.includes('filter') || lower.includes('imag')) return '/brand/fx-eq.jpg';
  if (lower.includes('limit') || lower.includes('clip') || lower.includes('maxim')) return '/brand/fx-limiter.jpg';
  if (lower.includes('comp') || lower.includes('ott') || lower.includes('trans')) return '/brand/fx-compressor.jpg';
  if (lower.includes('reverb') || lower.includes('atmos') || lower.includes('chorus')) return '/brand/fx-reverb.jpg';
  if (lower.includes('delay') || lower.includes('time') || lower.includes('phas') || lower.includes('pan') || lower.includes('pitch') || lower.includes('rhythm')) return '/brand/fx-delay.jpg';
  if (lower.includes('sat') || lower.includes('crush') || lower.includes('bass') || lower.includes('808')) return '/brand/fx-saturator.jpg';
  return '/brand/fx-eq.jpg';
}
