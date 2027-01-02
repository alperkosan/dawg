/**
 * EFFECT FACTORY
 *
 * Centralized factory for creating and managing effects.
 * Handles effect instantiation, presets, and serialization.
 */

import { WaveshaperEffect } from './WaveshaperEffect.js';
import { DelayEffect as LegacyDelay } from './DelayEffect.js';
import { NoteEffect } from './NoteEffect.js';
import { ReverbEffect } from './ReverbEffect.js';
import { WorkletEffect } from './WorkletEffect.js';
import { ModernReverbEffect } from './ModernReverbEffect.js';
import { ModernDelayEffect } from './ModernDelayEffect.js';
import { joinSong } from './songTempo.js';
import { BuguEffect } from './bugu/BuguEffect.js';
import { CrateEffect } from './crate/CrateEffect.js';
import { MakeRoomEffect } from './make-room/MakeRoomEffect.js';
import { TransientEffect } from './transient/TransientEffect.js';
import { ScratcherEffect } from './scratcher/ScratcherEffect.js';
import { effectRegistry } from '../EffectRegistry.js';

export class EffectFactory {
  // Worklet-based effects parameter definitions
  static workletEffects = {
    'compressor': {
      workletName: 'compressor-processor',
      displayName: 'Compressor',
      params: {
        threshold: { label: 'Threshold', defaultValue: -24, min: -60, max: 0, unit: ' dB' },
        ratio: { label: 'Ratio', defaultValue: 4, min: 1, max: 20, unit: ':1' },
        attack: { label: 'Attack', defaultValue: 0.003, min: 0.0001, max: 1, unit: 's' },
        release: { label: 'Release', defaultValue: 0.25, min: 0.001, max: 3, unit: 's' },
        knee: { label: 'Knee', defaultValue: 30, min: 0, max: 40, unit: ' dB' },
        wet: { label: 'Mix', defaultValue: 1.0, min: 0, max: 1, unit: '' }
      }
    },
    'saturator': {
      workletName: 'saturator-processor',
      displayName: 'Saturator',
      params: {
        distortion: { label: 'Drive', defaultValue: 0.4, min: 0, max: 1.5, unit: '' },
        wet: { label: 'Mix', defaultValue: 1.0, min: 0, max: 1, unit: '' },
        autoGain: { label: 'Auto Gain', defaultValue: 1, min: 0, max: 1, unit: '' },
        lowCutFreq: { label: 'Low Cut', defaultValue: 0, min: 0, max: 500, unit: ' Hz' },
        highCutFreq: { label: 'High Cut', defaultValue: 20000, min: 2000, max: 20000, unit: ' Hz' },
        tone: { label: 'Tone', defaultValue: 0, min: -12, max: 12, unit: ' dB' },
        headroom: { label: 'Headroom', defaultValue: 0, min: -12, max: 12, unit: ' dB' },
        multiband: { label: 'Multiband', defaultValue: 0, min: 0, max: 1, unit: '' },
        lowMidCrossover: { label: 'Low/Mid X-over', defaultValue: 250, min: 50, max: 500, unit: ' Hz' },
        midHighCrossover: { label: 'Mid/High X-over', defaultValue: 2500, min: 1000, max: 8000, unit: ' Hz' },
        lowDrive: { label: 'Low Drive', defaultValue: 1.0, min: 0, max: 2.0, unit: '' },
        midDrive: { label: 'Mid Drive', defaultValue: 1.0, min: 0, max: 2.0, unit: '' },
        highDrive: { label: 'High Drive', defaultValue: 1.0, min: 0, max: 2.0, unit: '' },
        lowMix: { label: 'Low Mix', defaultValue: 1.0, min: 0, max: 1, unit: '' },
        midMix: { label: 'Mid Mix', defaultValue: 1.0, min: 0, max: 1, unit: '' },
        highMix: { label: 'High Mix', defaultValue: 1.0, min: 0, max: 1, unit: '' }
      }
    },
    'multiband-eq': {
      workletName: 'multiband-eq-processor-v2',
      displayName: 'Multiband EQ',
      params: {
        wet: { label: 'Wet', defaultValue: 1.0, min: 0, max: 1, unit: '' },
        output: { label: 'Output', defaultValue: 1.0, min: 0, max: 2, unit: '' }
        // Bands array is sent via worklet.port.postMessage() (message-based)
      }
    },
    'bass-enhancer': {
      workletName: 'bass-enhancer-808-processor',
      displayName: 'Bass Enhancer 808',
      params: {
        subGain: { label: 'Sub', defaultValue: 0, min: -12, max: 12, unit: ' dB' },
        harmonic: { label: 'Harmonic', defaultValue: 0.3, min: 0, max: 1, unit: '' },
        saturation: { label: 'Saturation', defaultValue: 0.2, min: 0, max: 1, unit: '' }
      }
    },
    'feedback-delay': {
      workletName: 'feedback-delay-processor',
      displayName: 'Feedback Delay',
      params: {
        delayTime: { label: 'Time', defaultValue: 0.25, min: 0.001, max: 2, unit: 's' },
        feedback: { label: 'Feedback', defaultValue: 0.5, min: 0, max: 0.95, unit: '' },
        filterFreq: { label: 'Filter', defaultValue: 2000, min: 200, max: 8000, unit: ' Hz' },
        wet: { label: 'Mix', defaultValue: 0.3, min: 0, max: 1, unit: '' }
      }
    },
    'atmos-machine': {
      workletName: 'atmos-machine-processor',
      displayName: 'Atmos Machine',
      params: {
        depth: { label: 'Depth', defaultValue: 0.5, min: 0, max: 1, unit: '' },
        shimmer: { label: 'Shimmer', defaultValue: 0.3, min: 0, max: 1, unit: '' },
        diffusion: { label: 'Diffusion', defaultValue: 0.7, min: 0, max: 1, unit: '' },
        wet: { label: 'Mix', defaultValue: 0.4, min: 0, max: 1, unit: '' }
      }
    },
    'stardust-chorus': {
      workletName: 'stardust-chorus-processor',
      displayName: 'Stardust Chorus',
      params: {
        rate: { label: 'Rate', defaultValue: 1.5, min: 0.1, max: 10, unit: ' Hz' },
        delayTime: { label: 'Delay', defaultValue: 3.5, min: 1, max: 20, unit: ' ms' },
        depth: { label: 'Depth', defaultValue: 0.7, min: 0, max: 1, unit: '' },
        voices: { label: 'Voices', defaultValue: 3, min: 1, max: 5, unit: '' },
        stereoWidth: { label: 'Stereo Width', defaultValue: 0.5, min: 0, max: 1, unit: '' },
        wet: { label: 'Mix', defaultValue: 0.5, min: 0, max: 1, unit: '' }
      }
    },
    'vortex-phaser': {
      workletName: 'vortex-phaser-processor',
      displayName: 'Vortex Phaser',
      params: {
        rate: { label: 'Rate', defaultValue: 0.5, min: 0.01, max: 10, unit: ' Hz' },
        depth: { label: 'Depth', defaultValue: 0.7, min: 0, max: 1, unit: '' },
        stages: { label: 'Stages', defaultValue: 4, min: 2, max: 12, unit: '' },
        feedback: { label: 'Feedback', defaultValue: 0.5, min: 0, max: 0.95, unit: '' },
        stereoPhase: { label: 'Stereo Phase', defaultValue: 90, min: 0, max: 180, unit: '°' },
        wet: { label: 'Mix', defaultValue: 0.5, min: 0, max: 1, unit: '' }
      }
    },
    'tidal-filter': {
      workletName: 'tidal-filter-processor',
      displayName: 'Tidal Filter',
      params: {
        cutoff: { label: 'Cutoff', defaultValue: 1000, min: 100, max: 10000, unit: ' Hz' },
        resonance: { label: 'Resonance', defaultValue: 5, min: 0.1, max: 20, unit: '' },
        modRate: { label: 'Mod Rate', defaultValue: 0.25, min: 0.05, max: 5, unit: ' Hz' },
        modDepth: { label: 'Mod Depth', defaultValue: 0.5, min: 0, max: 1, unit: '' }
      }
    },
    'ghost-lfo': {
      workletName: 'ghost-lfo-processor',
      displayName: 'Ghost LFO',
      params: {
        rate: { label: 'Rate', defaultValue: 1, min: 0.1, max: 20, unit: ' Hz' },
        amount: { label: 'Amount', defaultValue: 0.5, min: 0, max: 1, unit: '' },
        waveform: { label: 'Waveform', defaultValue: 0, min: 0, max: 3, unit: '' }
      }
    },
    'orbit-panner': {
      workletName: 'orbit-panner-processor',
      displayName: 'Orbit Panner',
      params: {
        rate: { label: 'Rate', defaultValue: 0.5, min: 0.05, max: 10, unit: ' Hz' },
        depth: { label: 'Depth', defaultValue: 0.8, min: 0, max: 1, unit: '' },
        shape: { label: 'Shape', defaultValue: 0, min: 0, max: 3, unit: '' }
      }
    },
    'arcade-crusher': {
      workletName: 'arcade-crusher-processor',
      displayName: 'Arcade Crusher',
      params: {
        bits: { label: 'Bits', defaultValue: 8, min: 1, max: 16, unit: '' },
        sampleRate: { label: 'Sample Rate', defaultValue: 8000, min: 500, max: 44100, unit: ' Hz' },
        wet: { label: 'Mix', defaultValue: 0.5, min: 0, max: 1, unit: '' }
      }
    },
    'pitch-shifter': {
      workletName: 'pitch-shifter-processor',
      displayName: 'Pitch Shifter',
      params: {
        pitch: { label: 'Pitch', defaultValue: 0, min: -24, max: 24, unit: ' st' },
        wet: { label: 'Mix', defaultValue: 0.5, min: 0, max: 1, unit: '' }
      }
    },
    'sample-morph': {
      workletName: 'sample-morph-processor',
      displayName: 'Sample Morph',
      params: {
        morph: { label: 'Morph', defaultValue: 0.5, min: 0, max: 1, unit: '' },
        grain: { label: 'Grain Size', defaultValue: 0.05, min: 0.01, max: 0.2, unit: 's' }
      }
    },
    'sidechain-compressor': {
      workletName: 'sidechain-compressor-processor',
      displayName: 'Sidechain Compressor',
      params: {
        threshold: { label: 'Threshold', defaultValue: -20, min: -60, max: 0, unit: ' dB' },
        ratio: { label: 'Ratio', defaultValue: 4, min: 1, max: 20, unit: ':1' },
        attack: { label: 'Attack', defaultValue: 0.001, min: 0.0001, max: 0.1, unit: 's' },
        release: { label: 'Release', defaultValue: 0.1, min: 0.01, max: 1, unit: 's' }
      }
    },
    'limiter': {
      workletName: 'limiter-processor',
      displayName: 'Limiter',
      params: {
        ceiling: { label: 'Ceiling', defaultValue: -0.1, min: -10, max: 0, unit: ' dB' },
        release: { label: 'Release', defaultValue: 100, min: 10, max: 1000, unit: ' ms' },
        attack: { label: 'Attack', defaultValue: 0.1, min: 0.01, max: 10, unit: ' ms' },
        lookahead: { label: 'Lookahead', defaultValue: 5, min: 0, max: 10, unit: ' ms' },
        knee: { label: 'Knee', defaultValue: 0, min: 0, max: 1, unit: '' },
        stereoLink: { label: 'Stereo Link', defaultValue: 100, min: 0, max: 100, unit: ' %' },
        autoGain: { label: 'Auto Gain', defaultValue: 0, min: 0, max: 1, unit: '' },
        mode: { label: 'Mode', defaultValue: 0, min: 0, max: 4, unit: '' },
        truePeak: { label: 'True Peak', defaultValue: 1, min: 0, max: 1, unit: '' },
        oversample: { label: 'Oversample', defaultValue: 4, min: 1, max: 8, unit: 'x' }
      }
    },
    'clipper': {
      workletName: 'clipper-processor',
      displayName: 'Clipper',
      params: {
        ceiling: { label: 'Ceiling', defaultValue: 0.0, min: -10, max: 3, unit: ' dB' },
        hardness: { label: 'Hardness', defaultValue: 100, min: 0, max: 100, unit: ' %' },
        harmonics: { label: 'Harmonics', defaultValue: 50, min: 0, max: 100, unit: ' %' },
        preGain: { label: 'Pre Gain', defaultValue: 0, min: -12, max: 12, unit: ' dB' },
        postGain: { label: 'Post Gain', defaultValue: 0, min: -12, max: 12, unit: ' dB' },
        mix: { label: 'Mix', defaultValue: 100, min: 0, max: 100, unit: ' %' },
        mode: { label: 'Mode', defaultValue: 0, min: 0, max: 5, unit: '' },
        dcFilter: { label: 'DC Filter', defaultValue: 1, min: 0, max: 1, unit: '' },
        oversample: { label: 'Oversample', defaultValue: 2, min: 1, max: 8, unit: 'x' }
      }
    },
    // ✅ FIX: Add ModernReverb and ModernDelay as worklet effects for offline rendering
    'modern-reverb': {
      workletName: 'modern-reverb-processor',
      displayName: 'Modern Reverb',
      params: {
        direct: { label: 'Direct', defaultValue: 1, min: 0, max: 1, unit: '' },
        engine: { label: 'Engine', defaultValue: 0, min: 0, max: 1, unit: '' },
        distance: { label: 'Distance', defaultValue: 0.5, min: 0, max: 1, unit: '' },
        duck: { label: 'Duck', defaultValue: 0, min: 0, max: 1, unit: '' },
        size: { label: 'Room Size', defaultValue: 0.6, min: 0.1, max: 1.0, unit: '' },
        decay: { label: 'Decay Time', defaultValue: 1.9, min: 0.1, max: 20.0, unit: 's' },
        damping: { label: 'High Damping', defaultValue: 0.4, min: 0.0, max: 1.0, unit: '' },
        width: { label: 'Stereo Width', defaultValue: 1.0, min: 0.0, max: 2.0, unit: '' },
        preDelay: { label: 'Pre-Delay', defaultValue: 0.018, min: 0.0, max: 0.5, unit: 's' },
        wet: { label: 'Mix', defaultValue: 0.25, min: 0.0, max: 1.0, unit: '' },
        earlyLateMix: { label: 'Early/Late', defaultValue: 0.65, min: 0.0, max: 1.0, unit: '' },
        diffusion: { label: 'Diffusion', defaultValue: 0.8, min: 0.0, max: 1.0, unit: '' },
        modDepth: { label: 'Mod Depth', defaultValue: 0.3, min: 0.0, max: 1.0, unit: '' },
        modRate: { label: 'Mod Rate', defaultValue: 0.5, min: 0.1, max: 5.0, unit: 'Hz' },
        lowCut: { label: 'Low Cut', defaultValue: 180, min: 20, max: 1000, unit: 'Hz' },
        shimmer: { label: 'Shimmer', defaultValue: 0, min: 0.0, max: 1.0, unit: '' },
        highCut: { label: 'High Cut', defaultValue: 14000, min: 2000, max: 20000, unit: 'Hz' },
        reverbAlgorithm: { label: 'Type', defaultValue: 4, min: 0, max: 5, unit: '' }
      }
    },
    'modern-delay': {
      workletName: 'modern-delay-processor',
      displayName: 'Modern Delay',
      params: {
        direct: { label: 'Direct', defaultValue: 1, min: 0, max: 1, unit: '' },
        engine: { label: 'Engine', defaultValue: 0, min: 0, max: 1, unit: '' },
        lowCut: { label: 'Low Cut', defaultValue: 0, min: 0, max: 1000, unit: 'Hz' },
        duck: { label: 'Duck', defaultValue: 0, min: 0, max: 1, unit: '' },
        delayModel: { label: 'Model', defaultValue: 0, min: 0, max: 4, unit: '' },
        timing: { label: 'Timing', defaultValue: 1, min: 0, max: 1, unit: '' },
        tempoSync: { label: 'Tempo Sync', defaultValue: 0, min: 0, max: 1, unit: '' },
        noteDivision: { label: 'Division', defaultValue: 3, min: 0, max: 9, unit: '' },
        bpm: { label: 'Tempo', defaultValue: 120, min: 20, max: 400, unit: 'bpm' },
        timeLeft: { label: 'Left Time', defaultValue: 0.375, min: 0.001, max: 4.0, unit: 's' },
        timeRight: { label: 'Right Time', defaultValue: 0.5, min: 0.001, max: 4.0, unit: 's' },
        feedbackLeft: { label: 'FB Left', defaultValue: 0.4, min: 0.0, max: 1.0, unit: '' },
        feedbackRight: { label: 'FB Right', defaultValue: 0.4, min: 0.0, max: 1.0, unit: '' },
        pingPong: { label: 'Ping-Pong', defaultValue: 0.0, min: 0.0, max: 1.0, unit: '' },
        wet: { label: 'Echo level', defaultValue: 0.35, min: 0.0, max: 1.0, unit: '' },
        filterFreq: { label: 'Filter Freq', defaultValue: 8000, min: 100, max: 20000, unit: 'Hz' },
        saturation: { label: 'Saturation', defaultValue: 0.0, min: 0.0, max: 1.0, unit: '' },
        diffusion: { label: 'Diffusion', defaultValue: 0.0, min: 0.0, max: 1.0, unit: '' },
        wobble: { label: 'Wobble', defaultValue: 0.0, min: 0.0, max: 1.0, unit: '' },
        flutter: { label: 'Flutter', defaultValue: 0.0, min: 0.0, max: 1.0, unit: '' },
        modDepth: { label: 'Mod Depth', defaultValue: 0.0, min: 0.0, max: 0.05, unit: 'ms' },
        modRate: { label: 'Mod Rate', defaultValue: 0.5, min: 0.1, max: 5.0, unit: 'Hz' },
        width: { label: 'Stereo Width', defaultValue: 1.0, min: 0.0, max: 2.0, unit: '' }
      }
    }
  };

