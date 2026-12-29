import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader';
import { DRUM_KITS, padRecordings } from '@/config/drumKits';
import { readPatch } from '@/lib/audio/synth/synthPatch';

const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
let sources;
const node = () => ({ gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(), offset: param(), connect: (to) => to, disconnect() {}, start() {}, stop() {} });
const makeContext = () => ({
  currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node, createConstantSource: node,
  createBufferSource: () => { const s = { ...node(), start(t) { this.from = t; }, stop(t) { this.until = t; } }; sources.push(s); return s; },
});
const buffersOf = (samples) => new Map(samples.map((s) => [s.url, { name: s.url, duration: 2, sampleRate: 48000, numberOfChannels: 2 }]));
async function open(id, change = (pads) => pads) {
  const pads = change(DRUM_KITS.find((k) => k.id === id).pads.map((p) => ({ ...p })));
  const multiSamples = padRecordings(pads);
  const kit = new MultiSampleInstrument({ id: Math.random(), name: id, type: 'sample', multiSamples, pads, oneShot: true, cutItself: false }, makeContext(), buffersOf(multiSamples));
  await kit.initialize();
  return kit;
}
const drums = () => sources.map((s) => s.buffer.name.match(/kits\/[^/]+\/(.+)_v/)[1].replace('_mix', ''));
const only = (note, change) => (pads) => pads.map((p) => (p.note === note ? { ...p, ...change } : p));

beforeEach(() => { sources = []; vi.useFakeTimers(); vi.spyOn(console, 'log').mockImplementation(() => {}); });

describe('a drum kit in one instrument', () => {
  it('plays another drum on every pad, at its own pitch, and nothing between the pads', async () => {
    const kit = await open('boom-bap');
    [36, 38, 42, 43, 60, 49].forEach((note, t) => kit.noteOn(note, 100, t));
    expect(drums()).toEqual(['Kick', 'Snare', 'Hat', 'Crash']);
    sources.forEach((s) => expect(s.playbackRate.value).toBe(1));
  });

  it.each(DRUM_KITS)('$name closes the open hat in either scheduling order and leaves the kick alone', async ({ id }) => {
    const kit = await open(id);
    kit.noteOn(46, 100, 0); kit.noteOn(36, 100, 0); kit.noteOn(42, 100, 0.5);
    expect(sources[0].until).toBeCloseTo(0.53, 1);
    expect(sources[1].until).toBeGreaterThanOrEqual(2);
    sources = [];
    const other = await open(id);
    [0.9, 0.5].forEach((t) => other.noteOn(42, 100, t));
    other.noteOn(46, 100, 0);
    expect(sources[2].until).toBeCloseTo(0.53, 1);
  });

  it.each([
    ['trap', 41, 24, '808'],
    ['drill', 41, 24, 'Dive'],
    ['phonk', 45, 72, 'Bell'],
    ['jerk', 41, 24, 'Pure'],
    ['plugg', 36, 24, 'Round'],
    ['terror-plugg', 36, 24, 'Shred'],
    ['krush-club', 41, 24, 'Jump'],
    ['warehouse-uk', 41, 24, 'Steel'],
    ['bruxaria', 41, 24, 'Burst'],
  ])('%s plays its tuned pad one note at a time', async (id, pad, root, sound) => {
    const kit = await open(id);
    [[pad, 0], [root, 0.5], [root + 3, 1]].forEach(([note, t]) => kit.noteOn(note, 100, t));
    expect(drums()).toEqual([sound, sound, sound]);
    [1, 1, 2 ** (3 / 12)].forEach((rate, i) => expect(sources[i].playbackRate.value).toBeCloseTo(rate, 5));
    expect(sources[0].until).toBeCloseTo(0.53, 1);
    expect(sources[1].until).toBeCloseTo(1.03, 1);
  });

  it('follows the settings of the pad: mute, tune and decay', async () => {
    const kit = await open('house', (pads) => only(38, { muted: true })(only(39, { pitch: 12, decay: 100 })(pads)));
    kit.noteOn(38, 100, 0); kit.noteOn(39, 100, 0); kit.noteOn(36, 100, 0);
    expect(drums()).toEqual(['Clap', 'Kick']);
    expect(sources[0].playbackRate.value).toBe(2);
    expect(sources[0].until).toBeLessThan(0.7);
    kit.updateParameters({ pads: only(38, { muted: false })(kit.data.pads) });
    kit.noteOn(38, 100, 1);
    expect(drums().at(-1)).toBe('Snare');
  });

  it('takes a drum from another kit, and is silent on stop', async () => {
    const kit = await open('house');
    const clap = DRUM_KITS.find((k) => k.id === 'trap').pads.find((p) => p.name === 'Clap');
    const pads = [...kit.data.pads, { ...clap, note: 50 }];
    vi.spyOn(SampleLoader, 'preloadInstrument').mockImplementation(async ({ multiSamples }) => buffersOf(multiSamples));
    kit.updateParameters({ pads, multiSamples: padRecordings(pads) });
    await vi.waitFor(() => { kit.noteOn(50, 100, 0); expect(sources).toHaveLength(1); });
    expect(sources[0].buffer.name).toContain('kits/trap/Clap');
    kit.noteOff(null, 0.5);
    expect(sources[0].until).toBeLessThan(0.6);
    expect(kit.hits).toEqual([]);
  });

  it('gives one drum a way out of its own, with everything that is done to the kit', async () => {
    const wires = new Map(), kit = await open('boom-bap'), into = (from) => wires.get(from) || wires.set(from, new Set()).get(from);
    kit.voicePool.voices.forEach((voice) => { voice.gainNode.connect = (to) => { into(voice).add(to); return to; }; voice.gainNode.disconnect = (to) => into(voice).delete(to); });
    expect(kit.apart(99)).toBeNull();
    const out = kit.apart(36);
    expect(kit.apart(36)).toBe(out);
    const { gain } = kit.alone.get(36), led = () => kit.voicePool.voices.filter((voice) => into(voice).has(gain)).length;
    [36, 38, 42].forEach((note) => kit.noteOn(note, 100, 0));
    expect(led()).toBe(1);
    kit.updateParameters({ gain: 0.5, filterCutoff: 900 });
    expect(gain.gain.value).toBeCloseTo(0.4, 6);
    kit.voicePool.voices.forEach((voice) => kit._lead(voice, { note: 38 })); // the same voices play the snare next
    expect(led()).toBe(0);
  });

  it('lets every take of an accent have its turn, in the same order each time', async () => {
    const accents = async () => {
      sources = [];
      const kit = await open('boom-bap');
      for (let i = 0; i < 32; i++) kit.noteOn(42, i % 4 ? 70 : 110, i / 4);
      return sources.map((s) => s.buffer.name.match(/_v(\d_\d)/)[1]);
    };
    const takes = await accents();
    expect(takes.filter((_, i) => i % 4 === 0)).toEqual(['4_1', '4_2', '4_3', '4_4', '4_1', '4_2', '4_3', '4_4']);
    expect(takes.filter((_, i) => i % 4)).toEqual(Array.from({ length: 24 }, (_, i) => `2_${i % 4 + 1}`));
    expect(await accents()).toEqual(takes);
  });

  it('is kept whole in a project', () => {
    const { pads } = DRUM_KITS[0];
    expect(readPatch('sample', { pads, multiSamples: [1] }).pads).toEqual(pads);
  });
});
