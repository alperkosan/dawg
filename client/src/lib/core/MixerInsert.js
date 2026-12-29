import { MixerCpuTelemetry } from '../telemetry/MixerCpuTelemetry';
import { together } from '../audio/utils/paramRamp.js';

/**
 * MixerInsert - Dinamik mixer kanal yönetimi
 *
 * Her mixer insert:
 * - Bir veya daha fazla instrument'i kabul eder
 * - Effect chain'i yönetir
 * - Pan/Gain kontrolü sağlar
 * - Master bus'a veya başka insert'lere send yapar
 *
 * Lifecycle:
 * - Track eklendiğinde oluşturulur
 * - Track silindiğinde dispose edilir
 * - Bellekten tamamen temizlenir
 */

const EFFECT_CPU_WEIGHT_MAP = {
  saturator: 3.2,
  modernreverb: 4.5,
  moderndelay: 3.6,
  ott: 3.0,
  limiter: 2.5,
  multibandeq: 2.2,
  compressor: 2.0,
  clipper: 1.8,
  transientdesigner: 1.7,
  stardustchorus: 1.6,
  tidalfilter: 1.4,
  default: 1.0
};

export class MixerInsert {
  constructor(audioContext, insertId, label = '') {
    this.audioContext = audioContext;
    this.insertId = insertId;
    this.label = label || insertId;

    // 🔍 DEBUG: Signal flow monitoring
    this._debugMonitorCount = 0;
    this._debugMonitorInterval = null;

    // Audio graph nodes
    this.input = this.audioContext.createGain();       // Instruments buraya bağlanır
    this.input.gain.value = 1.0;

    // Debug monitor disabled by default to avoid periodic console spam during playback
    if (insertId !== 'master' && typeof window !== 'undefined' && window.verboseLogging) {
      this._debugMonitorInterval = setInterval(() => {
        this._debugMonitorCount++;
        if (this._debugMonitorCount % 4 === 0 && this._analyzer) {
          const level = this.getMeterLevel();
          if (level > 0.001 || this._debugMonitorCount === 4) {
            console.log(`🔍 MixerInsert[${insertId}]: Signal level=${level.toFixed(6)}, instruments=${this.instruments.size}`);
          }
        }
      }, 2000);
    }
    this.gainNode = this.audioContext.createGain();    // Volume fader control
    this.muteGain = this.audioContext.createGain();    // Dedicated Mute/Solo gate (independent from fader gain)
    this.muteGain.gain.value = 1.0;
    this.panNode = this.audioContext.createStereoPanner(); // Pan control
    this.output = this.audioContext.createGain();      // Master bus'a gider

    // Effect chain
    this.effects = new Map(); // effectId → { node, settings, bypass }
    this.effectOrder = [];     // Effect sıralaması

    // 🎛️ SIDECHAIN: Track sidechain connections for effects (e.g., Compressor)
    // effectId → { sourceInsertId, sourceNode }
    this.sidechainConnections = new Map();
    this.keys = new Map(); // effectId → the kicks a Dalgakıran listens to: [{ id, output, delay }]
    this.echoes = new Map(); // silent inserts that play one kick of this channel for a Dalgakıran: id → insert

    // Connected instruments
    this.instruments = new Set(); // Bağlı instrument ID'leri
    this._instrumentOutputs = new Map(); // instrumentId → connected AudioNode

    // Send routing (reverb bus, delay bus, etc.)
    this.sends = new Map(); // busId → { gain, destination }

    // Analyzer for metering (LAZY - created on first getMeterLevel call)
    this._analyzer = null;
    this._analyzerConnected = false;

    // Auto-sleep (silence detection)
    // ✅ FIX: Disable auto-sleep for bus channels - they receive sends and should stay active
    const isBusChannel = insertId.startsWith('bus-');
    this.autoSleepConfig = {
      enabled: insertId !== 'master' && !isBusChannel, // Disable for master and bus channels
      threshold: 0.00018,
      wakeThreshold: 0.00035,
      sleepAfterMs: 1000,
      wakeAfterMs: 150,
      pollIntervalMs: 250
    };
    this._autoSleepState = {
      isSleeping: false,
      belowTimer: 0,
      aboveTimer: 0,
      lastSampleTime: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
      monitorHandle: null
    };

    // Control states
    this.isMuted = false;      // Effective mute state (user || solo)
    this.userMuted = false;    // User manually muted
    this.soloMuted = false;    // Muted by solo system
    this.isMono = false;
    this.savedGain = 0.8; // For mute/unmute

    // Default values
    this.gainNode.gain.value = 0.8;  // 0dB'ye yakın
    this.panNode.pan.value = 0;      // Center

    // Initial routing (no effects)
    this._rebuildChain();

    // ✅ OPTIMIZATION: Auto-sleep monitoring is now handled by MixerInsertManager
    // Individual per-insert timers replaced with a single global timer
    // this._initAutoSleepMonitor(); // DISABLED - managed globally

    // Only log in dev mode
    if (import.meta.env.DEV) {
      console.log(`✅ MixerInsert created: ${insertId} (${label})`);
    }
  }

  /**
   * Instrument'i bu insert'e bağla
   * @param {string} instrumentId - Instrument ID
   * @param {AudioNode} instrumentOutput - Instrument output node
   * @returns {boolean} - Bağlantı başarılı mı
   */
  connectInstrument(instrumentId, instrumentOutput) {
    if (this.instruments.has(instrumentId) && this._instrumentOutputs?.get(instrumentId) === instrumentOutput) {
      // Already connected with the exact same output node - idempotent no-op
      return true;
    }

    // ✅ FIX: Validate instrumentOutput before attempting connection
    if (!instrumentOutput) {
      console.error(`❌ Cannot connect instrument ${instrumentId}: output is null/undefined`);
      return false;
    }

    // ✅ FIX: Check if output has connect method (is a valid AudioNode)
    if (typeof instrumentOutput.connect !== 'function') {
      console.error(`❌ Cannot connect instrument ${instrumentId}: output is not a valid AudioNode`);
      return false;
    }

    // If replacing an existing output node for the same instrumentId, disconnect the old one first
    const prevOutput = this._instrumentOutputs?.get(instrumentId);
    if (prevOutput && prevOutput !== instrumentOutput && typeof prevOutput.disconnect === 'function') {
      try {
        prevOutput.disconnect(this.input);
      } catch (e) { /* already disconnected */ }
    }

    // 🔍 DEBUG: Log instrument connection (only when verboseLogging enabled)
    if (import.meta.env.DEV && typeof window !== 'undefined' && window.verboseLogging) {
      console.log(`🔌 Connecting instrument to ${this.insertId}:`, {
        instrumentId,
        hasOutput: !!instrumentOutput,
        outputType: instrumentOutput?.constructor?.name,
        connectedInstruments: this.instruments.size
      });
    }

    try {
      instrumentOutput.connect(this.input);
      this.instruments.add(instrumentId);
      if (this._instrumentOutputs) {
        this._instrumentOutputs.set(instrumentId, instrumentOutput);
      }

      if (import.meta.env.DEV && typeof window !== 'undefined' && window.verboseLogging) {
        console.log(`✅ Instrument ${instrumentId} connected to ${this.insertId}`);
        console.log(`   Total instruments on ${this.insertId}: ${this.instruments.size}`);
      }
      return true; // ✅ Success
    } catch (error) {
      console.error(`❌ Failed to connect instrument ${instrumentId}:`, error);
      // ✅ FIX: Don't add to tracking if connection failed
      return false;
    }
  }

