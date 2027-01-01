/**
 * AUDIO ASSET MANAGER
 *
 * Centralized audio asset loading and caching system
 * - Loads audio files and decodes to AudioBuffer
 * - Caches buffers for reuse
 * - Supports both instrument samples and arrangement audio clips
 * - Extensible for future export/import features
 */
import { workspaceSignal } from '../project/workspaceLifetime';
import { fetchSound } from '@/lib/audio/fetchSound';
import { throughDrops } from '@/lib/utils/throughDrops';

class AudioAssetManager {
  constructor() {
    this.assets = new Map(); // Map<assetId, { buffer, url, metadata }>
    this.loadingPromises = new Map(); // Map<assetId, { signal, promise }>
    this.audioContext = null;
    this.listeners = new Set(); // Set of callback functions

    // NEW: Asset metadata for shared editing (mixer routing, precomputed, etc.)
    this.assetMetadata = new Map(); // Map<assetId, { mixerChannelId, precomputed, refCount }>
  }

  /**
   * Initialize with AudioContext
   */
  setAudioContext(audioContext) {
    this.audioContext = audioContext;
  }

  /**
   * Generate consistent asset ID from URL
   */
  generateAssetId(url) {
    // Reuse old project references only when the complete URL matches.
    // Replacing punctuation with '-' aliased e.g. /a/b.wav and /a-b.wav.
    const legacy = `asset-${url.replace(/[^a-zA-Z0-9]/g, '-')}`;
    if (this.assets.get(legacy)?.url === url) return legacy;
    return `asset-url-${encodeURIComponent(url)}`;
  }

  /**
   * Load audio asset and return AudioBuffer
   * @param {string} url - Audio file URL
   * @param {object} metadata - Optional metadata (name, type, etc.)
   * @returns {Promise<AudioBuffer>}
   */
  async loadAsset(url, metadata = {}) {
    const assetId = this.generateAssetId(url);

    // Return cached asset if available
    if (this.assets.get(assetId)?.url === url) {
      const cachedAsset = this.assets.get(assetId);

      // If loading from file browser but not yet added to instruments, add it now
      if (metadata.source === 'file-browser') {
        this._addToInstrumentsStore(assetId, cachedAsset.buffer, metadata);
      }

      return cachedAsset.buffer;
    }

    const signal = workspaceSignal();
    const pending = this.loadingPromises.get(assetId);
    if (pending?.signal === signal) return pending.promise;

    const promise = this._loadAudioFile(url, assetId, metadata, signal);
    this.loadingPromises.set(assetId, { signal, promise });
    try {
      return await promise;
    } finally {
      if (this.loadingPromises.get(assetId)?.promise === promise) this.loadingPromises.delete(assetId);
    }
  }

  /** Remove stale buffers before the next workspace exposes its clips. */
  retainProjectSources(sources) {
    for (const [id, asset] of this.assets) {
      if ((asset.url || null) !== (sources.get(id) || null)) this.clearAsset(id);
    }
  }

