import { beforeAll, expect, it, vi } from 'vitest';
import { stepsOf, tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';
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
  const node = new processors.bugu({ processorOptions: { bugu: { clock: { ...first, start: 0, end: null, later } } } });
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
