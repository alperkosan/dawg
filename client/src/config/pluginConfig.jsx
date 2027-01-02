/**
 * DAWG Plugin Registry - Clean Architecture
 *
 * Current plugin definitions are the registry entries below.
 * Each entry identifies its UI, defaults, presets and window sizes.
 */

// Tier 1: Core Effects
import SaturatorUI_V2 from '@/components/plugins/effects/SaturatorUI_V2'; // ✨ v2.0
import AdvancedCompressorUI_V2 from '@/components/plugins/effects/AdvancedCompressorUI_V2'; // ✨ v2.0
import OTTUI_V2 from '@/components/plugins/effects/OTTUI_V2'; // ✨ v2.0
import { AdvancedEQUI } from '@/components/plugins/effects/AdvancedEQUI.jsx';
import MultiBandEQUI_V2 from '@/components/plugins/effects/MultiBandEQUI_V2.jsx'; // ✨ v2.0
import ReverbUI from '@/components/plugins/reverb/ReverbUI';
import { DEFAULTS as REVERB_DEFAULTS } from '@/lib/audio/effects/reverb/rules';
import DelayUI from '@/components/plugins/delay/DelayUI';
import { DEFAULTS as DELAY_DEFAULTS } from '@/lib/audio/effects/delay/rules';

// Presets
import { EQ_FACTORY_PRESETS } from '@/config/presets/eqPresets.js';
import { delayPresets } from '@/config/presets/delayPresets.js';
import { saturatorPresets } from '@/config/presets/saturatorPresets_simple.js';
import { compressorPresets } from '@/config/presets/compressorPresets_simple.js';
import { ottPresets } from '@/config/presets/ottPresets.js';
import { tidalFilterPresets } from '@/config/presets/tidalFilterPresets.js';
import { stardustChorusPresets } from '@/config/presets/stardustChorusPresets.js';
import { vortexPhaserPresets } from '@/config/presets/vortexPhaserPresets.js';
import { orbitPannerPresets } from '@/config/presets/orbitPannerPresets.js';
import { arcadeCrusherPresets } from '@/config/presets/arcadeCrusherPresets.js';
import { vinylPresets } from '@/config/presets/vinylPresets.js';
import { pitchShifterPresets } from '@/config/presets/pitchShifterPresets.js';
import { bassEnhancer808Presets } from '@/config/presets/bassEnhancer808Presets.js';
import { pedalboardPresets } from '@/config/presets/pedalboardPresets.js';
import { defaultSettings as pedalboardDefaults } from '@/lib/audio/effects/pedalboard/pedals';
import { deesserPresets } from '@/config/presets/deesserPresets.js';
import { transientDesignerPresets } from '@/config/presets/transientDesignerPresets.js';
import { halfTimePresets } from '@/config/presets/halfTimePresets.js';
import { limiterPresets } from '@/config/presets/limiterPresets.js';
import { clipperPresets } from '@/config/presets/clipperPresets.js';
import { rhythmFXPresets } from '@/config/presets/rhythmFXPresets.js';
import { scratcherPresets } from '@/config/presets/scratcherPresets.js';
import { maximizerPresets } from '@/config/presets/maximizerPresets.js';
import { imagerPresets } from '@/config/presets/imagerPresets.js';
import { reverbPresets } from '@/config/presets/reverbPresets.js';

// Tier 2: Creative Effects
import TidalFilterUI_V2 from '@/components/plugins/effects/TidalFilterUI_V2'; // ✨ v2.0
import StardustChorusUI_V2 from '@/components/plugins/effects/StardustChorusUI_V2'; // ✨ v2.0
import VortexPhaserUI_V2 from '@/components/plugins/effects/VortexPhaserUI_V2'; // ✨ v2.0
import OrbitPannerUI_V2 from '@/components/plugins/effects/OrbitPannerUI_V2'; // ✨ v2.0