  /**
   * Instrument bağlantısını kes
   */
  disconnectInstrument(instrumentId, instrumentOutput) {
    if (!this.instruments.has(instrumentId)) {
      // Already disconnected or never connected
      this._instrumentOutputs?.delete(instrumentId);
      return;
    }

    const nodeToDisconnect = instrumentOutput || this._instrumentOutputs?.get(instrumentId);

    try {
      // ✅ FIX: Check if output exists and is valid before disconnecting
      if (nodeToDisconnect && typeof nodeToDisconnect.disconnect === 'function') {
        nodeToDisconnect.disconnect(this.input);
      }
      this.instruments.delete(instrumentId);
      this._instrumentOutputs?.delete(instrumentId);
      if (import.meta.env.DEV && typeof window !== 'undefined' && window.verboseLogging) {
        console.log(`🔌 Disconnected instrument ${instrumentId} from ${this.insertId}`);
      }
    } catch (error) {
      // ✅ FIX: Ignore "not connected" errors - instrument might already be disconnected
      // This can happen when same ID is reused or during cleanup
      if (error.name === 'InvalidAccessError' || error.message?.includes('not connected')) {
        // Silently ignore - already disconnected
        this.instruments.delete(instrumentId); // Still remove from tracking
        this._instrumentOutputs?.delete(instrumentId);
      } else {
        // Log other errors
        if (import.meta.env.DEV) {
          console.warn(`⚠️ Error disconnecting instrument ${instrumentId}:`, error);
        }
      }
    }
  }

  /**
   * Effect ekle
   * @param {string} effectId - AudioEngine effect ID (Map key)
   * @param {AudioNode} effectNode - Effect audio node
   * @param {object} settings - Effect settings
   * @param {boolean} bypass - Bypass state
   * @param {string} effectType - Effect type (e.g., 'MultiBandEQ', 'Reverb')
   */
  addEffect(effectId, effectNode, settings = {}, bypass = false, effectType = null) {
    if (this.effects.has(effectId)) {
      console.warn(`⚠️ Effect ${effectId} already exists in ${this.insertId}`);
      return;
    }

    // ✅ SIMPLIFIED: Single ID system - effectId is the only identifier
    // Store effect type for special handling (e.g., MultiBandEQ message-based params)
    this.effects.set(effectId, {
      id: effectId, // Store ID for lookup compatibility (AudioContextService.getEffectNode)
      node: effectNode,
      settings,
      bypass,
      type: effectType // Store effect type for parameter routing
    });

    this.effectOrder.push(effectId);

    // ✅ FIX: Wake up channel if sleeping when effect is added
    // User is actively working on this channel, so it should be active
    if (this._autoSleepState.isSleeping && this.autoSleepConfig.enabled) {
      this._autoSleepState.isSleeping = false;
      this._autoSleepState.belowTimer = 0;
      this._autoSleepState.aboveTimer = 0;
    }

    effectNode?.settle?.(this.insertId, effectId); // Buğu follows the notes that play here

    // Notify AudioWorklet processor directly about initial bypass state
    const port = effectNode?.port || effectNode?.workletNode?.port;
    if (port && typeof port.postMessage === 'function') {
      try {
        if (effectType?.toLowerCase() === 'vinyl') port.postMessage({ type: 'record', record: [this.insertId, effectId] });
        port.postMessage({ type: 'bypass', value: Boolean(bypass), data: { bypassed: Boolean(bypass) } });
      } catch (e) { /* ignore worklet port errors */ }
    }

    this._rebuildChain();

    // ✅ PERFORMANCE: Only log in DEV mode
    if (import.meta.env.DEV) {
      console.log(`🎛️ Added effect ${effectType || effectId} to ${this.insertId}`);
    }
  }

  /**
   * Effect'i kaldır
   */
  removeEffect(effectId) {
    const effect = this.effects.get(effectId);
    if (!effect) {
      return false;
    }

    // 🎛️ SIDECHAIN: Cleanup sidechain connection if exists
    const sidechainConnection = this.sidechainConnections.get(effectId);
    if (sidechainConnection) {
      try {
        const scTarget = effect.node.workletNode || effect.node;
        if (sidechainConnection.sourceNode && sidechainConnection.sourceNode.disconnect) {
          sidechainConnection.sourceNode.disconnect(scTarget, 0, 1);
          console.log(`🔌 Cleaned up sidechain connection for ${effectId}`);
        }
      } catch (error) {
        console.warn(`⚠️ Error cleaning up sidechain for ${effectId}:`, error);
      }
      this.sidechainConnections.delete(effectId);
    }

    this.setKeys(effectId, []);

    // Dispose effect node
    try {
      if (effect.node.dispose) {
        effect.node.dispose();
      } else if (effect.node.disconnect) {
        effect.node.disconnect();
      }
    } catch (error) {
      console.warn(`⚠️ Error disposing effect ${effectId}:`, error);
    }

    this.effects.delete(effectId);
    this.effectOrder = this.effectOrder.filter(id => id !== effectId);

    if (this._autoSleepState.isSleeping && this.autoSleepConfig.enabled) {
      this._autoSleepState.isSleeping = false;
      this._autoSleepState.belowTimer = 0;
      this._autoSleepState.aboveTimer = 0;
    }

    this._rebuildChain();

    console.log(`🗑️ Removed effect ${effectId} from ${this.insertId}`);
    return true;
  }

  toggleEffect(effectId) {
    const effect = this.effects.get(effectId);
    if (!effect) return false;
    this.setEffectBypass(effectId, !effect.bypass);
    return true;
  }

  setEffectParam(effectId, param, value) {
    const effect = this.effects.get(effectId);
    if (!effect) return false;
    this.updateEffectSettings(effectId, { [param]: value });
    return true;
  }

  reorderEffect(sourceIndex, destinationIndex) {
    this.reorderEffects(sourceIndex, destinationIndex);
    return true;
  }