  static effectTypes = {
    waveshaper: WaveshaperEffect,
    delay: LegacyDelay,
    reverb: ReverbEffect,
    'modern-reverb': ModernReverbEffect,
    'modern-delay': ModernDelayEffect
  };

  static aliasMap = {
    'saturator': 'saturator',
    'compressor': 'compressor',
    'multibandeq': 'multiband-eq',
    'multiband-eq': 'multiband-eq',
    'tidalfilter': 'tidal-filter',
    'stardustchorus': 'stardust-chorus',
    'vortexphaser': 'vortex-phaser',
    'orbitpanner': 'orbit-panner',
    'arcadecrusher': 'arcade-crusher',
    'pitchshifter': 'pitch-shifter',
    'bassenhancer808': 'bass-enhancer',
    'bassenhancer': 'bass-enhancer',
    'modernreverb': 'modern-reverb',
    'modern-delay': 'modern-delay',
    'moderndelay': 'modern-delay',
    'halftime': 'half-time',
    'limiter': 'limiter',
    'clipper': 'clipper',
    'rhythmfx': 'rhythm-fx',
    'scratcher': 'scratcher',
    'sidechaincompressor': 'sidechain-compressor',
    'maximizer': 'maximizer',
    'imager': 'imager',
    'ott': 'ott',
    'transientdesigner': 'transient-designer',
    'transient-designer': 'transient-designer'
  };

