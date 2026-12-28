import { WorkletEffect } from '../WorkletEffect.js';
import { ensureScratcherPlatters, getCachedScratcherPlatters } from './platterBank.js';

/**
 * Scratcher mixer insert effect: ensures real recorded human-vocal vinyl platters
 * are delivered to scratcher-processor both synchronously (via WorkletEffect
 * processorOptions when preloaded) and asynchronously (if dropped live before preload).
 */
export class ScratcherEffect extends WorkletEffect {
  constructor(...args) {
    super(...args);
    if (!getCachedScratcherPlatters() && this.workletNode?.port) {
      ensureScratcherPlatters(this.context).then((platters) => {
        if (platters && this.workletNode?.port) {
          this.workletNode.port.postMessage({ type: 'platters', platters });
        }
      });
    }
  }
}
