/**
 * LocalAudioCache - Lightweight IndexedDB binary cache for consolidated/frozen AudioBuffers.
 *
 * Persists rendered WAV ArrayBuffers keyed by `assetId` so consolidated/frozen clips
 * reload instantaneously across page refreshes without relying on external CDN credentials.
 * Gracefully degrades to no-op in non-browser / test environments without IndexedDB.
 */

const DB_NAME = 'dawg_audio_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'audio_assets';

class LocalAudioCache {
  constructor() {
    this._dbPromise = null;
  }

  _isSupported() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  _openDB() {
    if (!this._isSupported()) {
      return Promise.resolve(null);
    }
    if (this._dbPromise) {
      return this._dbPromise;
    }

    this._dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'assetId' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };

        request.onsuccess = (event) => {
          const db = event.target.result;
          db.onversionchange = () => {
            try { db.close(); } catch { /* ignore */ }
            this._dbPromise = null;
          };
          resolve(db);
        };

        request.onerror = () => {
          console.warn('⚠️ LocalAudioCache: IndexedDB open failed, falling back to in-memory only');
          this._dbPromise = null;
          resolve(null);
        };
      } catch (err) {
        console.warn('⚠️ LocalAudioCache: IndexedDB unavailable:', err);
        this._dbPromise = null;
        resolve(null);
      }
    });

    return this._dbPromise;
  }

  /**
   * Persist an encoded WAV/audio ArrayBuffer under `assetId`.
   * @param {string} assetId
   * @param {ArrayBuffer|Blob} data
   * @param {Object} [metadata]
   * @returns {Promise<boolean>}
   */
  async saveAudioAsset(assetId, data, metadata = {}) {
    if (!assetId || !data) return false;

    const db = await this._openDB();
    if (!db) return false;

    let arrayBuffer = data;
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      arrayBuffer = await data.arrayBuffer();
    } else if (ArrayBuffer.isView(data)) {
      arrayBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }

    if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength === 0) {
      return false;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({
          assetId,
          arrayBuffer,
          metadata,
          byteLength: arrayBuffer.byteLength,
          updatedAt: Date.now()
        });
        tx.oncomplete = () => resolve(true);
        tx.onabort = tx.onerror = () => {
          console.warn(`⚠️ LocalAudioCache: Failed to save ${assetId}`);
          resolve(false);
        };
      } catch (err) {
        console.warn(`⚠️ LocalAudioCache: Write error for ${assetId}:`, err);
        resolve(false);
      }
    });
  }

  /**
   * Retrieve a cached WAV/audio ArrayBuffer by `assetId`.
   * Returns a fresh clone of the ArrayBuffer safe to pass to `AudioContext.decodeAudioData()`.
   * @param {string} assetId
   * @returns {Promise<{ arrayBuffer: ArrayBuffer, metadata: Object } | null>}
   */
  async loadAudioAsset(assetId) {
    if (!assetId) return null;

    const db = await this._openDB();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(assetId);

        req.onsuccess = () => {
          const record = req.result;
          if (!record || !(record.arrayBuffer instanceof ArrayBuffer)) {
            resolve(null);
            return;
          }
          // Clone buffer so decodeAudioData detaching the ArrayBuffer never corrupts cached reads
          resolve({
            arrayBuffer: record.arrayBuffer.slice(0),
            metadata: record.metadata || {},
            updatedAt: record.updatedAt
          });
        };

        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Remove an entry from IndexedDB cache.
   * @param {string} assetId
   * @returns {Promise<boolean>}
   */
  async deleteAudioAsset(assetId) {
    if (!assetId) return false;
    const db = await this._openDB();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(assetId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }
}

export const localAudioCache = new LocalAudioCache();
export default localAudioCache;
