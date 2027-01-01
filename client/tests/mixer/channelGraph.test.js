import { beforeEach, describe, expect, it } from 'vitest';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { FakeParam } from '../audio/fakeAudio.js';

/** An audio node by the rules of the browser: taking away a connection that is not there throws. */
class Node {
  constructor(kind, params = {}) { this.kind = kind; this.to = new Set(); for (const [name, value] of Object.entries(params)) this[name] = new FakeParam(value); }
  connect(node) { this.to.add(node); return node; }
  disconnect(node) {
    if (node === undefined) { this.to.clear(); return; }
    if (!this.to.delete(node)) throw new DOMException('not connected', 'InvalidAccessError');
  }
}
const context = (currentTime = 1) => ({
  currentTime, sampleRate: 44100,
  createGain: () => new Node('gain', { gain: 1 }), createStereoPanner: () => new Node('pan', { pan: 0 }),
  createAnalyser: () => new Node('analyser'), createDelay: () => new Node('delay', { delayTime: 0 }),
});
const effect = () => { const inputNode = new Node('in'), outputNode = new Node('out'); inputNode.connect(outputNode); return { inputNode, outputNode, dispose() { inputNode.disconnect(); outputNode.disconnect(); } }; };

/** How loud a sound that enters at `from` arrives at `to`, over every way there is. */
function level(from, to, gain = 1) {
  if (from === to) return gain;
  const own = from.kind === 'gain' ? gain * from.gain.value : gain;
  return own === 0 ? 0 : [...from.to].reduce((sum, next) => sum + level(next, to, own), 0);
}

let channel; let bus; let master;
const heard = () => level(channel.input, master);
const sent = () => level(channel.input, bus);
beforeEach(() => {
  channel = new MixerInsert(context(), 'kick');
  channel.gainNode.gain.value = 1;
  bus = new Node('bus'); master = new Node('master');
  channel.connectToMaster(master);
});

describe('a send before the fader', () => {
  it.each([['with the meters running', true], ['without meters', false]])('is gone once it is removed, %s', (_, metered) => {
    if (metered) channel.getAnalyzer();
    channel.addSend('hall', bus, 0.5, true);
    expect(sent()).toBe(0.5);
    channel.removeSend('hall');
    expect(sent()).toBe(0);
    expect(channel.sends.size).toBe(0);
    expect(heard()).toBe(1);
  });

  it.each(['reorder', 'bypass', 'remove', 'add'])('stays when the effects behind it change: %s', (change) => {
    for (const id of ['eq', 'drive', 'room']) channel.addEffect(id, effect());
    channel.addSend('hall', bus, 0.5, true);
    if (change === 'reorder') channel.reorderEffects(0, 1);
    if (change === 'bypass') channel.setEffectBypass('eq', true);
    if (change === 'remove') channel.removeEffect('eq');
    if (change === 'add') channel.addEffect('late', effect());
    expect(sent()).toBe(0.5);
    expect(heard()).toBe(1);
  });
});

describe('the chain of effects', () => {
  const order = () => {
    const passed = []; const names = new Map([...channel.effects].map(([id, fx]) => [fx.node.inputNode, id]));
    for (let node = channel.input; node && node !== channel.gainNode;) {
      const next = [...node.to]; // one way only, or the sound would be doubled
      expect(next).toHaveLength(1);
      if (names.has(next[0])) passed.push(names.get(next[0]));
      node = next[0];
    }
    return passed;
  };

  it('is one line in the order that is shown, whatever was done to it', () => {
    for (const id of ['a', 'b', 'c', 'd']) channel.addEffect(id, effect());
    expect(order()).toEqual(['a', 'b', 'c', 'd']);
    channel.reorderEffects(3, 0);
    expect(order()).toEqual(['d', 'a', 'b', 'c']);
    channel.setEffectBypass('d', true);
    channel.setEffectBypass('b', true);
    expect(order()).toEqual(['a', 'c']);
    channel.reorderEffects(0, 2);
    channel.setEffectBypass('d', false);
    expect(order()).toEqual(['a', 'd', 'c']);
    channel.removeEffect('a');
    expect(order()).toEqual(['d', 'c']);
    expect(heard()).toBe(1);
  });

  it('lets go of an effect that was removed', () => {
    const first = effect();
    channel.addEffect('a', first);
    channel.removeEffect('a');
    expect([...channel.input.to]).toEqual([channel.gainNode]);
  });
});

describe('a muted channel', () => {
  it('sends nothing either, from before the fader or from behind it', () => {
    channel.addSend('hall', bus, 0.5, true);
    channel.setMute(true);
    expect(sent()).toBe(0);
    channel.addSend('late', bus, 0.5, true); // one that is added while it is silent
    expect(sent()).toBe(0);
    channel.setMute(false);
    expect(sent()).toBe(1);
    channel.setSoloMute(true);
    expect(sent()).toBe(0);
  });

  it('is silent from the very first sample of a file', () => {
    channel = new MixerInsert(context(0), 'kick');
    channel.setMute(true);
    expect(channel.muteGain.gain.events.slice(-1)).toEqual([['set', 0, 0]]);
    expect(channel.muteGain.gain.events.some(([how]) => how === 'line')).toBe(false);
  });
});
