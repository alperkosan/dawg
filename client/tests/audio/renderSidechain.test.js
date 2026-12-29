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

it.each([['before', ['key', 'strings']], ['after', ['strings', 'key']]])('keeps a sidechain key that comes %s its compressor', async (_, order) => {
  const all = {
    key: { id: 'key', name: 'key', output: 'master', insertEffects: [] },
    strings: { id: 'strings', name: 'strings', output: 'master', insertEffects: [{ id: 'duck', type: 'Compressor', settings: { scEnable: 1, scSourceId: 'key' } }] }
  };
  const node = () => ({ connect: (to) => to, gain: { value: 1 } });
  const buses = await new RenderEngine()._createOfflineBuses({ createGain: node, currentTime: 0 }, Object.fromEntries(order.map((id) => [id, all[id]])), node());
  expect([...buses.get('key').output.listeners]).toEqual(['duck']);
});
