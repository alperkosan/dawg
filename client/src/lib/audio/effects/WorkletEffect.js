/**
 * WORKLET EFFECT WRAPPER
 *
 * Generic wrapper for AudioWorklet-based effects
 */

import { renderSeed } from '../offlineMix.js';
import { effectRegistry } from '../EffectRegistry.js';
import { BaseEffect } from './BaseEffect.js';
import { isOffline, leaveSong, songTiming } from './songTempo.js';
import { getCachedScratcherPlatters } from './scratcher/platterBank.js';

// Lists such as EQ bands or a step pattern; plain numbers go through AudioParams
const listsOf = (settings) => Object.fromEntries(
  Object.entries(settings || {}).filter(([, value]) => Array.isArray(value)).map(([name, value]) => [name, JSON.parse(JSON.stringify(value))])
);

export class WorkletEffect extends BaseEffect {
  constructor(context, effectType, workletName, displayName, parameterDefinitions = {}, settings = null, insert = null) {
    super(context, effectType, displayName);

    this.workletName = workletName;
    this.workletNode = null;
    this.parameterDefinitions = parameterDefinitions;
    this.isReady = false;

    // Initialize worklet synchronously
    try {
      // Create AudioWorkletNode. One that can listen to another channel (sidechain) has a second input for it.
      // Always stereo, like the live nodes of EffectRegistry: a mono sound left the right side silent otherwise
      const numberOfInputs = effectRegistry.inputsOf(this.workletName);
      const nodeOptions = {
        numberOfInputs,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
      };
      // Given at creation because a message can arrive after an offline render has started
      const { later, ...place } = songTiming(this.context, insert).sync || {};
      // The tempo of the song is nothing to an effect that has its own
      const follows = Number(settings?.tempoSync ?? parameterDefinitions.tempoSync?.defaultValue ?? 1) > 0.5;
      const sync = 'beats' in place ? { ...place, ...(later && follows && { later }) } : null;
      nodeOptions.processorOptions = {
        settings: listsOf(settings),
        ...(isOffline(context) && { offline: true }),
        // Whether a key is chosen, known before the mixer's 'sidechain' message, which can come after a render started
        ...(numberOfInputs > 1 && { keyed: Boolean(settings?.scSourceId) }),
        sync,
        ...(this.workletName === 'scratcher-processor' && getCachedScratcherPlatters(context)
          ? { platters: getCachedScratcherPlatters(context) }
          : {}),
      };
      // A fresh stream per insert, repeatable across bounces. Leave live randomness alone.
      if (isOffline(context) && ['limiter-processor', 'atmos-machine-processor', 'sample-morph-processor'].includes(workletName)) {
        nodeOptions.processorOptions.renderSeed = renderSeed(workletName, insert);
      }
      this.workletNode = new AudioWorkletNode(this.context, this.workletName, nodeOptions);
      this.workletNode.__dawgEffectType = effectType;

      // Connect to our input/output
      this.inputNode.connect(this.workletNode);
      this.workletNode.connect(this.outputNode);

      this.isReady = true;
      console.log(`🎛️ WorkletEffect initialized: ${this.name}`);
    } catch (error) {
      console.error(`Failed to initialize worklet ${this.workletName}:`, error);
      // Fallback: direct connection
      this.inputNode.connect(this.outputNode);
    }
  }

  /**
   * ✅ FIX: Expose workletNode's port for UI access
   * This allows MultiBandEQ and other UIs to send messages to the worklet
   */
  get port() {
    return this.workletNode?.port || null;
  }

  getParametersState() {
    if (!this.workletNode?.parameters) return this.parameterDefinitions;

    const state = {};

    // Get current values from worklet parameters
    for (const [name, def] of Object.entries(this.parameterDefinitions)) {
      const param = this.workletNode.parameters.get(name);
      state[name] = {
        ...def,
        value: param ? param.value : def.defaultValue
      };
    }

    return state;
  }

  setParametersState(params) {
    if (!this.workletNode || !params) return;

    // Forward message-based MultiBandEQ bands on initial hydration / preset load
    if (Array.isArray(params.bands) && this.workletNode.port) {
      try {
        this.workletNode.port.postMessage({ type: 'updateBands', bands: params.bands });
      } catch (e) {
        console.warn(`[WorkletEffect] Failed to post initial bands for ${this.name}:`, e);
      }
    }

    if (Array.isArray(params.pattern)) {
      this.workletNode.port?.postMessage({ type: 'setPattern', data: { pattern: params.pattern } });
    }

    if (!this.workletNode.parameters) return;

    for (const [name, value] of Object.entries(params)) {
      if (name === 'bands') continue;
      const param = this.workletNode.parameters.get(name);
      if (param) {
        const actualValue = typeof value === 'object' && value !== null ? value.value : value;
        if (typeof actualValue === 'number' && Number.isFinite(actualValue)) {
          param.setValueAtTime(actualValue, this.context.currentTime);
        }
      }
    }
  }

  /**
   * Update a single parameter (interface for AudioContextService)
   * @param {string} name - Parameter name
   * @param {number} value - Parameter value
   */
  updateParameter(name, value) {
    if (!this.workletNode) {
      console.warn(`[WorkletEffect] No worklet node available for ${this.name}`);
      return false;
    }

    // Try AudioParam first (standard way)
    if (this.workletNode.parameters) {
      const param = this.workletNode.parameters.get(name);
      if (param) {
        const actualValue = typeof value === 'object' ? value.value : value;
        // Use setTargetAtTime for smooth parameter changes (20ms ramp)
        param.setTargetAtTime(actualValue, this.context.currentTime, 0.02);
        return true;
      }
    }

    // Fallback: Try message-based update (for processors without AudioParams)
    if (this.workletNode.port) {
      try {
        const updateData = {
          type: 'updateParams',
          [name]: typeof value === 'object' ? value.value : value
        };
        this.workletNode.port.postMessage(updateData);
        return true;
      } catch (error) {
        console.warn(`[WorkletEffect] Failed to send message to ${this.name}:`, error);
      }
    }

    console.warn(`[WorkletEffect] Parameter "${name}" not found in ${this.name}`);
    return false;
  }

  reset() {
    if (this.workletNode?.port) {
      try {
        this.workletNode.port.postMessage({ type: 'reset' });
      } catch { /* ignore worklet port errors */ }
    }
  }

  disconnect(destination) {
    if (destination) {
      super.disconnect(destination);
      return;
    }
    leaveSong(this);
    if (this.workletNode) {
      this.workletNode.disconnect();
    }
    super.disconnect();
  }
}