  clearEffects() {
    for (const effectId of [...this.effectOrder]) {
      this.removeEffect(effectId);
    }
    return true;
  }

  getEffectChain() {
    return this.effectOrder.map(id => {
      const e = this.effects.get(id);
      return e ? { id, type: e.type, bypass: e.bypass, settings: e.settings } : null;
    }).filter(Boolean);
  }

  /**
   * Reorder effects without losing settings
   * ✅ OPTIMIZED: Uses incremental chain segment rebuild instead of full rebuild
   * @param {number} sourceIndex - Current index of effect
   * @param {number} destinationIndex - New index for effect
   */
  reorderEffects(sourceIndex, destinationIndex) {
    if (sourceIndex < 0 || sourceIndex >= this.effectOrder.length) {
      console.warn(`⚠️ Invalid source index: ${sourceIndex}`);
      return;
    }
    if (destinationIndex < 0 || destinationIndex >= this.effectOrder.length) {
      console.warn(`⚠️ Invalid destination index: ${destinationIndex}`);
      return;
    }
    if (sourceIndex === destinationIndex) {
      return; // No change needed
    }

    // Reorder the effectOrder array without touching the effects Map
    const [movedEffectId] = this.effectOrder.splice(sourceIndex, 1);
    this.effectOrder.splice(destinationIndex, 0, movedEffectId);

    if (import.meta.env.DEV) {
      console.log(`🔄 Reordered effects in ${this.insertId}: [${this.effectOrder.join(', ')}]`);
    }

    // ✅ OPTIMIZATION: Try incremental segment rebuild first
    const minIndex = Math.min(sourceIndex, destinationIndex);
    const maxIndex = Math.max(sourceIndex, destinationIndex);

    const success = this._rebuildChainSegment(minIndex, maxIndex);

    if (!success) {
      // Fallback to full rebuild if segment rebuild fails
      if (import.meta.env.DEV) {
        console.log(`⚠️ Incremental reorder failed, falling back to full rebuild`);
      }
      this._rebuildChain();
    }
  }

  /**
   * ✅ OPTIMIZATION: Rebuild only a segment of the effect chain
   * @param {number} startIndex - Start index (inclusive)
   * @param {number} endIndex - End index (inclusive)
   * @returns {boolean} Success status
   */
  _rebuildChainSegment(startIndex, endIndex) {
    try {
      // Get the node before the segment
      const prevNode = this._getActiveNodeBefore(startIndex);
      if (!prevNode) return false;

      // Disconnect all nodes in the segment
      for (let i = startIndex; i <= endIndex; i++) {
        const effectId = this.effectOrder[i];
        const effect = this.effects.get(effectId);
        if (effect && effect.node) {
          try {
            // ✅ FIX: Disconnect outputNode if available (BaseEffect wrapper)
            if (effect.node.outputNode) {
              effect.node.outputNode.disconnect();
            } else if (effect.node.disconnect) {
              effect.node.disconnect();
            }
          } catch (e) { /* May not be connected */ }
        }
      }

      // Also disconnect prevNode to break the chain
      try {
        prevNode.disconnect();
      } catch (e) { /* May not be connected */ }

      // Reconnect the segment in new order
      let currentNode = prevNode;

      for (let i = startIndex; i <= endIndex; i++) {
        const effectId = this.effectOrder[i];
        const effect = this.effects.get(effectId);

        if (effect && !effect.bypass && effect.node) {
          // ✅ FIX: Connect to inputNode, continue from outputNode (BaseEffect wrapper)
          const input = effect.node.inputNode || effect.node;
          const output = effect.node.outputNode || effect.node;

          currentNode.connect(input);
          currentNode = output;
        }
      }

      // Connect to the next node after the segment
      const nextNode = this._getActiveNodeAfter(endIndex);
      if (nextNode) {
        currentNode.connect(nextNode);
      } else {
        // Connect to gainNode if no more effects
        currentNode.connect(this.gainNode);
      }

      if (import.meta.env.DEV) {
        console.log(`✅ Segment rebuilt: indices ${startIndex}-${endIndex}`);
      }

      return true;
    } catch (error) {
      if (import.meta.env.DEV) {
        console.warn(`⚠️ Segment rebuild failed:`, error);
      }
      return false;
    }
  }

  /**
   * Effect bypass toggle
   * ✅ OPTIMIZED: Uses incremental chain update instead of full rebuild
   */
  setEffectBypass(effectId, bypass) {
    const effect = this.effects.get(effectId);
    if (!effect) {
      console.warn(`⚠️ Effect ${effectId} not found for bypass toggle`);
      return;
    }

    if (effect.bypass === bypass) {
      return; // No change needed
    }

    effect.bypass = bypass;

    // Notify AudioWorklet processor directly about bypass state
    const port = effect.node?.port || effect.node?.workletNode?.port;
    if (port && typeof port.postMessage === 'function') {
      try {
        port.postMessage({ type: 'bypass', value: Boolean(bypass), data: { bypassed: Boolean(bypass) } });
      } catch (e) { /* ignore worklet port errors */ }
    }

    // ⚡ FIX: Reapply settings when enabling effect (bypass = false)
    if (!bypass && effect.settings) {
      this.updateEffectSettings(effectId, effect.settings);
    }

    // ✅ OPTIMIZATION: Try incremental update first, fallback to full rebuild
    const success = this._updateEffectBypassIncremental(effectId, bypass);

    if (!success) {
      // Fallback to full rebuild if incremental update fails
      if (import.meta.env.DEV) {
        console.log(`⚠️ Incremental bypass failed, falling back to full rebuild`);
      }
      this._rebuildChain();
    }

    // ✅ PERFORMANCE: Only log in DEV mode
    if (import.meta.env.DEV) {
      console.log(`⏭️ Effect ${effectId} bypass: ${bypass} (incremental: ${success})`);
    }
  }