  /**
   * Internal: Load and decode audio file
   */
  async _loadAudioFile(url, assetId, metadata, signal) {
    // If AudioContext not set, try to get it from AudioEngineGlobal
    if (!this.audioContext) {
      const { AudioEngineGlobal } = await import('../core/AudioEngineGlobal');
      const engine = AudioEngineGlobal.get();
      if (engine?.audioContext) {
        this.audioContext = engine.audioContext;
        console.log('📦 AudioContext initialized from AudioEngineGlobal');
      } else {
        throw new Error('AudioContext not initialized. Call setAudioContext first or ensure AudioContextService is running.');
      }
    }

    try {
      const arrayBuffer = await throughDrops(async () => {
        const response = await fetchSound(url, { signal });
        if (!response.ok) {
          throw new Error(`Failed to fetch audio: ${response.statusText}`);
        }
        return response.arrayBuffer();
      }, signal);
      const audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);

      signal.throwIfAborted();
      // Cache the asset
      this.assets.set(assetId, {
        buffer: audioBuffer,
        url,
        metadata: {
          ...metadata,
          duration: audioBuffer.duration,
          sampleRate: audioBuffer.sampleRate,
          numberOfChannels: audioBuffer.numberOfChannels,
          loadedAt: Date.now()
        }
      });

      console.log(`✅ Audio asset loaded: ${assetId}`, metadata);

      // Add to instruments store if loaded from file browser
      console.log('🔍 Checking if should add to instruments:', { source: metadata.source, shouldAdd: metadata.source === 'file-browser' });
      if (metadata.source === 'file-browser') {
        console.log('🎹 Calling _addToInstrumentsStore');
        this._addToInstrumentsStore(assetId, audioBuffer, metadata);
      }

      // Notify listeners that asset was loaded
      this._notifyListeners(assetId, audioBuffer);

      return audioBuffer;
    } catch (error) {
      if (!signal.aborted) console.error('Failed to load audio asset', error);
      throw error;
    }
  }

  /**
   * Add pre-loaded asset (e.g., from pattern export)
   * @param {object} assetData - { id, name, buffer, url, type, metadata }
   */
  async addAsset(assetData) {
    const { id, name, buffer, url, type, metadata } = assetData;

    if (!buffer) {
      throw new Error('AudioBuffer is required');
    }

    // Store asset
    this.assets.set(id, {
      buffer: buffer,
      url: url || null,
      metadata: {
        name: name || 'Audio Asset',
        type: type || 'audio',
        ...metadata
      }
    });

    console.log(`📦 Added asset ${id} to cache`);

    // Add to instruments store if needed
    if (metadata?.addToInstruments !== false) {
      await this._addToInstrumentsStore(id, buffer, { name, ...metadata });
    }

    // Notify listeners
    this._notifyListeners(id, buffer);

    return id;
  }

  /**
   * Get cached asset by ID
   */
  getAsset(assetId) {
    return this.assets.get(assetId);
  }

  /**
   * Get asset by URL
   */
  getAssetByUrl(url) {
    const assetId = this.generateAssetId(url);
    const asset = this.assets.get(assetId);
    return asset?.url === url ? asset : undefined;
  }

  /**
   * Check if asset is loaded
   */
  isLoaded(assetId) {
    return this.assets.has(assetId);
  }

  /**
   * Clear specific asset from cache
   */
  clearAsset(assetId) {
    this.assets.delete(assetId);
  }

  /**
   * Clear all cached assets
   */
  clearAll() {
    this.assets.clear();
    this.loadingPromises.clear();
    this.assetMetadata.clear();
  }

  // ============================================================================
  // ASSET METADATA SYSTEM (for shared editing)
  // ============================================================================

  /**
   * Get or create asset metadata for shared editing
   * @param {string} assetId - Asset ID
   * @returns {object} Metadata object
   */
  getAssetMetadata(assetId) {
    if (!this.assetMetadata.has(assetId)) {
      this.assetMetadata.set(assetId, {
        assetId,
        mixerChannelId: null, // Shared mixer routing
        precomputed: {
          normalize: false,
          reverse: false,
          reversePolarity: false
        },
        refCount: 0 // Number of clips referencing this asset
      });
    }
    return this.assetMetadata.get(assetId);
  }

  /**
   * Update asset metadata (affects all clips using this asset)
   * @param {string} assetId - Asset ID
   * @param {object} updates - Metadata updates
   */
  updateAssetMetadata(assetId, updates) {
    const metadata = this.getAssetMetadata(assetId);
    Object.assign(metadata, updates);
    console.log('📝 Updated asset metadata:', assetId, updates);

    // Notify listeners about metadata change
    this._notifyMetadataChange(assetId, metadata);
  }

  /**
   * Increment reference count (called when clip is created)
   * @param {string} assetId - Asset ID
   */
  addAssetReference(assetId) {
    const metadata = this.getAssetMetadata(assetId);
    metadata.refCount++;
    console.log(`🔗 Asset reference added: ${assetId} (refCount: ${metadata.refCount})`);
  }

  /**
   * Decrement reference count (called when clip is deleted)
   * @param {string} assetId - Asset ID
   */
  removeAssetReference(assetId) {
    const metadata = this.assetMetadata.get(assetId);
    if (!metadata) return;

    metadata.refCount = Math.max(0, metadata.refCount - 1);
    console.log(`🔗 Asset reference removed: ${assetId} (refCount: ${metadata.refCount})`);

    // Cleanup if no references remain
    if (metadata.refCount === 0) {
      this.assetMetadata.delete(assetId);
      console.log(`🗑️ Removed unused asset metadata: ${assetId}`);
    }
  }

  /**
   * Get all clips using this asset (for debugging)
   * @param {string} assetId - Asset ID
   * @returns {number} Reference count
   */
  getAssetRefCount(assetId) {
    const metadata = this.assetMetadata.get(assetId);
    return metadata?.refCount || 0;
  }

  /**
   * Notify listeners about metadata changes
   */
  _notifyMetadataChange(assetId, metadata) {
    this.listeners.forEach(listener => {
      try {
        if (listener.onMetadataChange) {
          listener.onMetadataChange(assetId, metadata);
        }
      } catch (error) {
        console.error('Error in metadata change listener:', error);
      }
    });
  }

  /**
   * Get all loaded assets
   */
  getAllAssets() {
    return Array.from(this.assets.entries()).map(([id, asset]) => ({
      id,
      ...asset.metadata
    }));
  }

  /**
   * Subscribe to asset load events
   * @param {Function} callback - Called when asset is loaded (assetId, buffer)
   * @returns {Function} Unsubscribe function
   */
  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  /**
   * Notify all listeners
   */
  _notifyListeners(assetId, buffer) {
    this.listeners.forEach(listener => {
      try {
        listener(assetId, buffer);
      } catch (error) {
        console.error('Error in AudioAssetManager listener:', error);
      }
    });
  }

  /**
   * Add loaded audio to instruments store (for Samples panel)
   */
  async _addToInstrumentsStore(assetId, audioBuffer, metadata) {
    try {
      const signal = workspaceSignal();
      // Dynamically import to avoid circular dependencies
      const { useInstrumentsStore } = await import('../../store/useInstrumentsStore');

      if (signal.aborted) return;
      const store = useInstrumentsStore.getState();

      // Check if already exists by assetId or URL
      const asset = this.getAsset(assetId);
      if (asset?.buffer !== audioBuffer) {
        console.warn(`🎹 Asset ${assetId} not found in cache`);
        return;
      }

      // For frozen patterns or generated audio, use assetId. For file-based audio, use URL
      const identifier = asset.url || assetId;

      const existingInstrument = store.instruments.find(inst =>
        inst.url === identifier || inst.assetId === assetId
      );
      if (existingInstrument) {
        console.log(`🎹 Instrument already exists for ${identifier}`);
        return;
      }

      // Create sample object for handleAddNewInstrument
      const sampleData = {
        name: metadata.name || asset.metadata?.name || 'Audio Sample',
        url: identifier,
        assetId: assetId, // Include assetId for frozen patterns
        audioBuffer: audioBuffer // Include buffer directly for frozen patterns without URL
      };

      // Use existing handleAddNewInstrument function
      store.handleAddNewInstrument(sampleData);

      console.log(`🎹 Added instrument for "${sampleData.name}" to Samples panel`);
    } catch (error) {
      console.error('Failed to add instrument to store:', error);
    }
  }
}

// Export true process-wide singleton instance (immune to Vite HMR / extension mismatch duplicates)
const GLOBAL_ASSET_MANAGER_KEY = '__dawgAudioAssetManagerSingleton';
export const audioAssetManager =
  (typeof globalThis !== 'undefined' && globalThis[GLOBAL_ASSET_MANAGER_KEY])
    ? globalThis[GLOBAL_ASSET_MANAGER_KEY]
    : new AudioAssetManager();

if (typeof globalThis !== 'undefined') {
  globalThis[GLOBAL_ASSET_MANAGER_KEY] = audioAssetManager;
}

// Make globally accessible for PlaybackManager
if (typeof window !== 'undefined') {
  window.audioAssetManager = audioAssetManager;
}