// Tier 3: Specialized
import ArcadeCrusherUI_V2 from '@/components/plugins/effects/ArcadeCrusherUI_V2'; // ✨ v2.0
import CrateUI from '@/components/plugins/crate/CrateUI';
import BuguUI from '@/components/plugins/bugu/BuguUI';
import MakeRoomUI from '@/components/plugins/make-room/MakeRoomUI';
import { DEFAULTS as ROOM_DEFAULTS } from '@/lib/audio/effects/make-room/settings';
import { DEFAULTS as BUGU_DEFAULTS } from '@/lib/audio/effects/bugu/sounds';
import { RAW_DEFAULTS as CRATE_DEFAULTS } from '@/lib/audio/effects/crate/discs';
import PitchShifterUI_V2 from '@/components/plugins/effects/PitchShifterUI_V2'; // ✨ v2.0
import BassEnhancer808UI_V2 from '@/components/plugins/effects/BassEnhancer808UI_V2'; // ✨ v2.0
import PedalboardUI from '@/components/plugins/pedalboard/PedalboardUI';
import DeEsserUI from '@/components/plugins/deesser/DeEsserUI';
import GateUI from '@/components/plugins/gate/GateUI';
import MultibandUI from '@/components/plugins/multiband/MultibandUI';
import { gatePresets } from '@/config/presets/gatePresets';
import { multibandPresets } from '@/config/presets/multibandPresets';
import TransientUI from '@/components/plugins/transient/TransientUI';
import { DEFAULTS as TRANSIENT_DEFAULTS } from '@/lib/audio/effects/transient/rules';
import HalfTimeUI_V2 from '@/components/plugins/effects/HalfTimeUI_V2'; // ✨ v2.0
import LimiterUI from '@/components/plugins/limiter/LimiterUI';
import { DEFAULTS as LIMITER_DEFAULTS } from '@/lib/audio/effects/limiter/rules';
import ClipperUI_V2 from '@/components/plugins/effects/ClipperUI_V2'; // ✨ v2.0
import RhythmFXUI_V2 from '@/components/plugins/effects/RhythmFXUI_V2'; // ✨ v2.0
import ScratcherUI_V2 from '@/components/plugins/effects/ScratcherUI_V2'; // ✨ v2.0

// Master Chain
import MaximizerUI_V2 from '@/components/plugins/effects/MaximizerUI_V2'; // ✨ v2.0
import ImagerUI_V2 from '@/components/plugins/effects/ImagerUI_V2'; // ✨ v2.0
import { METERS } from './meterPlugins';

/**
 * @file pluginConfig.jsx
 * @description Tüm eklentilerin merkezi tanım dosyası.
 * Her eklenti için başlangıç ve minimum pencere boyutları eklendi.
 */