  /**
   * ✅ OPTIMIZATION: Incremental bypass update
   * Only reconnects the affected portion of the chain instead of full rebuild
   * @returns {boolean} Success status
   */
  _updateEffectBypassIncremental(effectId, bypass) {
    try {
      const effectIndex = this.effectOrder.indexOf(effectId);
      if (effectIndex === -1) return false;

      const effect = this.effects.get(effectId);
      if (!effect || !effect.node) return false;

      // Get previous and next active nodes in chain
      const prevNode = this._getActiveNodeBefore(effectIndex);
      const nextNode = this._getActiveNodeAfter(effectIndex);

      if (!prevNode || !nextNode) return false;

      if (bypass) {
        // BYPASS ON: Disconnect effect input/output properly (support WorkletEffect wrappers!)
        try {
          const input = effect.node.inputNode || effect.node;
          prevNode.disconnect(input);
        } catch (e) { /* May not be connected */ }

        try {
          const output = effect.node.outputNode || effect.node;
          output.disconnect(nextNode);
        } catch (e) { /* May not be connected */ }

        // Connect around the bypassed effect
        prevNode.connect(nextNode);
      } else {
        // BYPASS OFF: Insert effect back into chain
        try {
          prevNode.disconnect(nextNode);
        } catch (e) { /* May not be connected */ }

        // Connect prev → effect → next
        // ✅ FIX: Use inputNode/outputNode
        const input = effect.node.inputNode || effect.node;
        const output = effect.node.outputNode || effect.node;

        prevNode.connect(input);
        output.connect(nextNode);
      }

      return true;
    } catch (error) {
      if (import.meta.env.DEV) {
        console.warn(`⚠️ Incremental bypass update failed:`, error);
      }
      return false;
    }
  }

  /**
   * Get the active (non-bypassed) node before the given index
   * @private
   */
  _getActiveNodeBefore(index) {
    // Search backwards for first non-bypassed effect
    for (let i = index - 1; i >= 0; i--) {
      const effectId = this.effectOrder[i];
      const effect = this.effects.get(effectId);
      if (effect && !effect.bypass && effect.node) {
        // ✅ FIX: Return outputNode if available
        return effect.node.outputNode || effect.node;
      }
    }
    // No active effect before, return input
    return this.input;
  }

  /**
   * Get the active (non-bypassed) node after the given index
   * @private
   */
  _getActiveNodeAfter(index) {
    // Search forwards for first non-bypassed effect
    for (let i = index + 1; i < this.effectOrder.length; i++) {
      const effectId = this.effectOrder[i];
      const effect = this.effects.get(effectId);
      if (effect && !effect.bypass && effect.node) {
        // ✅ FIX: Return inputNode if available
        return effect.node.inputNode || effect.node;
      }
    }
    // No active effect after, return gainNode (next in chain)
    return this.gainNode;
  }

  /**
   * Update effect settings (parameters)
   * ⚡ FIX: Apply settings to effect node (for AudioWorklet effects like MultiBandEQ)
   */
  updateEffectSettings(effectId, settings) {
    const effect = this.effects.get(effectId);
    if (!effect || !effect.node) {
      console.warn(`⚠️ Effect ${effectId} not found for settings update`);
      return;
    }

    // Update stored settings
    effect.settings = { ...effect.settings, ...settings };

    // 🎛️ SIDECHAIN: Handle sidechain source routing for Compressor
    if ((effect.type === 'Compressor' || effect.type === 'compressor') && settings.scSourceId !== undefined) {
      const getSourceInsert = (id) => (typeof window !== 'undefined' ? window.audioEngine?.mixerInserts?.get(id) : null);
      this.updateSidechainSource(effectId, settings.scSourceId, getSourceInsert);
    }

    // Apply settings to effect node
    // AudioWorklet effects use postMessage
    if (effect.node.port && (effect.type === 'MultiBandEQ' || effect.type === 'multiband-eq')) {
      if (Array.isArray(settings.bands)) {
        effect.node.port.postMessage({ type: 'updateBands', bands: settings.bands });
      }
      effect.node.port.postMessage({
        type: 'updateSettings',
        settings: settings
      });
    }
    // Native Web Audio effects use direct property assignment
    else if (effect.node.parameters) {
      // ✅ FIX: Handle BaseEffect wrapper parameters (updateParameter method)
      if (typeof effect.node.updateParameter === 'function') {
        Object.entries(settings).forEach(([key, value]) => {
          effect.node.updateParameter(key, value);
        });
      }
      // Fallback for raw nodes
      else if (effect.node.parameters) {
        Object.entries(settings).forEach(([key, value]) => {
          if (effect.node.parameters.has(key)) {
            effect.node.parameters.get(key).value = value;
          }
        });
      }
    }
  }

  /**
   * Flush/reset internal delay/reverb/granular buffers of all effects on this insert.
   * Called on Transport Stop / Panic to immediately silence lingering effect tails.
   */
  flushEffects() {
    if (!this.effects || this.effects.size === 0) return;

    this.effects.forEach((effect) => {
      const node = effect?.node;
      if (!node) return;

      const port = node.port || node.workletNode?.port;
      if (port && typeof port.postMessage === 'function') {
        try {
          port.postMessage({ type: 'reset' });
        } catch { /* ignore worklet port errors */ }
      }

      if (typeof node.flushTails === 'function') {
        try {
          node.flushTails();
        } catch { /* ignore */ }
      } else if (typeof node.reset === 'function' && !port) {
        try {
          node.reset();
        } catch { /* ignore */ }
      }
    });
  }

  /**
   * 🏗️ STATE HYDRATION: Rebuild channel state from data
   * Useful for pattern rendering and project restoration
   * @param {object} trackData - Serialized track/mixer data
   * @param {object} effectFactory - EffectFactory class for creating effects
   */
  async loadState(trackData, effectFactory = null) {
    if (!trackData) return;

    const now = this.audioContext.currentTime;

    // 1. Basic properties
    if (trackData.gain !== undefined) {
      this.gainNode.gain.setValueAtTime(trackData.gain, now);
    }
    if (trackData.pan !== undefined) {
      this.panNode.pan.setValueAtTime(trackData.pan, now);
    }
    if (trackData.mute !== undefined) {
      this.setMute(trackData.mute);
    }
    if (trackData.mono !== undefined) {
      this.setMono(trackData.mono);
    }

    // 2. Insert Effects
    const effects = trackData.insertEffects || trackData.effects || [];
    if (effects.length > 0 && effectFactory) {
      // Clear existing effects if any
      this.effects.clear();
      this.effectOrder = [];

      for (const effectData of effects) {
        try {
          const effectNode = effectFactory.createEffect(
            this.audioContext,
            effectData.type,
            effectData.settings || effectData.parameters,
            [this.insertId, effectData.id ?? this.effectOrder.length]
          );

          if (effectNode) {
            this.addEffect(
              effectData.id || `fx-${Math.random().toString(36).substr(2, 9)}`,
              effectNode,
              effectData.settings || effectData.parameters,
              effectData.bypass || false,
              effectData.type
            );
          }
        } catch (error) {
          console.error(`❌ MixerInsert: Failed to load effect ${effectData.type}:`, error);
        }
      }
    }

    // 3. Sends
    if (Array.isArray(trackData.sends)) {
      this.sends.clear();
      for (const send of trackData.sends) {
        if (send.busId) {
          this.sends.set(send.busId, {
            gain: send.level ?? 0,
            destination: null // To be connected externally
          });
        }
      }
    }

    this._rebuildChain();
  }

