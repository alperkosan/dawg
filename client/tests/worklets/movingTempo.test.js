import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TempoMap, stepsOf, tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';
import { automationPlan, positionOf } from '@/lib/automation/songAutomation';

const RATE = 48000, BLOCK = 128;
const processors = {};
const target = tempoTarget(120);
const map = tempoMapOf(automationPlan([{
  id: 't', type: 'automation', startTime: 0, duration: 32, target, points: [{ time: 0, value: positionOf(target, 100) }, { time: 32, value: positionOf(target, 200) }]
}]), 120);

beforeAll(async () => {
  Object.assign(globalThis, { sampleRate: RATE, currentTime: 0, currentFrame: 0 });
  globalThis.AudioWorkletProcessor = class { port = { postMessage: vi.fn() }; };
  globalThis.registerProcessor = (name, cls) => { processors[name.replace('-processor', '')] = cls; };
  for (const name of ['rhythm-fx', 'halftime', 'bugu']) await import(`../../public/worklets/effects/${name}-processor.js`);
});

const steps = () => stepsOf(map, 0, 32).map(({ beat, seconds, bpm }) => ({ beats: beat, time: seconds, bpm }));

/** The effect as an export has it (`live` false), or with every sixteenth told a little ahead. */
function follow(name, settings, visit, live) {
  const [first, ...later] = steps();
  const node = new processors[name]({ processorOptions: { settings, sync: { beats: 0, time: 0, ...(!live && { later }) } } });
  const params = Object.fromEntries(processors[name].parameterDescriptors.map((d) => [d.name, [Math.fround(settings[d.name] ?? d.defaultValue)]]));
  let at = 0;
  const all = [first, ...later], x = new Float32Array(BLOCK).fill(0.2);
  for (let frame = 0; frame < map.secondsAt(32) * RATE - BLOCK; frame += BLOCK) {
    Object.assign(globalThis, { currentFrame: frame, currentTime: frame / RATE });
    while (all[at + 1]?.time <= frame / RATE) at++;
    params.bpm[0] = Math.fround(all[at].bpm);
    if (live) while (later.length && later[0].time < frame / RATE + 0.08) node.port.onmessage({ data: { type: 'sync', then: true, ...later.shift() } });
    node.process([[x, x]], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], params);
    visit(node, map.beatAt((frame + BLOCK) / RATE));
  }
}

it.each([false, true])('a rhythm gate stays on the sixteenths of a song that gets faster (live: %s)', (live) => {
  let worst = 0;
  follow('rhythm-fx', { tempoSync: 1, noteDivision: 0.25 }, (node, beat) => {
    const heard = (node.index + node.pos / (((60 / map.bpmAt(beat)) * RATE) / 4)) / 4;
    worst = Math.max(worst, Math.abs(heard - beat));
  }, live);
  expect(worst).toBeLessThan(0.01);
});

it.each([false, true])('half time turns with the bars of a song that gets faster (live: %s)', (live) => {
  let worst = 0;
  follow('halftime', { tempoSync: 1, cycle: 4 }, (node, beat) => {
    const heard = 4 * (node.c / node.speed.length), off = Math.abs(heard - (beat % 4));
    if (beat > 0.5) worst = Math.max(worst, Math.min(off, 4 - off));
  }, live);
  expect(worst).toBeLessThan(0.03);
});

it('Buğu knows every beat of a song that gets faster, and nothing adds up', () => {
  const [first, ...later] = steps();
  const node = new processors.bugu({ processorOptions: { bugu: { tempo: map, clock: { ...first, start: 0, end: null, later } } } });
  const strokes = Array.from({ length: 32 }, (_, beat) => ({ beat })), heard = [], away = [];
  node.leaveBreaths = () => away.push(globalThis.currentTime);
  for (let frame = 0; frame < map.secondsAt(31.9) * RATE; frame += BLOCK) {
    Object.assign(globalThis, { currentFrame: frame, currentTime: frame / RATE });
    node.process([[new Float32Array(BLOCK), new Float32Array(BLOCK)]], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], { wet: [1] });
    node.each(strokes, frame, frame + BLOCK, ({ beat }, at) => heard.push([beat, at]));
  }
  expect(heard.map(([beat]) => beat)).toEqual(strokes.map(({ beat }) => beat));
  heard.forEach(([beat, at]) => expect(Math.abs(at / RATE - map.secondsAt(beat))).toBeLessThan(0.0005));
  expect(away).toEqual([]);
});