  static normalizeType(type) {
    if (!type) return '';
    const raw = type.toString().trim().toLowerCase();
    const hyphenated = raw.replace(/\s+/g, '-');
    return this.aliasMap[raw] || this.aliasMap[hyphenated] || hyphenated;
  }

  /**
   * Look up an effect in EffectRegistry (canonical source for all 20 worklet plugins)
   */
  static _findInRegistry(type) {
    if (!type || !effectRegistry?.effects) return null;
    const direct = effectRegistry.getEffect?.(type);
    if (direct) return { key: type, def: direct };

    const target = type.toString().toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const [key, def] of effectRegistry.effects.entries()) {
      const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      const normProc = (def.processorName || '').toLowerCase().replace(/-processor.*$/, '').replace(/[^a-z0-9]/g, '');
      if (normKey === target || normProc === target) {
        return { key, def };
      }
    }
    return null;
  }

  /**
   * Create effect instance by type
   */
  static createEffect(context, type, preset = null, record = null) {
    const normalizedType = this.normalizeType(type);
    if (normalizedType === 'bugu') return new BuguEffect(context, preset, record); // reads the notes, not only the sound
    if (normalizedType === 'makeroom') return new MakeRoomEffect(context, preset, record); // and this one hears the whole song

    // Prefer canonical EffectRegistry definitions so ALL 20 plugins (including OTT,
    // TransientDesigner, HalfTime, RhythmFX, Maximizer, Imager) have up-to-date params & worklets!
    const registryMatch = this._findInRegistry(type) || this._findInRegistry(normalizedType);
    if (registryMatch && !this.effectTypes[normalizedType]) {
      const { key, def } = registryMatch;
      const paramsObj = {};
      if (Array.isArray(def.parameters)) {
        for (const p of def.parameters) {
          paramsObj[p.name] = {
            label: p.name,
            defaultValue: p.defaultValue,
            min: p.minValue,
            max: p.maxValue,
            unit: ''
          };
        }
      }
      const effect = new ({ vinyl: CrateEffect, 'transient-designer': TransientEffect, scratcher: ScratcherEffect }[normalizedType] || WorkletEffect)(
        context,
        normalizedType || key.toLowerCase(),
        def.processorName,
        key,
        paramsObj,
        normalizedType === 'vinyl' && record ? { ...preset, record } : preset,
        record
      );
      if (preset) {
        effect.setParametersState(preset);
      }
      joinSong(effect, preset, record);
      console.log(`🎨 Factory created registry worklet effect: ${effect.name} (${type})`);
      return effect;
    }

    // Check if it's a worklet effect in legacy static table
    const workletDef = this.workletEffects[normalizedType];
    if (workletDef) {
      const Effect = ['modern-delay', 'modern-reverb'].includes(normalizedType) ? NoteEffect : WorkletEffect;
      const effect = new Effect(
        context,
        normalizedType,
        workletDef.workletName,
        workletDef.displayName,
        workletDef.params,
        preset,
        record
      );

      // Apply preset if provided
      if (preset) {
        effect.setParametersState(preset);
      }
      joinSong(effect, preset, record);

      console.log(`🎨 Factory created worklet effect: ${effect.name} (${type})`);
      return effect;
    }

    // Check if it's a legacy effect
    const EffectClass = this.effectTypes[normalizedType];
    if (!EffectClass) {
      console.error(`Unknown effect type: ${type}`);
      return null;
    }

    const effect = EffectClass === ReverbEffect ? new ReverbEffect(context, record) : new EffectClass(context);

    // Apply preset if provided
    if (preset) {
      effect.setParametersState(preset);
    }

    console.log(`🎨 Factory created effect: ${effect.name} (${type})`);
    return effect;
  }

  /**
   * Get available effect types
   */
  static getAvailableEffects() {
    return Object.keys(this.effectTypes).map(type => ({
      type,
      name: this.effectTypes[type].name || type,
      description: this._getEffectDescription(type)
    }));
  }

  /**
   * Get effect description
   */
  static _getEffectDescription(type) {
    const descriptions = {
      waveshaper: 'Distortion and saturation for aggressive sound design',
      delay: 'Echo effect with feedback and ping-pong',
      reverb: 'Room and hall simulation for spatial depth',
      'modern-reverb': 'Algorithmic reverb: rooms, halls, plates and springs',
      'modern-delay': 'Multi-tap stereo delay with ping-pong, filtering, and modulation'
    };
    return descriptions[type] || '';
  }

  /**
   * Get effect presets
   */
  static getPresets(type) {
    const EffectClass = this.effectTypes[type];
    if (!EffectClass) return [];

    const presets = [];

    // Check for static preset methods
    if (type === 'waveshaper') {
      presets.push(
        { name: 'Kick Boost', params: WaveshaperEffect.presetKickBoost() },
        { name: 'Warm Saturation', params: WaveshaperEffect.presetWarmSaturation() },
        { name: 'Hard Distortion', params: WaveshaperEffect.presetHardDistortion() }
      );
    } else if (type === 'delay') {
      presets.push(
        { name: 'Slapback', params: LegacyDelay.presetSlapback() },
        { name: 'Rhythmic', params: LegacyDelay.presetRhythmic() },
        { name: 'Janito Drop', params: LegacyDelay.presetJanitoDrop() }
      );
    } else if (type === 'reverb') {
      presets.push(
        { name: 'Small Room', params: ReverbEffect.presetSmallRoom() },
        { name: 'Large Hall', params: ReverbEffect.presetLargeHall() },
        { name: 'Vocal', params: ReverbEffect.presetVocal() }
      );
    } else if (type === 'modern-reverb') {
      presets.push(
        { name: 'Small Room', params: ModernReverbEffect.presetSmallRoom() },
        { name: 'Medium Hall', params: ModernReverbEffect.presetMediumHall() },
        { name: 'Large Cathedral', params: ModernReverbEffect.presetLargeCathedral() },
        { name: 'Plate', params: ModernReverbEffect.presetPlate() },
        { name: 'Vocal', params: ModernReverbEffect.presetVocal() },
        { name: 'Drum', params: ModernReverbEffect.presetDrum() },
        { name: 'Ambient', params: ModernReverbEffect.presetAmbient() }
      );
    } else if (type === 'modern-delay') {
      presets.push(
        { name: 'Slapback', params: ModernDelayEffect.presetSlapback() },
        { name: 'Ping Pong', params: ModernDelayEffect.presetPingPong() },
        { name: 'Dub Echo', params: ModernDelayEffect.presetDubEcho() },
        { name: 'Ambient', params: ModernDelayEffect.presetAmbient() },
        { name: 'Tape Echo', params: ModernDelayEffect.presetTapeEcho() }
      );
    }

    return presets;
  }

  /**
   * Deserialize effect from saved state
   */
  static deserialize(data, context, trackId = 'master') {
    // Mixer store uses 'settings', but some serialized data may use 'parameters'
    const parameters = data.parameters || data.settings;
    const valid = parameters && typeof parameters === 'object' && Object.keys(parameters).length > 0;
    if (!valid) console.warn(`⚠️ [EffectFactory] Effect ${data.type} has no valid parameters, using defaults`);

    const effect = this.createEffect(context, data.type, valid ? parameters : null, [trackId, data.id]);
    if (!effect) return null;

    effect.id = data.id;
    effect.enabled = data.enabled ?? true;

    return effect;
  }

  /**
   * Get latency in samples for an effect type and settings
   * Useful for ADC (Automatic Delay Compensation)
   */
  static getLatencySamples(type, settings, sampleRate = 48000) {
    settings = settings || {};
    const normalizedType = this.normalizeType(type);

    const lookahead = (ms, fallback) => ((ms !== undefined ? Number(ms) : fallback) / 1000) * sampleRate;
    // oversamplingLatency() of public/worklets/oversampler.js, which a page module cannot import
    const oversampled = (factor) => (factor >= 8 ? 37 : factor >= 4 ? 35 : factor >= 2 ? 31 : 0);

    // Dry and shifted paths share one delay, even at unison.
    if (normalizedType === 'pitch-shifter') {
      if ((settings.timing?.value ?? settings.timing ?? 1) < 0.5) return 0;
      const mode = Number(settings.pitchAlgorithm?.value ?? settings.pitchAlgorithm ?? 1);
      if (mode === 0) return Math.round(0.021 * sampleRate);
      const scale = sampleRate > 150000 ? 4 : sampleRate > 75000 ? 2 : 1;
      return (mode === 2 ? 2048 : 4096) * scale;
    }

    // 1. Dynamics (lookahead)
    if (normalizedType === 'compressor') return Math.round(lookahead(settings.lookahead, 3));
    if (normalizedType === 'gate') return Math.round(lookahead(settings.lookahead, 2));
    if (normalizedType === 'limiter' || normalizedType === 'maximizer') {
      // AudioParams are single precision. Mirror peakLookahead() in public/worklets/true-peak.js.
      const limiter = normalizedType === 'limiter';
      const tp = settings.truePeak?.value ?? settings.truePeak ?? 1;
      const ms = settings.lookahead?.value ?? settings.lookahead ?? (limiter ? 5 : 3);
      const samples = Math.min(10, Math.fround(ms)) / 1000 * sampleRate;
      const minimum = tp >= 0.5 ? 64 + Math.ceil(sampleRate * 0.0015) : 0;
      return limiter ? Math.max(minimum, Math.floor(samples))
        : Math.max(1, minimum, Math.round(samples)) + oversampled(2);
    }

    // latencyOf() of public/worklets/transient/shaper.js; what older projects play has none
    if (normalizedType === 'transient-designer') return (settings.engine?.value ?? settings.engine ?? 0) >= 0.5 ? Math.round(0.0036 * sampleRate) : 0;

    // LATENCY of public/worklets/pedalboard/board.js: four pedals that clip, on or off
    if (normalizedType === 'pedalboard') return 4 * oversampled(8);

    // 2. Saturation (linear-phase oversampling)
    if (normalizedType === 'saturator') return oversampled(Number(settings.oversampling ?? 2));
    if (normalizedType === 'tidal-filter' || normalizedType === 'tidalfilter') return oversampled(2);
    if (normalizedType === 'clipper') {
      const factor = Number(settings.oversample ?? 2);
      return factor >= 8 ? 128 : factor >= 4 ? 64 : factor >= 2 ? 32 : 0;
    }

    // The middle of its pitch drift: latencyOf() of public/worklets/effects/vinyl-processor.js
    if (normalizedType === 'vinyl') {
      const { wow = 0.3, flutter = 0.2, wet = 1 } = settings;
      const swing = 0.0036 * wow + 0.0003 * flutter + 0.005 * Math.max(0, 4 * flutter - 3);
      return 8 + Math.round(wet * swing * sampleRate) + oversampled(2) + 2;
    }

    // The tape bend and the engines of a sound: latencyOf() of public/worklets/bugu/chain.js, the same for all of them
    if (normalizedType === 'bugu') return Math.ceil(0.0062 * sampleRate) + 4 + 31 + 8 + Math.round(0.0003 * 0.7 * sampleRate) + 31 + 2 + 31;

    // 3. Sidechain Compressor (lookahead)
    if (normalizedType === 'sidechain-compressor') {
      // Small internal lookahead for RMS detection
      return 128;
    }

    // Default: zero latency
    return 0;
  }

  /**
   * Get worklet configurations for dynamic loading
   * Returns array of { path, name } objects
   */
  static getWorkletConfigs() {
    const byName = new Map();
    Object.values(this.workletEffects).forEach(def => {
      byName.set(def.workletName, {
        path: `/worklets/effects/${def.workletName}.js`,
        name: def.workletName
      });
    });
    // Include all worklets registered in EffectRegistry (OTT, TransientDesigner, HalfTime, RhythmFX, Maximizer, Imager, etc.)
    if (effectRegistry?.effects) {
      for (const def of effectRegistry.effects.values()) {
        if (def.processorName && def.workletPath) {
          byName.set(def.processorName, {
            path: def.workletPath,
            name: def.processorName
          });
        }
      }
    }
    return Array.from(byName.values());
  }
}