  /**
   * 🎛️ SIDECHAIN: Update sidechain source for an effect
   * @param {string} effectId - Effect ID
   * @param {string} sourceInsertId - Source mixer insert ID (empty string = disconnect)
   * @param {function} getSourceInsert - Callback to get source MixerInsert by ID
   */
  updateSidechainSource(effectId, sourceInsertId, getSourceInsert = null) {
    const effect = this.effects.get(effectId);
    if (!effect || !effect.node) {
      console.warn(`⚠️ Effect ${effectId} not found for sidechain routing`);
      return;
    }

    // Resolve underlying AudioWorkletNode for WorkletEffect wrappers
    const targetNode = effect.node.workletNode || effect.node;

    // Check if effect supports sidechain (has 2 inputs)
    if (!targetNode || targetNode.numberOfInputs < 2) {
      console.warn(`⚠️ Effect ${effectId} does not support sidechain (needs 2 inputs)`);
      return;
    }

    // Disconnect existing sidechain if any
    const existingConnection = this.sidechainConnections.get(effectId);
    if (existingConnection) {
      try {
        if (existingConnection.sourceNode && existingConnection.sourceNode.disconnect) {
          existingConnection.sourceNode.disconnect(targetNode, 0, 1);
          console.log(`🔌 Disconnected sidechain from ${effectId}`);
        }
      } catch (error) {
        console.warn(`⚠️ Error disconnecting sidechain from ${effectId}:`, error);
      }
      this.sidechainConnections.delete(effectId);
    }

    let connected = false;
    const resolveInsert = getSourceInsert || ((id) => (typeof window !== 'undefined' ? window.audioEngine?.mixerInserts?.get(id) : null));

    // Connect new sidechain source if provided
    if (sourceInsertId && resolveInsert) {
      const sourceInsert = resolveInsert(sourceInsertId);
      if (sourceInsert && sourceInsert.output) {
        try {
          sourceInsert.output.connect(targetNode, 0, 1);
          connected = true;
          this.sidechainConnections.set(effectId, {
            sourceInsertId,
            sourceNode: sourceInsert.output
          });
          console.log(`🎛️ Connected sidechain: ${sourceInsertId} → ${effectId} (input 1)`);
        } catch (error) {
          console.error(`❌ Failed to connect sidechain ${sourceInsertId} → ${effectId}:`, error);
        }
      } else {
        console.warn(`⚠️ Source insert ${sourceInsertId} not found for sidechain`);
      }
    }

    // The processor cannot tell a quiet key from no key at all
    targetNode.port?.postMessage?.({ type: 'sidechain', connected });
  }

  /**
   * Signal chain'i yeniden kur
   * input → effects (not bypassed) → gain → pan → analyzer → output
   */
  _rebuildChain() {
    const isDev = import.meta.env.DEV;

    try {
      // ✅ PERFORMANCE: Only log in DEV mode
      if (isDev) {
        console.log(`🔧 Rebuilding chain for ${this.insertId}`);
      }

      // ✅ FIX: Don't disconnect input - it has sends connected to it!
      // Only disconnect the output chain (gain, pan, analyzer, effects)
      // Input should remain connected to any sends that are routing to it
      this.gainNode.disconnect();
      this.panNode.disconnect();

      // ✅ CRITICAL FIX: Disconnect analyzer from output chain, but preserve send connections
      // Analyzer has two types of connections:
      // 1. Output chain: analyzer → output (this should be disconnected and reconnected)
      // 2. Send connections: analyzer → sendGain → bus.input (these should be preserved)
      if (this._analyzer) {
        try {
          // Only disconnect analyzer from output, not from sends
          // Send connections are: analyzer → sendGain, which we want to keep
          this._analyzer.disconnect(this.output);
        } catch (e) {
          // Not connected to output yet, that's fine
        }
      }

      this.effects.forEach(effect => {
        if (effect.node) {
          try {
            // ✅ FIX: Disconnect outputNode if available
            if (effect.node.outputNode) {
              effect.node.outputNode.disconnect();
            } else if (effect.node.disconnect) {
              effect.node.disconnect();
            }
          } catch (e) {
            // Already disconnected
          }
        }
      });

      // ✅ FIX: Disconnect input only from its current output chain connections
      // But preserve connections from sends (which connect TO input, not FROM input)
      // Input can have multiple connections TO it (from sends), but only one FROM it (to gainNode)
      try {
        // Disconnect input from gainNode (if connected)
        this.input.disconnect(this.gainNode);
      } catch (e) {
        // Not connected yet, that's fine
      }

      // Build chain
      let currentNode = this.input;
      let connectedEffects = 0;

      // ✅ CRITICAL FIX: Auto-sleep should NOT skip effects - it's only for CPU telemetry
      // Effects must always be in the chain, even when "sleeping" (silent)
      // Auto-sleep is just a label for CPU optimization reporting, not an audio state
      // Removing skipEffects logic - effects are always connected when not bypassed
      for (const effectId of this.effectOrder) {
        const effect = this.effects.get(effectId);
        if (effect && !effect.bypass && effect.node) {
          // ✅ FIX: Connect to inputNode, continue from outputNode (BaseEffect wrapper)
          const input = effect.node.inputNode || effect.node;
          const output = effect.node.outputNode || effect.node;

          // Robust validation to prevent crashes if effect node is invalid
          // Check if input is a valid AudioNode or AudioParam (has connect or setValueAtTime)
          const isValidInput = input && (
            typeof input.connect === 'function' ||
            typeof input.setValueAtTime === 'function' ||
            input instanceof AudioNode
          );

          if (isValidInput) {
            currentNode.connect(input);
            currentNode = output;
            connectedEffects++;
          } else {
            if (isDev) {
              console.warn(`⚠️ Invalid effect node for ${effectId}, skipping...`, input);
            }
          }
        }
      }

      // Complete chain: effects → gain → muteGain → pan → [analyzer] → output
      currentNode.connect(this.gainNode);
      try { this.gainNode.disconnect(); } catch {}
      try { this.muteGain.disconnect(); } catch {}
      this.gainNode.connect(this.muteGain);
      this.muteGain.connect(this.panNode);

      // ✅ FIX: Always check if analyzer exists
      // If analyzer exists (created lazily via getAnalyzer()), insert it into chain
      if (this._analyzer) {
        // Analyzer exists - insert it: pan → analyzer → output
        this.panNode.connect(this._analyzer);
        this._analyzer.connect(this.output);
        this._analyzerConnected = true;
      } else {
        // No analyzer yet - direct connection
        this.panNode.connect(this.output);
        this._analyzerConnected = false;
      }

      if (isDev) {
        console.log(`  ✅ Chain: input → ${connectedEffects} effects → gain → pan → analyzer → output`);
      }

      this._pushCpuTelemetry(this._calculateCpuMetrics(connectedEffects));

    } catch (error) {
      console.error(`❌ Error rebuilding chain for ${this.insertId}:`, error);
    }
  }

