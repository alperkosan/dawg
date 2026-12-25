import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkletEffect } from '@/lib/audio/effects/WorkletEffect';

/** An audio node that keeps track of what it plays into, by the rules of the browser */
class Node {
  constructor() { this.to = new Set(); this.port = { postMessage() {} }; this.parameters = new Map(); }
  connect(node) { this.to.add(node); return node; }
  disconnect(node) {
    if (node === undefined) { this.to.clear(); return; }
    if (!this.to.delete(node)) throw new DOMException('not connected', 'InvalidAccessError');
  }
}

let effect;
let channel;
beforeEach(() => {
  vi.stubGlobal('AudioWorkletNode', class extends Node {});
  effect = new WorkletEffect({ currentTime: 0, createGain: () => new Node() }, 'imager', 'imager-processor', 'Imager');
  channel = new Node();
  effect.connect(channel);
});
afterEach(() => vi.unstubAllGlobals());

/** Whether sound still runs from the way in, through the processor, to the channel */
const heard = () => effect.inputNode.to.has(effect.workletNode)
  && effect.workletNode.to.has(effect.outputNode)
  && effect.outputNode.to.has(channel);

describe('taking a listener off an effect', () => {
  it('leaves the channel sounding (the Horizon window silenced it)', () => {
    const picture = new Node();
    effect.connect(picture);
    effect.disconnect(picture);
    expect(effect.outputNode.to.has(picture)).toBe(false);
    expect(heard()).toBe(true);
  });

  it('without naming one takes the effect out completely', () => {
    const { workletNode, outputNode } = effect;
    effect.disconnect();
    expect(workletNode.to.size + outputNode.to.size).toBe(0);
  });
});