describe('the breath of Buğu in a song that moves its tempo', () => {
  const jumps = new TempoMap(100, Array.from({ length: 8 }, (_, i) => ({ beat: 4 * i, bpm: i % 2 ? 200 : 100 }))), between = new TempoMap(100, Array.from({ length: 8 }, (_, i) => ({ beat: 2.3 + 4 * i, bpm: i % 2 ? 90 : 190 }))), BEATS = 0.75;
  const phrases = Array.from({ length: 15 }, (_, i) => ({ beat: 2.5 + 2 * i, id: `p${i}` }));
  const frames = (map, beat) => Math.round(map.secondsBetween(beat - BEATS, beat) * RATE);

  /** Plays 31 beats; `told`: the clock comes every sixteenth, as in the studio: a little late and a little uneven. */
  function play(map, told, over = {}, visit = () => {}) {
    const [first, ...later] = stepsOf(map, 0, 32).map(({ beat, seconds, bpm }) => ({ beats: beat, time: seconds, bpm })), at = { start: 0, end: null };
    const recipe = { colour: {}, motion: {}, trace: {}, breath: { beats: BEATS, level: -5 } };
    const swells = phrases.map(({ beat, id }) => [id, { data: [new Float32Array(frames(map, beat)), new Float32Array(frames(map, beat))], note: 0.1, tail: 0.1 }]);
    Object.assign(globalThis, { currentFrame: 0, currentTime: 0 });
    const node = new processors.bugu({ processorOptions: { bugu: {
      ready: true, sound: { key: 'k', id: 'x', family: 'x', recipe }, levels: { input: 1, side: 1, gains: [0.3, 1, 0, 0, 0.8, 1] }, swells, tempo: map,
      score: { strokes: [], chords: [], breaths: phrases, wiped: [] }, clock: { ...first, ...at, ...(!told && { later }) }, ...over,
    } } });
    const heard = [], { voices } = node.slots.find((slot) => slot.on), x = new Float32Array(BLOCK).fill(over.input ?? 0.05);
    voices.push = (voice) => { heard.push(voice); return Array.prototype.push.call(voices, voice); };
    for (let frame = 0; frame < map.secondsAt(31) * RATE; frame += BLOCK) {
      Object.assign(globalThis, { currentFrame: frame, currentTime: frame / RATE });
      if (told) while (later[0]?.time + 0.015 <= frame / RATE) { const next = later.shift(); node.receive({ type: 'clock', clock: { ...next, ...at, moves: true, time: next.time + ((next.beats * 4) % 3 - 1) * 2e-4 } }); }
      const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      node.process([[x, x]], [out], { wet: [1] });
      visit(out[0], frame);
    }
    return { node, heard };
  }

  it.each([['rises', map, false], ['rises', map, true], ['jumps', jumps, false], ['jumps', jumps, true], ['jumps within a sixteenth', between, false], ['jumps within a sixteenth', between, true]])('ends on its note where the tempo %s, once for every phrase (live: %3$s)', (_, song, told) => {
    const { node, heard } = play(song, told);
    expect(heard.map((v) => v.id)).toEqual(phrases.map((p) => p.id));
    heard.forEach((v, i) => expect(Math.abs((v.end - node.latency) / RATE - song.secondsAt(phrases[i].beat))).toBeLessThan(told ? 0.0008 : 0.0001));
  });

  it('comes round with a loop', () => {
    const node = play(jumps, false).node, found = [];
    node.clock = { beats: 6, frame: 0, perBeat: (RATE * 60) / 200, start: 2, end: 8 };
    node.each(phrases, 0, 6 * RATE, ({ beat }, at) => found.push([beat, at / RATE]));
    // From 6 to 8 at 200, then 2 to 4 at 100 and 4 to 8 at 200, over and over
    const first = [[6.5, 0.15], [2.5, 0.6 + 0.3], [4.5, 0.6 + 1.2 + 0.15], [6.5, 0.6 + 1.2 + 0.75], [2.5, 0.6 + 2.4 + 0.3], [4.5, 0.6 + 2.4 + 1.2 + 0.15], [6.5, 0.6 + 2.4 + 1.2 + 0.75], [2.5, 0.6 + 4.8 + 0.3]];
    expect(found.map(([beat]) => beat)).toEqual(first.map(([beat]) => beat));
    found.forEach(([, at], i) => expect(at).toBeCloseTo(first[i][1], 3));
  });

  it('tells an engine that comes in later where the song is', () => {
    const { node } = play(map, true), told = [];
    node.slots.forEach((slot) => { slot.chain.sync = (beats, time, seconds) => told.push([beats, time, seconds]); });
    node.enter({ slot: node.slots[0], sound: node.slots[0].sound });
    const [[beats, time, seconds]] = told;
    expect(seconds).toBeCloseTo(map.secondsAt(beats), 9);
    expect(map.beatAt(seconds + globalThis.currentTime - time)).toBeCloseTo(map.beatAt(globalThis.currentTime), 2);
  });

  it('lets the air go on without a break', () => {
    const air = [0, 1].map(() => Float32Array.from({ length: 8 * RATE }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 100 * i) / RATE)));
    let last = 0, before = 0, breaks = 0;
    play(map, true, { airs: { x: air }, swells: [], input: 1e-4, levels: { input: 1, side: 1, gains: [0, 0, 0, 0, 0, 1] } }, (out, frame) => {
      if (frame > 5 * RATE && Math.abs(out[0] - 2 * last + before) > 0.002) breaks++;
      last = out[BLOCK - 1];
      before = out[BLOCK - 2];
    });
    expect(breaks).toBe(0);
  });
});