  /**
   * Volume ayarla
   */
  setGain(value) {
    this.savedGain = value;
    if (this.gainNode) {
      const now = this.audioContext.currentTime, { fader } = this;
      fader.cancelScheduledValues(now);
      fader.setValueAtTime(this.gainNode.gain.value, now);
      fader.linearRampToValueAtTime(value, now + 0.015);
    }
  }

  /**
   * Mono/Stereo toggle (true mono downmix on panNode input)
   */
  setMono(mono) {
    this.isMono = Boolean(mono);
    this.echoes?.forEach((echo) => echo.setMono(mono));
    if (this.panNode) {
      try {
        this.panNode.channelCount = this.isMono ? 1 : 2;
        this.panNode.channelCountMode = this.isMono ? 'explicit' : 'clamped-max';
      } catch (e) {
        console.warn(`⚠️ Failed to set mono mode on ${this.insertId}:`, e);
      }
    }
  }

  /**
   * Pan ayarla
   */
  setPan(value) {
    if (this.panNode) {
      const now = this.audioContext.currentTime, { panner } = this;
      panner.cancelScheduledValues(now);
      panner.setValueAtTime(this.panNode.pan.value, now);
      panner.linearRampToValueAtTime(value, now + 0.015);
    }
  }

  /**
   * Mute/Unmute toggle (User Action)
   */
  setMute(muted) {
    this.userMuted = muted;
    this._updateEffectiveMute();
    console.log(`🔇 ${this.insertId}: User Mute=${muted}`);
  }

  /**
   * Set mute state based on global Solo status
   * Called by NativeAudioEngine when handling solo logic
   * @param {boolean} muted - Whether this channel should be muted due to solo
   */
  setSoloMute(muted) {
    if (this.soloMuted === muted) return;

    this.soloMuted = muted;
    this._updateEffectiveMute();
    // console.log(`🎧 ${this.insertId}: Solo Mute=${muted}`);
  }

  /**
   * Calculate and apply effective mute state
   * @private
   */
  _updateEffectiveMute() {
    // Effective mute is true if EITHER user muted OR solo logic muted
    const newMuteState = this.userMuted || this.soloMuted;

    if (this.isMuted === newMuteState) return;

    this.isMuted = newMuteState;

    // Gate dedicated muteGain node (never touches fader gainNode!)
    if (this.muteGain) {
      const now = this.audioContext.currentTime, { gate } = this;
      gate.cancelScheduledValues(now);
      gate.setValueAtTime(this.muteGain.gain.value, now);
      gate.linearRampToValueAtTime(newMuteState ? 0 : 1, now + 0.01);
    }
  }

  /**
   * Legacy setSolo for compatibility (Deprecated, use setSoloMute)
   */
  setSolo(soloed, isAnySoloed) {
    if (isAnySoloed) {
      if (!soloed) {
        this.setSoloMute(true);
      } else {
        this.setSoloMute(false);
      }
    } else {
      this.setSoloMute(false);
    }
  }

  /** The fader, the pan and the mute, together with those of its echoes: what moves them has to move all. */
  get fader() { return this._param('gainNode', 'gain'); }
  get panner() { return this._param('panNode', 'pan'); }
  get gate() { return this._param('muteGain', 'gain'); }

  _param(node, name) {
    if (!this.echoes?.size) return this[node][name];
    this._moved ||= {}; // the same object every time: automation remembers by it what it has written
    return (this._moved[node] ||= together([this, ...this.echoes.values()].map((insert) => insert[node][name])));
  }

  /** An insert that follows the fader of this one, or null to end that. */
  setEcho(id, insert) {
    const old = this.echoes.get(id);
    if (old === (insert || undefined)) return;
    if (insert) {
      this.echoes.set(id, insert);
      const now = this.audioContext.currentTime;
      insert.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
      insert.panNode.pan.setValueAtTime(this.panNode.pan.value, now);
      insert.muteGain.gain.setValueAtTime(this.muteGain.gain.value, now);
      if (insert.isMono !== this.isMono) insert.setMono(this.isMono);
    } else this.echoes.delete(id);
    this._moved = null;
  }

  /** Everything this channel plays goes to one place, and leaves the one before. Those who listen to it stay. */
  _playInto(target) {
    if (!this.goesTo) this.output.disconnect();
    else if (this.wait) this.wait.disconnect();
    else try { this.output.disconnect(this.goesTo); } catch { this.output.disconnect(); }
    this.goesTo = target;
    if (this.wait) this.wait.connect(target);
    else this.output.connect(target);
  }

  /** Holds the channel back behind its fader, so that who listens to it hears it as early as needed (see mixerRoutes.js). */
  setWait(seconds) {
    if (!this.wait) {
      if (!(seconds > 0) || !this.goesTo) return;
      try { this.output.disconnect(this.goesTo); } catch { /* not connected */ }
      this.wait = this.audioContext.createDelay(0.25);
      this.output.connect(this.wait);
      this.wait.connect(this.goesTo);
    }
    if (this.waiting === seconds) return;
    this.waiting = seconds;
    this.wait.delayTime.setValueAtTime(seconds, this.audioContext.currentTime);
  }

  /** The kicks an effect listens to, each `seconds` late: summed at its `keyNode`, or at its `ownNode` those of this very channel; `under`: only what is below that many Hz. */
  setKeys(effectId, sources) {
    const node = this.effects.get(effectId)?.node, old = this.keys?.get(effectId) || [], now = this.audioContext?.currentTime ?? 0;
    const next = !node?.keyNode ? [] : sources.map(({ id, insert, seconds, own, under }) => {
      const target = own ? node.ownNode : node.keyNode, held = old.find((key) => key.output === insert.output && key.target === target && Boolean(key.filter) === Boolean(under));
      if (held) {
        if (held.seconds !== seconds) held.delay.delayTime.setValueAtTime(seconds, now);
        return Object.assign(held, { id, seconds });
      }
      const delay = this.audioContext.createDelay(0.25);
      delay.delayTime.setValueAtTime(seconds, now);
      insert.output.connect(delay);
      let filter = null;
      if (under) {
        filter = this.audioContext.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = under;
        filter.Q.value = -10 * Math.log10(2); // dB: no bump, as `under` in make-room/material.js
        filter.connect(target);
      }
      delay.connect(filter || target);
      return { id, output: insert.output, delay, filter, target, seconds };
    });
    for (const key of old) {
      if (next.includes(key)) continue;
      try { key.output.disconnect(key.delay); } catch { /* that channel is gone */ }
      key.delay.disconnect();
      key.filter?.disconnect();
    }
    if (next.length) this.keys.set(effectId, next);
    else this.keys?.delete(effectId);
  }

