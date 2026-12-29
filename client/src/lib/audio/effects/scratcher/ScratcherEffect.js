import { NoteEffect } from '../NoteEffect.js';
import { notesIn } from '../delay/notes.js';
import { ensureScratcherPlatters, getCachedScratcherPlatters } from './platterBank.js';

/**
 * Scratcher mixer insert effect: ensures real recorded human-vocal vinyl platters
 * are delivered to scratcher-processor both synchronously (via WorkletEffect
 * processorOptions when preloaded) and asynchronously (if dropped live before preload).
 */
export class ScratcherEffect extends NoteEffect {
  constructor(...args) {
    super(...args);
    if (!getCachedScratcherPlatters(this.context) && this.workletNode?.port) {
      ensureScratcherPlatters(this.context).then((platters) => {
        if (platters && this.workletNode?.port) {
          this.workletNode.port.postMessage({ type: 'platters', platters });
        }
      });
    }
  }

  get choice() {
    const list = this.values.gestures;
    return Array.isArray(list) && list.length ? list : null;
  }

  scoreFor(song) {
    const list = this.choice;
    return notesIn(song, this.at[0]).flatMap(({ beat, m, s, instrumentId }) => {
      const index = list.findIndex(g => g?.pitch === m && (!g.instrumentId || g.instrumentId === instrumentId));
      return index < 0 || !(s > 0) ? [] : [{ beat, index, level: Math.min(1, s) }];
    });
  }

  setParametersState(settings) {
    super.setParametersState(settings);
    if (settings?.gestures !== undefined) this._sendGestures();
  }

  updateParameter(name, value) {
    if (name !== 'gestures') return super.updateParameter(name, value);
    this.values.gestures = value;
    this._sendGestures();
    this._turn();
    return true;
  }

  _sendGestures() {
    this.port?.postMessage({ type: 'gestures', gestures: this.choice });
  }

  getParametersState() {
    const state = super.getParametersState();
    delete state.only;
    if (this.choice) state.gestures = this.choice;
    return state;
  }
}
