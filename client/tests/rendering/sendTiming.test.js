import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectKeys, mixerTiming, routeLatency } from '@/lib/audio/mixerRoutes';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { LatencyCompensator } from '@/lib/core/utils/LatencyCompensator';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { fakeContext } from '../audio/fakeAudio.js';

const RATE = 48000, late = (n) => ({ id: `l${n}`, type: 'Late', settings: { n } });
beforeEach(() => { vi.spyOn(EffectFactory, 'getLatencySamples').mockImplementation((type, settings) => (type === 'Late' ? settings.n : 0)); });
afterEach(() => vi.restoreAllMocks());
const track = (effects = [], { output = 'master', sends = [] } = {}) => ({ insertEffects: effects, output, sends: sends.map(([busId, preFader = false]) => ({ busId, level: 0.5, preFader })) });
const mix = (tracks) => Object.fromEntries(Object.entries({ master: { insertEffects: [late(500)], output: null }, ...tracks }).map(([id, t]) => [id, { id, ...t }]));

/** Every way from the input of a channel to the ear, in samples: all of them have to take the same time. */
function ways(tracks, id, timing = mixerTiming(tracks, RATE)) {
  if (id === 'master') return [500];
  const { insertEffects, output, sends = [] } = tracks[id], chain = insertEffects.reduce((n, fx) => n + (fx.bypass ? 0 : fx.settings.n), 0);
  const on = (bus, n) => ways(tracks, bus, timing).map((rest) => rest + n);
  return [
    ...on(output || 'master', chain + (timing.waits.get(id) || 0)),
    ...sends.flatMap(({ busId, preFader }) => on(busId, (preFader ? 0 : chain) + (timing.sendWaits.get(id)?.get(busId) || 0))),
  ];
}
const meets = (tracks, id, samples) => {
  expect(new Set(ways(tracks, id))).toEqual(new Set([samples]));
  expect(routeLatency(id, tracks, RATE)).toBe(samples);
  expect(routeLatency(id, tracks, RATE, false)).toBe(samples - 500);
};

describe('a sound that takes several ways arrives once', () => {
  it('parallel compression: the dry sound waits for the bus', () => {
    const tracks = mix({ drums: track([late(64)], { sends: [['crush']] }), crush: track([late(131)]) });
    meets(tracks, 'drums', 64 + 131 + 500);
    expect(mixerTiming(tracks, RATE).waits.get('drums')).toBe(131);
  });

  it('a group with a limiter: the send to the reverb waits for the group', () => {
    const tracks = mix({ vox: track([], { output: 'group', sends: [['hall']] }), group: track([late(131)]), hall: track() });
    meets(tracks, 'vox', 131 + 500);
    expect(mixerTiming(tracks, RATE).sendWaits.get('vox').get('hall')).toBe(131);
    expect(mixerTiming(tracks, RATE).waits.size).toBe(0);
  });

  it('a send before the fader does not pass the effects of the channel: it waits for them, or they for it', () => {
    meets(mix({ vox: track([late(90)], { sends: [['hall', true]] }), hall: track() }), 'vox', 90 + 500);
    meets(mix({ vox: track([late(90)], { sends: [['hall', true]] }), hall: track([late(300)]) }), 'vox', 300 + 500);
  });

  it('through buses that send on, in any order', () => {
    const tracks = mix({ a: track([late(7)], { output: 'g', sends: [['x'], ['y', true]] }), g: track([late(40)], { sends: [['y']] }), x: track([late(200)], { output: 'g' }), y: track([late(131)]) });
    meets(tracks, 'a', 7 + 200 + 40 + 131 + 500);
    meets(Object.fromEntries(Object.entries(tracks).reverse()), 'a', 7 + 200 + 40 + 131 + 500);
  });

  it('an effect that is off delays nothing, and a mixer without late effects waits for nothing', () => {
    const tracks = mix({ a: track([], { sends: [['b']] }), b: track([{ ...late(131), bypass: true }]) }), { waits, sendWaits } = mixerTiming(tracks, RATE);
    expect([waits.size, sendWaits.size]).toEqual([0, 0]);
  });

  it('a circle of an old project does not hang', () => {
    expect(() => mixerTiming(mix({ a: track([late(5)], { output: 'b' }), b: track([late(6)], { sends: [['a']] }) }), RATE)).not.toThrow();
  });
});

describe('in the running mixer', () => {
  const node = (x) => x.outputs.values().next().value;
  it('the waits stand in the ways, follow a change, and leave with the send', () => {
    const context = Object.assign(fakeContext(1), { sampleRate: RATE, createAnalyser: () => fakeContext().createGain() });
    const made = (id) => new MixerInsert(context, id), master = made('master'), vox = made('vox'), group = made('group'), hall = made('hall');
    const inserts = new Map([['master', master], ['vox', vox], ['group', group], ['hall', hall]]);
    vox.connectToBusExclusive(group.input, 'group');
    vox.addSend('hall', hall.input, 0.5, false);
    for (const bus of [group, hall]) bus.connectToMaster(master.input);
    group.addEffect('limit', context.createGain(), { n: 480 }, false, 'Late');
    const adc = new LatencyCompensator(context, inserts), engine = { instruments: new Map(), instrumentToInsert: new Map() }, project = { clips: [], tracks: [], audio: [], instruments: [], routeOf: () => 'master' };
    adc.refresh(engine, project);
    const delay = node(vox.sends.get('hall').gain);
    expect(delay.delayTime.value).toBeCloseTo(0.01, 9);
    expect(node(delay)).toBe(hall.input);
    // The limiter moves to the hall: now the way through the group waits
    group.removeEffect('limit');
    hall.addEffect('limit', context.createGain(), { n: 480 }, false, 'Late');
    adc.refresh(engine, project);
    expect([delay.delayTime.value, vox.waiting]).toEqual([0, 0.01]);
    // A new send is seen as well
    group.addSend('hall', hall.input, 0.5, false);
    expect(adc.refresh(engine, project)).toBe(true);
    vox.removeSend('hall');
    expect(delay.outputs.size).toBe(0);
  });

  it('nothing is put in where nothing waits', () => {
    const context = Object.assign(fakeContext(1), { createAnalyser: () => fakeContext().createGain() }), vox = new MixerInsert(context, 'vox'), hall = new MixerInsert(context, 'hall');
    vox.connectToMaster(context.createGain());
    vox.addSend('hall', hall.input, 0.5, false);
    connectKeys(new Map([['vox', vox], ['hall', hall]]), mixerTiming(new Map([['vox', vox], ['hall', hall]]), RATE), RATE);
    expect(node(vox.sends.get('hall').gain)).toBe(hall.input);
    expect(vox.wait).toBeUndefined();
  });
});