  /**
   * Master bus'a bağla
   */
  connectToMaster(masterInput) {
    try {
      this._playInto(masterInput);
      this.routedBusId = null; // Reset exclusive route tracking

      if (import.meta.env.DEV) {
        console.log(`🔗 ${this.insertId} connected to master bus`, {
          insertId: this.insertId,
          hasOutput: !!this.output,
          hasMasterInput: !!masterInput,
          outputType: this.output?.constructor?.name,
          masterInputType: masterInput?.constructor?.name
        });
      }
    } catch (error) {
      console.error(`❌ Failed to connect ${this.insertId} to master:`, error);
    }
  }

  /**
   * Master bus'tan kes
   */
  disconnectFromMaster(masterInput) {
    try {
      this.output.disconnect(masterInput);
      console.log(`🔌 ${this.insertId} ✗ master bus`);
    } catch (error) {
      // Already disconnected
    }
  }

  /**
   * Send bus'a bağla (reverb, delay, etc.)
   */
  addSend(busId, busInput, sendLevel = 0.5, preFader = false) {
    if (this.sends.has(busId)) {
      this.updateSendLevel(busId, sendLevel);
      this.updateSendPreFader(busId, preFader);
      return;
    }

    if (!busInput || typeof busInput.connect !== 'function') {
      console.error(`❌ Cannot create send to ${busId}: invalid busInput`);
      return;
    }

    const sendGain = this.audioContext.createGain();
    sendGain.gain.value = sendLevel;

    // Pre-fader taps from insert input; post-fader taps from analyzer/output
    const tapNode = preFader ? this.input : this.getAnalyzer();

    try {
      tapNode.connect(sendGain);
      sendGain.connect(busInput);

      this.sends.set(busId, {
        gain: sendGain,
        destination: busInput,
        preFader: Boolean(preFader),
        tapNode
      });

      if (this._autoSleepState.isSleeping && this.autoSleepConfig.enabled) {
        this._autoSleepState.isSleeping = false;
        this._autoSleepState.belowTimer = 0;
        this._autoSleepState.aboveTimer = 0;
      }
    } catch (error) {
      console.error(`❌ Failed to create send from ${this.insertId} to ${busId}:`, error);
      try {
        tapNode.disconnect(sendGain);
        sendGain.disconnect(busInput);
      } catch (e) {}
    }
  }

  removeSend(busId) {
    const send = this.sends.get(busId);
    if (!send) return false;
    try {
      send.tapNode?.disconnect(send.gain);
    } catch (e) {}
    try {
      send.gain?.disconnect();
    } catch (e) {}
    this.sends.delete(busId);
    return true;
  }

  updateSendLevel(busId, level) {
    const send = this.sends.get(busId);
    if (!send?.gain) return false;
    const clamped = Math.max(0, Math.min(2, Number(level) || 0));
    const now = this.audioContext.currentTime;
    send.gain.gain.setTargetAtTime(clamped, now, 0.01);
    return true;
  }

  updateSendPreFader(busId, preFader) {
    const send = this.sends.get(busId);
    if (!send) return false;
    const isPre = Boolean(preFader);
    if (send.preFader === isPre) return true;
    const newTap = isPre ? this.input : this.getAnalyzer();
    try {
      send.tapNode?.disconnect(send.gain);
    } catch (e) {}
    try {
      newTap.connect(send.gain);
      send.tapNode = newTap;
      send.preFader = isPre;
      return true;
    } catch (error) {
      console.error(`❌ Failed to toggle preFader for send ${busId}:`, error);
      return false;
    }
  }

  /**
   * 🔀 EXCLUSIVE ROUTING: Connect output directly to bus (Submix)
   * Disconnects from Master/Previous Bus first.
   * This prevents "volume boost" caused by parallel sending.
   */
  connectToBusExclusive(busInput, busId) {
    if (!busInput) return;

    try {
      this._playInto(busInput); // and no longer into the master or another bus
      this.routedBusId = busId;
      console.log(`🔀 Routed ${this.insertId} exclusively to ${busId}`);
    } catch (error) {
      console.error(`❌ Failed to route ${this.insertId} to ${busId}:`, error);
    }
  }

  /**
   * Send seviyesini ayarla
   */
  setSendLevel(busId, level) {
    const send = this.sends.get(busId);
    if (send && send.gain) {
      const now = this.audioContext.currentTime;
      send.gain.gain.cancelScheduledValues(now);
      send.gain.gain.setValueAtTime(send.gain.gain.value, now);
      send.gain.gain.linearRampToValueAtTime(level, now + 0.015);
    }
  }

  /**
   * Send'i kaldır
   */
  removeSend(busId) {
    const send = this.sends.get(busId);
    if (!send) {
      return;
    }

    try {
      // ✅ FIX: Use getAnalyzer() to ensure analyzer exists (lazy creation)
      if (this._analyzer) {
        this._analyzer.disconnect(send.gain);
      }
      send.gain.disconnect(send.destination);
    } catch (error) {
      // Already disconnected
    }

    this.sends.delete(busId);

    // ✅ CRITICAL FIX: Prevent auto-sleep state change during send/unsend operations
    // This prevents _rebuildChain() from being called, which would interrupt currently playing notes
    // Auto-sleep will be re-evaluated by the monitor on next check, but we don't force it now
    if (import.meta.env.DEV) {
      console.log(`📥 Send removed: ${this.insertId} ✗ ${busId} (no chain rebuild)`);
    }
  }

  /**
   * ✅ LAZY: Get or create analyzer node
   * Only created when metering is actually needed (saves ~0.5% CPU per track)
   */
  getAnalyzer() {
    if (!this._analyzer) {
      this._analyzer = this.audioContext.createAnalyser();
      this._analyzer.fftSize = 256;
      this._analyzer.smoothingTimeConstant = 0.8;

      // ✅ FIX: Don't manually reconnect here - let _rebuildChain handle it
      // Manually disconnecting/reconnecting can break the chain if it's already built
      // Instead, mark that analyzer should be connected and rebuild the chain
      this._analyzerConnected = false; // Will be set to true in _rebuildChain

      // Rebuild chain to properly insert analyzer
      // This ensures all connections are correct and doesn't break existing chain
      this._rebuildChain();

      if (import.meta.env.DEV) {
        console.log(`📊 Lazy analyzer created for ${this.insertId}`);
      }
    }
    return this._analyzer;
  }

