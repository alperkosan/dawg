import { expect, it, vi } from 'vitest';

// Routing a channel lets go of everything behind it, as the real insert does
vi.mock('@/lib/core/MixerInsert.js', () => ({
  MixerInsert: class {
    constructor(_, id) {
      Object.assign(this, { id, input: { connect() {} }, output: { id, listeners: new Set() }, sends: new Map(), echoes: new Map(), autoSleepConfig: {} });
    }
    async loadState() {}
    _playInto() { this.output.listeners.clear(); }
    addSend() {}
    updateSidechainSource(effect, source, find) { find(source).output.listeners.add(effect); }
  }
}));
const { default: RenderEngine } = await import('@/lib/audio/RenderEngine');
const { WorkletEffect } = await import('@/lib/audio/effects/WorkletEffect');

const listeners = {
  compressor: { id: 'duck', type: 'Compressor', settings: { scEnable: 1, scSourceId: 'key' } },
  // an EQ whose 60 Hz band steps aside while the key plays
  equaliser: { id: 'dip', type: 'MultiBandEQ', settings: { scSourceId: 'key', bands: [{ id: 'low', type: 'peaking', frequency: 60, gain: 0, q: 2, active: true, dynamicEnabled: true, key: 'side' }] } },
};

it.each([
  ['compressor', 'before', ['key', 'strings']], ['compressor', 'after', ['strings', 'key']],
  ['equaliser', 'before', ['key', 'strings']], ['equaliser', 'after', ['strings', 'key']],
])('keeps a sidechain key for a %s that comes %s it', async (kind, _, order) => {
  const fx = listeners[kind];
  const all = {
    key: { id: 'key', name: 'key', output: 'master', insertEffects: [] },
    strings: { id: 'strings', name: 'strings', output: 'master', insertEffects: [fx] }
  };
  const node = () => ({ connect: (to) => to, gain: { value: 1 } });
  const buses = await new RenderEngine()._createOfflineBuses({ createGain: node, currentTime: 0 }, Object.fromEntries(order.map((id) => [id, all[id]])), node());
  expect([...buses.get('key').output.listeners]).toEqual([fx.id]);
});

it('gives an EQ made for a render the input for its key, and tells it a key is chosen before it starts', () => {
  const made = [];
  vi.stubGlobal('AudioWorkletNode', class {
    constructor(context, name, options) { Object.assign(this, { name, options, numberOfInputs: options.numberOfInputs, port: { postMessage() {} }, parameters: new Map() }); made.push(this); }
    connect() {}
    disconnect() {}
  });
  const context = { createGain: () => ({ connect() {}, disconnect() {}, gain: { value: 1 } }), currentTime: 0, sampleRate: 48000 };
  new WorkletEffect(context, 'multiband-eq', 'multiband-eq-processor-v2', 'EQ', {}, listeners.equaliser.settings);
  new WorkletEffect(context, 'multiband-eq', 'multiband-eq-processor-v2', 'EQ', {}, { bands: [] });
  new WorkletEffect(context, 'clipper', 'clipper-processor', 'Clipper', {}, {});
  expect(made.map((n) => [n.numberOfInputs, n.options.processorOptions.keyed])).toEqual([[2, true], [2, false], [1, undefined]]);
  vi.unstubAllGlobals();
});
