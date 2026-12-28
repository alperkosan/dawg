import { describe, it, expect, beforeAll } from 'vitest';
import { countOf, feedbackFor, tailOf } from '../../public/worklets/delay/rules.js';

let Delay;
beforeAll(async () => {
  globalThis.sampleRate = 44100;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Delay = cls; };
  await import('../../public/worklets/effects/modern-delay-processor.js');
});

/** Level of each echo in dB, for a quiet 100 ms tone repeated every 200 ms */
const echoes = (delayModel, feedback, count) => {
  const node = new Delay({});
  const settings = { timeLeft: 0.2, timeRight: 0.2, feedbackLeft: feedback, feedbackRight: feedback, wet: 1, delayModel };
  const parameters = Object.fromEntries(Delay.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const sums = new Array(count + 1).fill(0);
  for (let at = 0; at < 44100 * 0.2 * (count + 1); at += 128) {
    const tone = Float32Array.from({ length: 128 }, (_, i) => (at + i < 4410 ? 0.1 * Math.sin((2 * Math.PI * 500 * (at + i)) / 44100) : 0));
    const out = [new Float32Array(128), new Float32Array(128)];
    node.process([[tone, tone]], [out], parameters);
    out[0].forEach((x, i) => { const k = Math.floor((at + i) / 8820); if (k <= count) sums[k] += x * x; });
  }
  return sums.slice(1).map((s) => 10 * Math.log10(s / 4410 + 1e-20));
};

describe('ModernDelay echoes', () => {
  it.each([['digital', 0], ['tape', 1], ['analog', 2], ['BBD', 3]])('%s: fade by the feedback setting', (_name, model) => {
    for (const feedback of [0.4, 0.8]) {
      const level = echoes(model, feedback, 5);
      expect((level[4] - level[0]) / 4).toBeCloseTo(20 * Math.log10(feedback), 0);
    }
  });
});

const rate = 44100, step = 4410;
function play(settings, input, { messages = [], atBlock, length = rate } = {}) {
  globalThis.currentFrame = 0;
  const node = new Delay({}), out = new Float32Array(length);
  const params = Object.fromEntries(Delay.parameterDescriptors.map((p) => [p.name, Float32Array.of(settings[p.name] ?? p.defaultValue)]));
  const tell = (data) => node.port.onmessage({ data });
  messages.forEach(tell);
  for (let at = 0; at < length; at += 128) {
    globalThis.currentFrame = at;
    atBlock?.(at, tell, params);
    const block = input.subarray(at, at + 128), side = out.subarray(at, at + 128);
    node.process([block.length ? [block] : []], [[side, new Float32Array(side.length)]], params);
  }
  return out;
}
const clean = { engine: 1, direct: 0, timeLeft: 0.1, wet: 1, filterFreq: 20000, feedbackLeft: 0 };
const clock = (beats = 0, time = 0, end = null) => ({ type: 'clock', clock: { bpm: 120, beats, time, start: 0, end } });
const notes = (...beats) => ({ type: 'notes', turns: beats.map((beat, i) => ({ beat, open: !(i % 2) })) });
const tone = Float32Array.from({ length: rate }, (_, i) => 0.1 * Math.sin(2 * Math.PI * 100 * i / rate));

describe('monitoring a Delay', () => {
  it.each([0, 1])('matches the dry input and returns to the uninterrupted tail on engine %i', (engine) => {
    const settings = { ...clean, engine, feedbackLeft: 0.6 };
    const normal = play(settings, tone);
    const compared = play(settings, tone, { atBlock(at, tell) {
      if (at === 1280) tell({ type: 'before', on: true, gain: 0.8 });
      if (at === 12800) tell({ type: 'before', on: false });
    } });
    expect(compared.subarray(1800, 12800).every((v, i) => Math.abs(v - tone[1800 + i] * 0.8) < 1e-7)).toBe(true);
    expect(compared.subarray(13300).every((v, i) => Object.is(v, normal[13300 + i]))).toBe(true);
  });
});

describe('the second Delay', () => {
  it('keeps the attack sample and level for every percent and sends only the echo when direct is off', () => {
    const input = new Float32Array(256);
    input[157] = 0.25;
    for (let i = 0; i <= 100; i++) {
      const wet = i / 100;
      for (const direct of [0, 1]) {
        const y = play({ ...clean, wet, direct }, input, { length: step + 256 });
        expect(y.findIndex((x) => x !== 0)).toBe(direct ? 157 : wet ? step + 157 : -1);
        expect(y[157]).toBe(direct * input[157]);
        expect(y[step + 157]).toBeCloseTo(wet * input[157], 7);
      }
    }
  });

  it('leaves the original untouched while the echo level moves between its extremes', () => {
    const y = play({ ...clean, direct: 1 }, tone, {
      length: step, atBlock(at, _, params) { params.wet[0] = (at / 128) % 2; },
    });
    expect(y.every((x, i) => x === tone[i])).toBe(true);
  });

  it('keeps the ducking meter continuous across a loop outside its 16-sample grid', () => {
    const sync = (time) => ({ type: 'sync', beats: 0, time });
    const settings = { ...clean, duck: 0.3 };
    const input = tone.map((v, i) => (i % 22050 < 3300 ? v : v * 0.05));
    const file = play(settings, input, { messages: [sync(0)] });
    const live = play(settings, input, { messages: [sync(0)], atBlock(at, tell) {
      if (at === 22272) tell(sync(0.5));
    } });
    expect(live.every((v, i) => v === file[i])).toBe(true);
  });

  it.each([0, 1])('keeps the first engine sample-identical without engine, timing %i', (timing) => {
    const settings = { ...clean, timing, engine: 0, delayModel: 1, feedbackLeft: 0.6, timeRight: 0.05 };
    const a = play({ ...settings, engine: undefined }, tone);
    const b = play({ ...settings, direct: 1, lowCut: 600, duck: 1 }, tone, { messages: [clock(), notes(1)] });
    expect(a.some((x) => x !== 0)).toBe(true);
    expect(a.every((x, i) => Object.is(x, b[i]))).toBe(true);
  });

  it('leaves the dry note untouched, follows one time and lets feedback ring on after the gate closes', () => {
    const x = new Float32Array(128);
    x[0] = 0.25;
    const y = play({ ...clean, direct: 1, wet: 0.5, feedbackLeft: 0.5, timeRight: 1 }, x, { messages: [clock(), notes(0, 0.1)] });
    expect(y[0]).toBe(0.25);
    expect(y[step]).toBe(0.125);
    expect(y[step * 3]).toBe(0.03125);
    expect(y[step * 9]).toBe(0.125 / 256);
  });

  it('cuts lows on entry and ducks the echo, leaving the number of repeats alone', () => {
    const power = (s) => play({ ...clean, ...s }, tone).reduce((sum, x) => sum + x * x, 0);
    expect(power({ lowCut: 500 })).toBeLessThan(0.003 * power({}));
    expect(power({ duck: 1 })).toBeLessThan(0.05 * power({}));
    for (const count of [1, 2, 5, 10]) expect(countOf({ wet: 0.35, feedbackLeft: feedbackFor(count, 0.35) })).toBe(count);
  });

  it('resets the choice at a silent loop locator and cancels pending turns on stop', () => {
    const input = new Float32Array(rate).fill(1), y = play(clean, input, { messages: [clock(0, 0, 1), notes(0.5)],
      atBlock: (at, tell) => { if (at === 32768) tell({ type: 'clock', clock: null }); } });
    expect([0, 11025, 22050, 33075, 35000].map((i) => y[step + i])).toEqual([0, 1, 0, 1, 1]);
    expect(y[step + 11024]).toBeLessThan(1);
    expect(y[step + 22049]).toBeGreaterThan(0);
  });

  it('lands on the announced sample and passes short notes between two longer ones', () => {
    const input = new Float32Array(rate).fill(1), at = 12345;
    const y = play(clean, input, { messages: [clock(), notes(0, 1, 3, 3.002)],
      atBlock: (frame, tell) => { if (frame === 10240) tell(clock(2, at / rate)); } });
    expect([at - 200, at, at + 22050, at + 22094].map((i) => y[step + i])).toEqual([1, 0, 1, 0]);
  });

  it('starts in the middle, jumps and wakes up on the right side of a note', () => {
    const input = new Float32Array(rate * 9);
    input[0] = input[1280] = input[rate * 8] = 1;
    const y = play(clean, input, { messages: [clock(1.5), notes(1, 2, 16)],
      atBlock: (at, tell) => { if (at === 1280) tell(clock(0.5, at / rate)); }, length: input.length });
    expect([y[step], y[step + 1280], y[step + rate * 8]]).toEqual([1, 0, 1]);
  });

  it.each([0, 1, 3, 4])('model %i follows song time across different block boundaries', (delayModel) => {
    const playAt = (lead) => {
      const input = new Float32Array(rate + lead);
      input.set(tone, lead);
      const settings = { ...clean, delayModel, lowCut: 150, feedbackLeft: 0.5, duck: 0.7, tempoSync: 1, noteDivision: 1 };
      return play(settings, input, {
        length: rate + lead, messages: [{ type: 'sync', beats: 0, time: lead / rate }, clock(0, lead / rate), notes(0, 0.6)],
        atBlock: (at, _, params) => {
          params.bpm = Float32Array.from({ length: 128 }, (__, i) => (at + i < lead + 13230 ? 120 : 100));
        },
      }).subarray(lead);
    };
    const file = playAt(0), live = playAt(941);
    expect(file.some((v) => Math.abs(v) > 0.001)).toBe(true);
    expect(file.every((v, i) => Math.abs(v - live[i]) < 1e-6)).toBe(true);
  });

  it('fits every repeat above the file trim and bounds feedback even at one', () => {
    const input = new Float32Array(128);
    input[0] = 0.75;
    const settings = { ...clean, feedbackLeft: 0.5 }, tail = Math.round(tailOf(settings, 120) * rate);
    const y = play(settings, input, { length: rate * 2 });
    expect(y[step * 12]).toBeGreaterThan(0.00025);
    expect(y.subarray(tail).every((v) => v < 0.00025)).toBe(true);
    expect(play({ ...clean, feedbackLeft: 1 }, input)[step * 4]).toBeCloseTo(0.75 * 0.97 ** 3, 6);
  });
});