  /**
   * Meter seviyesini al (visualization için)
   * ✅ OPTIMIZED: Returns 0 if analyzer not yet created (saves CPU)
   */
  getMeterLevel() {
    // If analyzer not created yet, return 0 (no metering overhead)
    if (!this._analyzer) return 0;

    const dataArray = new Uint8Array(this._analyzer.frequencyBinCount);
    this._analyzer.getByteTimeDomainData(dataArray);

    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      const normalized = (dataArray[i] - 128) / 128;
      sum += normalized * normalized;
    }

    const rms = Math.sqrt(sum / dataArray.length);
    return rms;
  }

  /**
   * Initialize auto-sleep polling loop
   */
  _initAutoSleepMonitor() {
    if (!this.autoSleepConfig.enabled || this._autoSleepState.monitorHandle) {
      return;
    }

    const interval = Math.max(100, this.autoSleepConfig.pollIntervalMs);
    this._autoSleepState.monitorHandle = setInterval(() => {
      try {
        this._evaluateAutoSleep();
      } catch (error) {
        console.warn(`⚠️ Auto-sleep monitor error (${this.insertId}):`, error);
      }
    }, interval);
  }

  _evaluateAutoSleep() {
    if (!this.autoSleepConfig.enabled) {
      return;
    }

    // ✅ OPTIMIZED: Skip if no analyzer (no metering = no sleep detection)
    // This is fine because tracks without metering are likely not visible anyway
    if (!this._analyzer) {
      return;
    }

    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const delta = now - (this._autoSleepState.lastSampleTime || now);
    this._autoSleepState.lastSampleTime = now;

    const level = this.getMeterLevel();

    if (level < this.autoSleepConfig.threshold) {
      this._autoSleepState.belowTimer += delta;
      this._autoSleepState.aboveTimer = 0;
    } else {
      this._autoSleepState.aboveTimer += delta;
      this._autoSleepState.belowTimer = 0;
    }

    const shouldSleep =
      !this._autoSleepState.isSleeping &&
      this._autoSleepState.belowTimer >= this.autoSleepConfig.sleepAfterMs;

    const shouldWake =
      this._autoSleepState.isSleeping &&
      level > this.autoSleepConfig.wakeThreshold &&
      this._autoSleepState.aboveTimer >= this.autoSleepConfig.wakeAfterMs;

    if (shouldSleep) {
      this._setAutoSleepState(true);
    } else if (shouldWake) {
      this._setAutoSleepState(false);
    }
  }

  _setAutoSleepState(shouldSleep) {
    if (!this.autoSleepConfig.enabled) return;
    if (this._autoSleepState.isSleeping === shouldSleep) return;

    this._autoSleepState.isSleeping = shouldSleep;
    this._autoSleepState.belowTimer = 0;
    this._autoSleepState.aboveTimer = 0;

    console.log(
      shouldSleep
        ? `😴 Auto-sleep enabled for ${this.insertId} (CPU optimization only)`
        : `🔔 Auto-sleep disabled for ${this.insertId}`
    );

    // ✅ CRITICAL FIX: Do NOT rebuild chain when auto-sleep state changes
    // Auto-sleep is only for CPU telemetry, not for audio chain control
    // Rebuilding chain during playback would interrupt currently playing notes
    // Effects remain in chain regardless of sleep state
    // this._rebuildChain(); // REMOVED - causes audio interruptions

    if (shouldSleep) {
      this._pushCpuTelemetry({
        load: 0.05,
        effectScore: 0,
        sendCount: this.sends.size,
        instrumentCount: this.instruments.size,
        sleeping: true,
        effects: []
      });
    }
  }

  _calculateCpuMetrics(connectedEffects = 0) {
    if (!this.effects) {
      return {
        load: 0,
        effectScore: 0,
        sendCount: 0,
        instrumentCount: 0,
        sleeping: this._autoSleepState?.isSleeping || false,
        effects: []
      };
    }

    const activeEffects = [];
    let effectScore = 0;

    for (const effectId of this.effectOrder) {
      const effect = this.effects.get(effectId);
      if (effect && !effect.bypass && effect.node) {
        const effectType = (effect.type || effect.node?.constructor?.name || 'effect')
          .toString()
          .toLowerCase();
        const weight = EFFECT_CPU_WEIGHT_MAP[effectType] ?? EFFECT_CPU_WEIGHT_MAP.default;
        effectScore += weight;
        activeEffects.push({
          id: effectId,
          type: effect.type || 'unknown',
          weight
        });
      }
    }

    const sendCount = this.sends.size;
    const instrumentCount = this.instruments.size;

    let load = 0.15 + effectScore * 0.1 + sendCount * 0.06 + instrumentCount * 0.04;
    load += connectedEffects * 0.02;

    if (this._autoSleepState.isSleeping) {
      load = 0.05;
    }

    load = Math.max(0, Math.min(1, load));

    return {
      load,
      effectScore,
      sendCount,
      instrumentCount,
      sleeping: this._autoSleepState.isSleeping,
      effects: activeEffects
    };
  }

  _pushCpuTelemetry(metrics = null) {
    if (!MixerCpuTelemetry) return;
    const payload = metrics || this._calculateCpuMetrics();
    MixerCpuTelemetry.update(this.insertId, payload);
  }

  /**
   * Temizlik - tüm kaynakları serbest bırak
   */
  dispose() {
    console.log(`🗑️ Disposing MixerInsert: ${this.insertId}`);

    // Disconnect all instruments
    this.instruments.clear();
    this._instrumentOutputs?.clear();

    if (this._debugMonitorInterval) {
      clearInterval(this._debugMonitorInterval);
      this._debugMonitorInterval = null;
    }

    // Remove all effects
    this.effectOrder.forEach(effectId => {
      this.removeEffect(effectId);
    });

    this.kicks?.forEach(({ insert }) => insert.dispose());
    this.kicks = null;

    // Remove all sends
    Array.from(this.sends.keys()).forEach(busId => {
      this.removeSend(busId);
    });

    // Disconnect all nodes
    try {
      this.input.disconnect();
      this.gainNode.disconnect();
      this.panNode.disconnect();
      if (this._analyzer) {
        this._analyzer.disconnect();
      }
      this.output.disconnect();
      this.wait?.disconnect();
    } catch (error) {
      // Already disconnected
    }

    // Clear references
    this.input = null;
    this.gainNode = null;
    this.panNode = null;
    this._analyzer = null;
    this._analyzerConnected = false;
    this.output = null;

    if (this._autoSleepState?.monitorHandle) {
      clearInterval(this._autoSleepState.monitorHandle);
      this._autoSleepState.monitorHandle = null;
    }

    console.log(`✅ MixerInsert disposed: ${this.insertId}`);
  }
}
