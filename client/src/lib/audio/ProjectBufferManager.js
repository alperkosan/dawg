import { audioBufferPool } from './AudioBufferPool.js';
import { workspaceSignal } from '../project/workspaceLifetime.js';

/**
 * Keep a project index of URLs. Only active instruments and the shared bounded
 * AudioBufferPool own PCM, so loading an instrument does not decode it twice.
 */
class ProjectBufferManager {
  urls = new Set();

  async getBuffer(url, audioContext, signal = workspaceSignal()) {
    signal.throwIfAborted();
    const buffer = await audioBufferPool.getBuffer(url, audioContext);
    signal.throwIfAborted();
    this.urls.add(url);
    return buffer;
  }

  addBuffer(url, buffer) {
    if (!url || !buffer) return;
    this.urls.add(url);
    audioBufferPool.remember(url, buffer);
  }

  removeBuffer(url) {
    this.urls.delete(url);
    audioBufferPool.releaseBuffer(url);
  }

  clear() {
    this.urls.clear();
    audioBufferPool.clear();
  }

  getStats() {
    const urls = [...this.urls].filter(url => audioBufferPool.peek(url));
    const buffers = new Set(urls.map(url => audioBufferPool.peek(url)));
    let totalSize = 0;
    for (const buffer of buffers) totalSize += buffer.length * buffer.numberOfChannels * 4;
    return { count: urls.length, totalSize, totalMB: (totalSize / 1024 / 1024).toFixed(2), urls };
  }

  collectProjectSampleUrls(projectData) {
    const urls = new Set();
    for (const instrument of projectData.instruments || []) {
      if (instrument.url) urls.add(instrument.url);
      for (const sample of instrument.multiSamples || []) {
        if (sample.url) urls.add(sample.url);
      }
    }
    return urls;
  }

  async preloadProjectSamples(project, audioContext, onProgress, signal = workspaceSignal()) {
    const urls = this.collectProjectSampleUrls(project);
    const missing = new Set();
    const buffers = new Map();
    let done = 0;
    // The shared pool enforces the limit even for overlapping kits and previews.
    await Promise.all([...urls].map(async url => {
      try {
        const buffer = await this.getBuffer(url, audioContext, signal);
        buffers.set(url, buffer);
      } catch (error) {
        signal.throwIfAborted();
        if (error.name === 'AbortError') throw error;
        missing.add(url);
      }
      onProgress?.(url, ++done, urls.size);
    }));
    return { missing, buffers };
  }
}

const manager = new ProjectBufferManager();
export function getProjectBufferManager() {
  return manager;
}

export default getProjectBufferManager;
