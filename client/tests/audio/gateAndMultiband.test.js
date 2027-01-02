import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { checkProject } from '../../scripts/studio/check.mjs';
import { NAMES, cutRange, cutsOf } from '@/components/plugins/multiband/cuts';
import { gatePresets } from '@/config/presets/gatePresets';
import { multibandPresets } from '@/config/presets/multibandPresets';
import { pluginRegistry } from '@/config/pluginConfig';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';

const made = {};
beforeAll(async () => {
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('AudioWorkletProcessor', class { constructor() { this.port = { sent: [], postMessage(m) { this.sent.push(m); } }; } });
  vi.stubGlobal('registerProcessor', (name, cls) => { made[name] = cls; });
  await import('../../public/worklets/effects/gate-processor.js');
  await import('../../public/worklets/effects/multiband-processor.js');
});
afterAll(() => vi.unstubAllGlobals());

it.each(['Gate', 'Multiband'])('knows every dial of the %s by one name, one range and one start everywhere', (type) => {
  const { parameters, processorName } = effectRegistry.getEffect(type), { defaultSettings } = pluginRegistry[type];
  const plain = ({ name, defaultValue, minValue, maxValue }) => ({ name, defaultValue, minValue, maxValue });
  expect(made[processorName].parameterDescriptors.map(plain)).toEqual(parameters.map(plain));
  for (const { name, defaultValue } of parameters) expect(defaultSettings[name], name).toBe(defaultValue);
  expect(Object.keys(defaultSettings).filter((key) => key !== 'scSourceId')).toHaveLength(parameters.length);
});

it('has presets whose every setting exists and is within reach', () => {
  const effects = new Map(['Gate', 'Multiband'].map((type) => [type, effectRegistry.getEffect(type).parameters]));
  for (const [type, presets] of [['Gate', gatePresets], ['Multiband', multibandPresets]]) for (const { name, settings } of presets) {
    for (const key of Object.keys(settings)) expect(effects.get(type).some((p) => p.name === key), `${name}: ${key}`).toBe(true);
    expect(checkProject({ mixer: { tracks: [{ name, insertEffects: [{ type, settings }] }] } }, effects).filter((line) => /outside/.test(line))).toEqual([]);
  }
  expect(new Set([...gatePresets, ...multibandPresets].map(({ id }) => id)).size).toBe(gatePresets.length + multibandPresets.length);
});

it('tells the mixer how late it is: as much as the gate looks ahead, and not at all', () => {
  expect(EffectFactory.getLatencySamples('Gate', { lookahead: 5 }, 48000)).toBe(240);
  expect(EffectFactory.getLatencySamples('Gate', {}, 44100)).toBe(88);
  expect(EffectFactory.getLatencySamples('Multiband', {}, 48000)).toBe(0);
});

const values = (type, settings = {}) => Object.fromEntries(Object.entries({ ...pluginRegistry[type].defaultSettings, ...settings }).filter(([key]) => key !== 'scSourceId').map(([key, value]) => [key, [value]]));
const block = (value) => [new Float32Array(128).fill(value), new Float32Array(128).fill(value)];
const play = (node, inputs, settings, blocks = 60) => { let out; for (let i = 0; i < blocks; i++) { out = block(0); node.process(inputs(i), [out], settings); } return out; };

it('hears the key it was made with from the first block, and its own sound once that channel is gone', () => {
  const Node = made['gate-processor'], settings = values('Gate', { threshold: -30 }), alone = () => [block(0.5), []];
  const node = new Node({ processorOptions: { keyed: true } });
  expect(play(node, alone, settings)[0][127]).toBe(0);
  expect(play(node, () => [block(0.5), block(0.5)], settings)[0][127]).toBeCloseTo(0.5, 6);
  node.port.onmessage({ data: { type: 'sidechain', connected: false } });
  expect(play(node, alone, settings)[0][127]).toBeCloseTo(0.5, 6);
});

it('reports for the picture what each part had and lost', () => {
  const node = new made['multiband-processor']();
  play(node, (i) => [[0, 1].map(() => Float32Array.from({ length: 128 }, (_, n) => 0.5 * Math.sin((2 * Math.PI * 60 * (i * 128 + n)) / 48000)))], values('Multiband'), 400);
  const { bands } = node.port.sent.at(-1);
  expect(bands).toHaveLength(3);
  expect(bands[0].level).toBeGreaterThan(0.45);
  expect(bands[0].taken).toBeGreaterThan(7);
  expect(bands[2].taken).toBe(0);
});

it('keeps the cuts in order and apart, in the window as in the sound', () => {
  const v = { count: 4, cut1: 500, cut2: 400, cut3: 9000 };
  expect(cutsOf(v)).toEqual([500, 750, 9000]);
  expect(cutRange(v, 1)).toEqual([750, 6000]);
  expect(cutRange({ ...v, count: 2 }, 0)).toEqual([30, 16000]);
  for (const [count, names] of Object.entries(NAMES)) expect(names).toHaveLength(Number(count));
});