export const pluginRegistry = {
  'Saturator': {
    type: 'Saturator',
    category: 'The Texture Lab',
    story: "Vintage tüp amplifikatörlerin sıcaklığı - From subtle warmth to molten distortion.",
    toneNode: 'Saturator',
    uiComponent: SaturatorUI_V2,
    plate: true,
    initialSize: { width: 880, height: 500 },
    minSize: { width: 850, height: 440 },
    defaultSettings: {
      steady: 1,
      distortion: 0.25,  // More conservative starting point
      wet: 0.7,          // Blend for musicality instead of 100% wet
      autoGain: 1,
      makeup: 1,
      lowCutFreq: 20,    // Full range
      highCutFreq: 20000,
      tone: 0,
      headroom: 0,
      multiband: 0,
      lowMidCrossover: 250,
      midHighCrossover: 2500,
      lowDrive: 1.0,
      midDrive: 1.0,
      highDrive: 1.0,
      lowMix: 1.0,
      midMix: 1.0,
      highMix: 1.0,
      // ✅ NEW: Oversampling, Drive Curve, and Tape Modeling
      oversampling: 2,    // 2x oversampling by default
      driveCurve: 3,      // Tube mode by default
      tapeBias: 0.5,
      tapeWow: 0,
      tapeFlutter: 0,
      tapeSpeed: 1.0
    },
    // ✨ v2.0: Factory presets managed by PresetManager
    presets: saturatorPresets
  },
  'Compressor': {
    type: 'Compressor',
    category: 'The Dynamics Forge',
    story: "Kozmik Atölye'nin presi - From gentle control to aggressive limiting.",
    toneNode: 'Compressor',
    uiComponent: AdvancedCompressorUI_V2,
    plate: true,
    initialSize: { width: 920, height: 572 },
    minSize: { width: 850, height: 440 },
    defaultSettings: {
      threshold: -20,      // Less aggressive starting point
      ratio: 3,            // More musical ratio (3:1)
      attack: 0.005,       // 5ms - versatile medium-fast attack
      release: 0.15,       // 150ms - more musical release
      knee: 10,            // Soft knee for transparency
      wet: 1.0,
      lookahead: 3,        // Professional default
      stereoLink: 100,     // Full stereo link
      autoMakeup: 0,       // Disabled by default
      makeup: 1,
      upwardRatio: 2,
      upwardDepth: 0,      // Disabled by default
      // 🎯 NEW v2.0: Detection mode defaults
      detectionMode: 0,    // 0=Peak (default), 1=RMS
      rmsWindow: 10,       // 10ms RMS window (SSL-style)
      // 🎯 NEW: Compressor model (0=Clean/VCA, 1=Opto, 2=FET)
      compressorModel: 0, // 0=Clean/VCA (transparent), 1=Opto (musical), 2=FET (aggressive)
      // 🎯 NEW: Mix/Blend control for parallel compression
      mix: 100,            // 100% = full compression, 0% = dry (parallel compression)
      // Sidechain defaults
      scEnable: 0,
      scGain: 0,
      scFilterType: 1,     // 1=HPF
      scFreq: 150,
      scListen: 0
    },
    // ✨ v2.0: Factory presets managed by PresetManager
    presets: compressorPresets
  },
  'OTT': {
    type: 'OTT',
    name: 'Hyperdrive OTT',
    brandName: 'HYPERDRIVE OTT',
    modelCode: 'MST-03',
    category: 'Mastering Series',
    story: "3-band upward/downward multiband dynamics engine.",
    toneNode: 'OTT',
    uiComponent: OTTUI_V2, // ✨ v2.0
    plate: true,
    initialSize: { width: 880, height: 520 },
    minSize: { width: 800, height: 470 },
    defaultSettings: {
      depth: 0.3,          // Gentler starting point (30%)
      time: 0.5,           // Medium timing
      lowUpRatio: 2.5,     // Gentler low-end compression
      lowDownRatio: 2.5,
      lowGain: 0,
      midUpRatio: 3,       // Standard mid-range
      midDownRatio: 3,
      midGain: 0,
      highUpRatio: 3,      // Standard high-end
      highDownRatio: 3,
      highGain: 0,
      lowCrossover: 250,   // Hz
      highCrossover: 2500, // Hz
      wet: 1.0
    },
    // ✨ v2.0: Factory presets managed by PresetManager
    // See: @/config/presets/ottPresets.js
    presets: ottPresets
  },
  'MultiBandEQ': {
    type: 'MultiBandEQ',
    category: 'The Spectral Weave',
    story: "Parametric EQ: any number of bands, each static or dynamic",
    toneNode: 'MultiBandEQ',
    uiComponent: MultiBandEQUI_V2,
    plate: true,
    initialSize: { width: 880, height: 540 },
    minSize: { width: 760, height: 460 },
    // Every band needs a unique, lasting id
    defaultSettings: {
      bands: [
        { id: 'band-1', type: 'highpass', frequency: 30, gain: 0, q: 0.71, active: true },    // Sub rumble filter
        { id: 'band-2', type: 'lowshelf', frequency: 100, gain: 0, q: 0.71, active: true },   // Bass shelf
        { id: 'band-3', type: 'peaking', frequency: 500, gain: 0, q: 1.0, active: true },     // Low-mid
        { id: 'band-4', type: 'peaking', frequency: 2000, gain: 0, q: 1.0, active: true },    // Presence
        { id: 'band-5', type: 'highshelf', frequency: 10000, gain: 0, q: 0.71, active: true } // Air
      ],
      wet: 1.0,
      output: 1.0,
      scSourceId: '' // the channel that dynamic bands with key 'side' listen to
    },
    // v2.0: Factory presets managed by PresetManager
    presets: EQ_FACTORY_PRESETS
  },
  'TidalFilter': {
    type: 'TidalFilter',
    category: 'The Spectral Weave',
    story: "Resonant filter with four characters, drive and a cutoff LFO",
    toneNode: 'TidalFilter',
    uiComponent: TidalFilterUI_V2,
    plate: true,
    initialSize: { width: 880, height: 520 },
    minSize: { width: 840, height: 440 },
    defaultSettings: {
      sweep: 1,
      cutoff: 1000,
      resonance: 0.5,
      filterType: 0, // 0 low pass, 0.33 band pass, 0.66 high pass, 1 notch
      drive: 1.0,
      wet: 1.0,
      filterModel: 0, // 0 clean, 1 ladder, 2 gritty, 3 smooth
      lfoEnabled: 0,
      lfoRate: 1.0,
      lfoDepth: 0.5,
      lfoShape: 0, // 0=sine, 1=triangle, 2=square, 3=sawtooth
      lfoTempoSync: 0,
      lfoNoteDivision: 3 // 1/4 note
      // bpm is not a setting: the window stores the project tempo beside these
    },
    presets: tidalFilterPresets
  },
  'StardustChorus': {
    type: 'StardustChorus',
    category: 'Cosmic Modulation',
    story: "One to five drifting copies of the sound, spread across the stereo field",
    toneNode: 'StardustChorus',
    uiComponent: StardustChorusUI_V2,
    plate: true,
    initialSize: { width: 840, height: 500 },
    minSize: { width: 720, height: 420 },
    defaultSettings: {
      steady: 1,
      rate: 0.6,
      delayTime: 8,
      depth: 0.4,
      voices: 3,
      stereoWidth: 0.8,
      wet: 0.4
    },
    // ✨ v2.0: Factory presets managed by PresetManager
    // See: @/config/presets/stardustChorusPresets.js
    presets: stardustChorusPresets
  },
  'VortexPhaser': {
    type: 'VortexPhaser',
    category: 'Cosmic Modulation',
    story: "One to six notches sweeping through the sound",
    toneNode: 'VortexPhaser',
    uiComponent: VortexPhaserUI_V2,
    plate: true,
    initialSize: { width: 860, height: 500 },
    minSize: { width: 740, height: 420 },
    defaultSettings: {
      blend: 1,
      steady: 1,
      rate: 0.5,
      depth: 0.6,
      stages: 4,
      feedback: 0.3,
      stereoPhase: 90,
      wet: 0.7
    },
    // ✨ v2.0: Factory presets managed by PresetManager
    // See: @/config/presets/vortexPhaserPresets.js
    presets: vortexPhaserPresets
  },
  'OrbitPanner': {
    type: 'OrbitPanner',
    category: 'Cosmic Modulation',
    story: "Moves the sound from side to side, free or in time with the song",
    toneNode: 'OrbitPanner',
    uiComponent: OrbitPannerUI_V2,
    plate: true,
    initialSize: { width: 800, height: 520 },
    minSize: { width: 680, height: 430 },
    defaultSettings: {
      bass: 1,
      rate: 1.0,
      depth: 0.7,
      shape: 0,
      stereoWidth: 1.0,
      wet: 1.0,
      // ✅ NEW: Tempo sync
      tempoSync: 0,
      noteDivision: 3, // 1/4 note
      bpm: 120
    },
    presets: orbitPannerPresets
  },
  'ArcadeCrusher': {
    type: 'ArcadeCrusher',
    category: 'The Texture Lab',
    story: "Professional bit-crushing with retro arcade aesthetics - v2.0",
    toneNode: 'ArcadeCrusher',
    uiComponent: ArcadeCrusherUI_V2,
    plate: true,
    initialSize: { width: 760, height: 480 },
    minSize: { width: 660, height: 430 },
    defaultSettings: {
      steady: 1,
      level: 1,
      bitDepth: 8,
      sampleRateReduction: 2,
      lowCut: 20,
      highCut: 20000,
      crush: 0.5,
      wet: 1.0
    },
    presets: arcadeCrusherPresets
  },
  'Vinyl': {
    type: 'Vinyl',
    category: 'The Texture Lab',
    story: "Makes a sound seem to come off an old record: worn tone, drifting pitch, dust and hiss",
    toneNode: 'Vinyl',
    uiComponent: CrateUI,
    plate: true, // draws its own frame, as the plates do
    initialSize: { width: 720, height: 440 },
    minSize: { width: 330, height: 200 },
    defaultSettings: CRATE_DEFAULTS, // without a record; a new one opens with one, see useMixerStore
    presets: vinylPresets
  },
  'Bugu': {
    type: 'Bugu',
    category: 'The Spacetime Chamber',
    story: "Puts a melody behind a misted window: twelve sounds, a breath before every phrase, bars wiped clear",
    toneNode: 'Bugu',
    uiComponent: BuguUI,
    plate: true, // draws its own frame, as the plates do
    initialSize: { width: 720, height: 440 },
    minSize: { width: 600, height: 370 },
    defaultSettings: BUGU_DEFAULTS,
    presets: [] // its sounds are its presets
  },
  'MakeRoom': {
    type: 'MakeRoom',
    category: 'The Dynamics Forge',
    story: "Makes room for the kick in the bass: listens to the whole song, moves only the low part, gives it right back",
    toneNode: 'MakeRoom',
    uiComponent: MakeRoomUI,
    plate: true, // draws its own frame, as the plates do
    initialSize: { width: 720, height: 440 },
    minSize: { width: 330, height: 202 },
    defaultSettings: ROOM_DEFAULTS,
    presets: [] // the song is its preset
  },
  'PitchShifter': {
    type: 'PitchShifter',
    category: 'The Texture Lab',
    story: "Professional pitch-shifting with harmonic visualization - v2.0",
    toneNode: 'PitchShifter',
    uiComponent: PitchShifterUI_V2, // ✨ v2.0
    plate: true,
    initialSize: { width: 880, height: 490 },
    minSize: { width: 820, height: 420 },
    defaultSettings: {
      steady: 1,
      timing: 1,
      pitch: 0,
      fineTune: 0,
      formantShift: 0,
      quality: 1,        // Unused; kept for saved projects
      pitchAlgorithm: 1, // 0=Fast, 1=Smooth, 2=Punchy
      // ✅ NEW: Formant Preservation (0=off, 1=on)
      formantPreservation: 0,
      inputGain: 0,
      outputGain: 0,
      wet: 1.0
      // Note: windowSize removed - now auto-optimized to prevent phaser artifacts
    },
    presets: pitchShifterPresets
  },
  'BassEnhancer808': {
    type: 'BassEnhancer808',
    category: 'The Dynamics Forge',
    story: "Professional 808-style bass enhancement with TASTE & TEXTURE - v2.0",
    toneNode: 'BassEnhancer808',
    uiComponent: BassEnhancer808UI_V2,
    plate: true,
    initialSize: { width: 800, height: 480 },
    minSize: { width: 700, height: 430 },
    defaultSettings: {
      steady: 1,
      subBoost: 0.5,
      saturation: 0.5,
      punch: 0.5,
      taste: 0.5,
      texture: 0.5,
      wet: 1.0
    },
    presets: bassEnhancer808Presets
  },
  'Pedalboard': {
    type: 'Pedalboard',
    name: 'Pedalboard',
    description: 'Guitar pedals and an amp, wired in the order you put them',
    category: 'The Texture Lab',
    story: 'One signal on its way from pedal to pedal',
    toneNode: 'Pedalboard',
    uiComponent: PedalboardUI,
    plate: true,
    initialSize: { width: 946, height: 562 },
    minSize: { width: 340, height: 660 },
    defaultSettings: pedalboardDefaults,
    presets: pedalboardPresets
  },
  'DeEsser': {
    type: 'DeEsser',
    name: 'De-esser',
    description: 'Softens the S of a voice and leaves the rest alone',
    category: 'The Dynamics Forge',
    story: 'Every S against the voice it belongs to',
    toneNode: 'DeEsser',
    uiComponent: DeEsserUI,
    plate: true,
    initialSize: { width: 720, height: 430 },
    minSize: { width: 360, height: 320 },
    defaultSettings: { amount: 0.7, freq: 5500 },
    presets: deesserPresets
  },
  'Gate': {
    type: 'Gate',
    name: 'Gate',
    description: 'Lets a sound through while it is loud enough and holds the rest back',
    category: 'The Dynamics Forge',
    story: 'The last seconds of a channel, and the gate at their end',
    toneNode: 'Gate',
    uiComponent: GateUI,
    plate: true,
    initialSize: { width: 820, height: 500 },
    minSize: { width: 360, height: 400 },
    defaultSettings: { expand: 0, threshold: -40, hysteresis: 4, ratio: 2, range: 80, attack: 0.5, hold: 40, release: 120, lookahead: 2, low: 20, high: 20000, scSourceId: '' },
    presets: gatePresets
  },
  'Multiband': {
    type: 'Multiband',
    name: 'Multiband',
    description: 'A compressor for every part of the spectrum',
    category: 'The Dynamics Forge',
    story: 'Every part of a sound, pressed on its own',
    toneNode: 'Multiband',
    uiComponent: MultibandUI,
    plate: true,
    initialSize: { width: 880, height: 530 },
    minSize: { width: 380, height: 420 },
    defaultSettings: {
      count: 3, cut1: 150, cut2: 2500, cut3: 7000, knee: 6, wet: 1, output: 0,
      ...Object.fromEntries([1, 2, 3, 4].flatMap((i) => Object.entries({ On: 1, Threshold: -24, Ratio: 2, Attack: 15, Release: 150, Gain: 0 }).map(([key, value]) => [`band${i}${key}`, value])))
    },
    presets: multibandPresets
  },
  'TransientDesigner': {
    type: 'TransientDesigner',
    name: 'Transient',
    description: 'Makes a hit harder or softer, its tail shorter or longer',
    category: 'The Dynamics Forge',
    story: 'One hit of the channel, held at both ends',
    toneNode: 'TransientDesigner',
    uiComponent: TransientUI,
    plate: true,
    initialSize: { width: 760, height: 450 },
    minSize: { width: 380, height: 320 },
    defaultSettings: { ...TRANSIENT_DEFAULTS },
    presets: transientDesignerPresets
  },
  'ModernReverb': {
    type: 'ModernReverb',
    name: 'Reverb',
    description: 'Professional algorithmic reverb with early reflections',
    category: 'The Spacetime Chamber',
    story: 'Sesi içine alan oda: açık tizler, iki yana ayrı yansımalar',
    toneNode: 'ModernReverb',
    uiComponent: ReverbUI,
    plate: true,
    initialSize: { width: 760, height: 450 },
    minSize: { width: 380, height: 320 },
    defaultSettings: { ...REVERB_DEFAULTS },
    presets: reverbPresets
  },
  'ModernDelay': {
    type: 'ModernDelay',
    name: 'Delay',
    description: 'Professional multi-tap stereo delay engine',
    category: 'The Spacetime Chamber',
    story: 'Multi-tap stereo delay - Ping-pong, filtre ve saturasyon',
    toneNode: 'ModernDelay',
    uiComponent: DelayUI,
    plate: true,
    initialSize: { width: 760, height: 450 },
    minSize: { width: 380, height: 320 },
    defaultSettings: { ...DELAY_DEFAULTS },
    presets: delayPresets
  },
  'HalfTime': {
    type: 'HalfTime',
    category: 'The Spacetime Chamber',
    story: 'Plays each bar at half speed, in time with the song',
    toneNode: 'HalfTime',
    uiComponent: HalfTimeUI_V2,
    plate: true,
    initialSize: { width: 880, height: 500 },
    minSize: { width: 800, height: 440 },
    defaultSettings: {
      timing: 1,
      rate: 0.5,
      cycle: 4,
      bpm: 120,
      smoothing: 50,
      pitchShift: -12,
      grainSize: 100,
      grainDensity: 8,
      pitchLock: 0,
      mix: 100,
      mode: 0,
      analogWarmth: 0,
      glitchAmount: 0,
      reverse: 0
    },
    presets: halfTimePresets
  },
  'Limiter': {
    type: 'Limiter',
    name: 'Limiter',
    description: 'Makes a finished song as loud as it can get without crushing its hits',
    category: 'The Dynamics Forge',
    story: 'Lifts the whole song up to a ceiling nothing passes',
    toneNode: 'Limiter',
    uiComponent: LimiterUI,
    plate: true,
    initialSize: { width: 720, height: 440 },
    minSize: { width: 330, height: 200 },
    defaultSettings: { ...LIMITER_DEFAULTS },
    presets: limiterPresets
  },
  'Clipper': {
    type: 'Clipper',
    category: 'The Texture Lab',
    story: 'Aggressive peak shaping with harmonic generation - v2.0',
    toneNode: 'Clipper',
    uiComponent: ClipperUI_V2, // ✨ v2.0
    plate: true,
    initialSize: { width: 860, height: 480 },
    minSize: { width: 780, height: 420 },
    defaultSettings: {
      ceiling: 0.0,
      hardness: 100,
      harmonics: 0,
      preGain: 0,
      postGain: 0,
      mix: 100,
      mode: 0,
      dcFilter: 1,
      oversample: 2
    },
    presets: clipperPresets
  },
  'RhythmFX': {
    type: 'RhythmFX',
    name: 'Rhythm FX',
    description: 'Infinite rhythmic possibilities - gate, stutter, glitch, repeat, reverse',
    category: 'The Rhythm Forge',
    story: 'Infinite rhythmic possibilities - gate, stutter, glitch, repeat, reverse - v2.0',
    toneNode: 'RhythmFX',
    uiComponent: RhythmFXUI_V2,
    plate: true,
    initialSize: { width: 880, height: 520 },
    minSize: { width: 800, height: 460 },
    defaultSettings: {
      timing: 1,
      sliceBeats: 0,
      pattern: new Array(16).fill(1),
      division: 16,
      chance: 100,
      intensity: 100,
      swing: 50,
      gateLength: 100,
      bufferSize: 500,
      fadeTime: 10,
      glitchAmount: 50,
      tapeSpeed: 100,
      mode: 0,
      bpm: 128,
      tempoSync: 1,
      noteDivision: 0.25
    },
    presets: rhythmFXPresets
  },
  'Scratcher': {
    type: 'Scratcher',
    name: 'Scratcher',
    description: 'Physical turntable platter scrubbing and battle-mixer crossfader cuts',
    category: 'The Rhythm Forge',
    story: 'Real bidirectional vinyl scratch kinematics with battle crossfader',
    toneNode: 'Scratcher',
    uiComponent: ScratcherUI_V2,
    plate: true,
    initialSize: { width: 880, height: 540 },
    minSize: { width: 780, height: 460 },
    defaultSettings: {
      mode: 3,
      source: 1,
      position: 0,
      fader: 1,
      triggerMode: 1,
      cycle: 2,
      range: 550,
      inertia: 4.5,
      faderCut: 1.8,
      stylus: 85,
      pitch: 0,
      wet: 1,
      bpm: 95,
      tempoSync: 1
    },
    presets: scratcherPresets
  },

  // === MASTER CHAIN EFFECTS ===

  'Maximizer': {
    type: 'Maximizer',
    name: 'Maximizer',
    description: 'Loudness maximizer with soft saturation and brick-wall limiting',
    category: 'The Master Chain',
    story: 'Loudness maximizer with soft saturation and brick-wall limiting - v2.0',
    toneNode: 'Maximizer',
    uiComponent: MaximizerUI_V2, // ✨ v2.0
    plate: true,
    initialSize: { width: 860, height: 480 },
    minSize: { width: 780, height: 420 },
    defaultSettings: {
      inputGain: 2,        // Gentle gain for audible maximizing
      saturation: 0.2,     // Conservative saturation
      ceiling: -0.5,       // Safer ceiling for streaming
      release: 0.15,
      wet: 1.0,
      lookahead: 3,        // Professional default
      truePeak: 1
    },
    presets: maximizerPresets
  },
  'Imager': {
    type: 'Imager',
    name: 'Horizon Imager',
    brandName: 'HORIZON IMAGER',
    modelCode: 'MST-02',
    category: 'Mastering Series',
    story: '4-band stereo field & mid/side imaging processor.',
    toneNode: 'Imager',
    uiComponent: ImagerUI_V2, // ✨ v2.0
    plate: true,
    initialSize: { width: 880, height: 520 },
    minSize: { width: 780, height: 460 },
    defaultSettings: {
      split: 1,
      band1Freq: 100,
      band2Freq: 600,
      band3Freq: 3000,
      band4Freq: 6000,
      band1Width: 0,
      band2Width: 0,
      band3Width: 0,
      band4Width: 0,
      globalWidth: 1.0,
      stereoize: 0,
      midGain: 1.0,        // Linear: 1 = unity
      sideGain: 1.0,
      lowMono: 0,
      crossover: 160,
      wet: 1.0
    },
    presets: imagerPresets
  },

  // === SHOW, DO NOT TOUCH ===
  ...METERS
};