/**
 * SOUNDGOODIZER PRESET
 *
 * FL Studio-style "one-knob enhancer" using effect chain.
 * Combines compression, saturation, and EQ for instant improvement.
 */
export class SoundGoodizerPreset {
  /**
   * Create Soundgoodizer effect chain
   * @param {AudioContext} context
   * @param {number} amount - 0 to 1 (0 = off, 1 = maximum)
   */
  static create(context, amount = 0.5) {
    const effects = [];

    // 1. Waveshaper for warmth and harmonics
    const saturation = EffectFactory.createEffect(context, 'waveshaper');
    saturation.setParametersState({
      drive: 1 + amount * 4, // 1 to 5
      mix: 0.3 + amount * 0.4, // 30% to 70%
      curve: 'tube',
      outputGain: 1.0
    });
    effects.push(saturation);

    // 2. Subtle reverb for space
    if (amount > 0.3) {
      const reverb = EffectFactory.createEffect(context, 'reverb');
      reverb.setParametersState({
        roomSize: 0.2 + amount * 0.3,
        damping: 0.6,
        mix: 0.1 + amount * 0.15,
        preDelay: 0.01
      });
      effects.push(reverb);
    }

    console.log(`🎛️ Created Soundgoodizer preset with amount ${amount}`);
    return effects;
  }
}
