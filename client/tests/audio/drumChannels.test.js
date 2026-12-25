import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { pickPatch } from '@/lib/audio/synth/synthPatch';

const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
let sources;
const node = () => ({ gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(), offset: param(), connect: (to) => to, disconnect() {}, start() {}, stop() {} });
const makeContext = () => ({
  currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node, createConstantSource: node,
  createBufferSource: () => { const s = { ...node(), start(t) { this.from = t; }, stop(t) { this.until = t; } }; sources.push(s); return s; },
});

const layer = (name, min, max, takes) => Array.from({ length: takes }, (_, i) => ({ url: `${name}${i}`, note: 'C4', midiNote: 60, velocityRange: { min, max }, roundRobinIndex: i }));
async function channel(context, multiSamples, data = {}, seconds = 2) {
  const buffers = new Map(multiSamples.map((s) => [s.url, { name: s.url, duration: seconds, sampleRate: 48000, numberOfChannels: 2 }]));
  const instrument = new MultiSampleInstrument({ id: Math.random(), name: 'x', type: 'sample', multiSamples, oneShot: true, ...data }, context, buffers);
  await instrument.initialize();
  return instrument;
}
const played = () => sources.map((s) => s.buffer.name);

beforeEach(() => { sources = []; vi.useFakeTimers(); vi.spyOn(console, 'log').mockImplementation(() => {}); });

describe('a drum channel', () => {
  const snare = [...layer('soft', 0, 63, 3), ...layer('hard', 64, 127, 3)];

  it('answers a hard hit with a hard recording, and never twice in a row with the same take', async () => {
    const drum = await channel(makeContext(), snare);
    [0, 1, 2, 3].forEach((t) => drum.noteOn(60, 120, t));
    [4, 5, 6, 7].forEach((t) => drum.noteOn(60, 30, t));
    expect(played().slice(0, 4).every((n) => n.startsWith('hard'))).toBe(true);
    expect(played().slice(4).every((n) => n.startsWith('soft'))).toBe(true);
    played().forEach((name, i, all) => { if (i) expect(name).not.toBe(all[i - 1]); });
  });

  it('takes turns without velocity layers too', async () => {
    const drum = await channel(makeContext(), layer('a', 0, 127, 2).map(({ velocityRange, ...s }) => s)); // eslint-disable-line no-unused-vars
    [0, 1, 2].forEach((t) => drum.noteOn(60, 100, t));
    expect(played()).toEqual(['a0', 'a1', 'a0']);
  });

  it('rings out after its note ends, and falls silent when playback stops', async () => {
    const drum = await channel(makeContext(), snare);
    drum.noteOn(60, 100, 0);
    drum.noteOff(60, 0.1);
    expect(sources[0].until).toBeGreaterThanOrEqual(2);
    drum.noteOff(null, 0.5);
    expect(sources[0].until).toBeLessThan(0.6);
  });

  it('keeps its settings in a saved project', () => {
    expect(pickPatch('sample', { oneShot: true, chokeGroup: 'kit-1' })).toEqual({ oneShot: true, chokeGroup: 'kit-1' });
  });
});

describe('a choke group', () => {
  const hats = async (context, group = 'hats') => ({
    open: await channel(context, layer('open', 0, 127, 1), { chokeGroup: group }),
    closed: await channel(context, layer('closed', 0, 127, 1), { chokeGroup: group }),
    pedal: await channel(context, layer('pedal', 0, 127, 1), { chokeGroup: group }),
  });
  const openEnds = () => sources.find((s) => s.buffer.name === 'open0').until;

  it('ends the open hat where the closed one sounds', async () => {
    const { open, closed } = await hats(makeContext());
    open.noteOn(60, 100, 0);
    closed.noteOn(60, 100, 0.5);
    expect(openEnds()).toBeCloseTo(0.53, 1);
  });

  it('gives the same result when an export schedules the channels one after the other', async () => {
    const { open, closed, pedal } = await hats(makeContext());
    [0.8, 1.5].forEach((t) => closed.noteOn(60, 100, t));
    open.noteOn(60, 100, 0);
    expect(openEnds()).toBeCloseTo(0.83, 1);
    pedal.noteOn(60, 100, 0.4); // written last, sounds first
    expect(openEnds()).toBeCloseTo(0.43, 1);
  });

  it('leaves other kits and other renders alone', async () => {
    const live = await hats(makeContext()); const other = await hats(makeContext());
    const context = makeContext(); const kitA = await hats(context, 'a'); const kitB = await hats(context, 'b');
    live.open.noteOn(60, 100, 0); other.closed.noteOn(60, 100, 0.5);
    expect(openEnds()).toBeGreaterThanOrEqual(2);
    sources = [];
    kitA.open.noteOn(60, 100, 0); kitB.closed.noteOn(60, 100, 0.5);
    expect(openEnds()).toBeGreaterThanOrEqual(2);
  });
});
