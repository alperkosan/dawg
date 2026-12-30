/* global WeakRef */
import { fetchSound } from '@/lib/audio/fetchSound';

/**
 * Decoded sounds, shared by everything that plays them.
 *
 * Who plays a sound holds on to its buffer; the pool only remembers it. So a sound that is in use is always found
 * here and never decoded twice, and one that nobody uses any more leaves the memory by itself, with nobody having to
 * say so. What was asked for last is kept in any case: whoever tries sounds goes back to the one before.
 */
const KEPT_BYTES = 96e6;
// Bound the compressed files and decoded PCM in flight across all requesters. A kit is many small files that wait for
// the network, so those come in side by side; decoding, and any large file as a whole, keeps to the few.
const LOAD_LIMIT = 16;
const DECODE_LIMIT = 4;
const SMALL_FILE = 2e6;

const bytesOf = (buffer) => buffer.numberOfChannels * buffer.length * 4;
/** Resolves when the connection is back; rejects when the project is gone before that. */
const backOnline = (signal) => new Promise((resolve, reject) => {
    const done = (settle, value) => () => {
        window.removeEventListener('online', back);
        signal.removeEventListener('abort', gone);
        settle(value);
    };
    const back = done(resolve);
    const gone = () => done(reject, signal.reason)();
    window.addEventListener('online', back);
    signal.addEventListener('abort', gone);
});
const shortName = (url = '') => (url.startsWith('data:') ? 'data URL' : url.split('/').pop() || url);

class AudioBufferPool {
    constructor(keptBytes = KEPT_BYTES) {
        this.keptBytes = keptBytes;
        this.kept = new Map(); // url -> AudioBuffer, the one that was asked for last at the end
        this.known = new Map(); // url -> WeakRef of everything that somebody may still hold
        this.loading = new Map(); // url -> Promise
        this.queue = [];
        this.running = 0;
        this.decoding = 0;
        this.waiting = []; // for a turn to decode
        this.lifetime = new AbortController();
        this.stats = { hits: 0, misses: 0, evictions: 0, totalLoaded: 0 };
    }

    /** The sound, if it is still in memory. */
    peek(url) {
        return this.kept.get(url) || this.known.get(url)?.deref();
    }

    /**
     * @param {string} url
     * @param {BaseAudioContext} audioContext for decoding
     * @returns {Promise<AudioBuffer>}
     */
    async getBuffer(url, audioContext) {
        if (!url || !audioContext) throw new Error('AudioBufferPool: url and audioContext required');
        const buffer = this.peek(url);
        if (buffer) {
            this.stats.hits++;
            this._keep(url, buffer);
            return buffer;
        }
        if (!this.loading.has(url)) {
            this.stats.misses++;
            const load = new Promise((resolve, reject) => {
                this.queue.push({ url, audioContext, resolve, reject });
            }).finally(() => {
                if (this.loading.get(url) === load) this.loading.delete(url);
            });
            this.loading.set(url, load);
            this._drain();
        }
        return this.loading.get(url);
    }

    _drain() {
        while (this.running < LOAD_LIMIT && this.queue.length) {
            const { url, audioContext, resolve, reject } = this.queue.shift();
            this.running++;
            this._load(url, audioContext, this.lifetime.signal).then(resolve, reject).finally(() => {
                this.running--;
                this._drain();
            });
        }
    }

    async _inTurn(decode) {
        if (this.decoding < DECODE_LIMIT) this.decoding++;
        else await new Promise((resolve) => { this.waiting.push(resolve); }); // the turn is handed over
        try {
            return await decode();
        } finally {
            const next = this.waiting.shift();
            if (next) next();
            else this.decoding--;
        }
    }

    remember(url, buffer) {
        this.known.set(url, new WeakRef(buffer));
        this._keep(url, buffer);
    }

    async _load(url, audioContext, signal) {
        try {
            const response = await fetchSound(url, { signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            const small = Number(response.headers?.get('content-length') || Infinity) <= SMALL_FILE;
            let encoded = small ? await response.arrayBuffer() : null;
            const buffer = await this._inTurn(async () => {
                signal.throwIfAborted();
                encoded ??= await response.arrayBuffer();
                signal.throwIfAborted();
                return audioContext.decodeAudioData(encoded);
            });
            // decodeAudioData cannot be cancelled. Its late result belongs to the old project.
            signal.throwIfAborted();
            this.stats.totalLoaded++;
            this.remember(url, buffer);
            return buffer;
        } catch (error) {
            signal.throwIfAborted();
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                await backOnline(signal);
                return this._load(url, audioContext, signal);
            }
            console.error(`❌ AudioBufferPool: Failed to load ${shortName(url)}:`, error);
            throw error;
        }
    }

    _keep(url, buffer) {
        this.kept.delete(url);
        this.kept.set(url, buffer);
        let bytes = [...this.kept.values()].reduce((sum, x) => sum + bytesOf(x), 0);
        for (const [oldest, old] of this.kept) {
            if (bytes <= this.keptBytes || oldest === url) break;
            bytes -= bytesOf(old);
            this.releaseBuffer(oldest);
            this.stats.evictions++;
        }
        for (const name of this.known.keys()) if (!this.peek(name)) this.known.delete(name);
    }

    /** It need not be kept for later. Whoever plays it still has it. */
    releaseBuffer(url) {
        this.kept.delete(url);
    }

    /** Of everything that is in memory: kept here, or held by an instrument. */
    getMemoryUsage() {
        const buffers = [...new Set([...this.known.keys(), ...this.kept.keys()])].map((url) => this.peek(url)).filter(Boolean);
        const totalBytes = buffers.reduce((sum, buffer) => sum + bytesOf(buffer), 0);
        return { bufferCount: buffers.length, totalBytes, totalMB: (totalBytes / 1024 / 1024).toFixed(2) };
    }

    getStats() {
        const { hits, misses } = this.stats;
        return { ...this.stats, hitRate: `${hits + misses ? ((hits / (hits + misses)) * 100).toFixed(1) : 0}%`, poolSize: this.kept.size, memory: this.getMemoryUsage() };
    }

    clear() {
        const previous = this.lifetime;
        this.lifetime = new AbortController();
        previous.abort();
        for (const { reject } of this.queue) reject(previous.signal.reason);
        this.queue.length = 0;
        this.kept.clear();
        this.known.clear();
        this.loading.clear();
        this.stats = { hits: 0, misses: 0, evictions: 0, totalLoaded: 0 };
    }
}

export const audioBufferPool = new AudioBufferPool();

export default AudioBufferPool;
