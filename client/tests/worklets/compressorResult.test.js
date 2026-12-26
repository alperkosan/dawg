// @vitest-environment node
import { expect, it } from 'vitest';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { listen, solve, tail } from '../../public/worklets/result/solve.js';
import { Processor, render } from '../../public/worklets/result/offline.js';
import { lufs, peak, power, setRate } from '../../public/worklets/result/measure.js';
import { InputTap } from '../../public/worklets/result/tap.js';
import { material } from './compressorMaterial';

const span = a => Math.max(...a) - Math.min(...a);
const settings = { wet: 1, mix: 100, stereoLink: 100, makeup: 1, scFilterType: 1 };
const levels = [0, -12];
const tempos = [82, 90, 120, 146, 174];
setRate(44100);

it('resumes the shipped Worker on release with stereo input', async () => {
  const url = new URL('../../public/worklets/result/compressor.worker.js', import.meta.url);
  const bridge = `
    import { parentPort } from 'node:worker_threads';
    globalThis.postMessage = data => parentPort.postMessage(data);
    await import('${url.href}');
    parentPort.on('message', data => globalThis.onmessage({ data }));`;
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bridge)));
  const request = async job => {
    worker.postMessage({ settings, ...job });
    return (await once(worker, 'message'))[0];
  };
  try {
    const { drums, keys } = material(82);
    const audio = { bpm: 82, rate: 44100, channels: [drums, drums.map((x, i) => 0.95 * x + 0.05 * keys[i])] };
    const initial = await request({ audio, action: 'auto' });
    const goal = { ...initial.goal, lift: 4 };
    const times = [];
    for (const kind of ['clean', 'punch', 'soft', 'bite', 'breathe']) {
      await request({ goal, kind, action: 'preview' });
      const start = performance.now();
      const final = await request({ goal, kind, action: 'keep' });
      times.push(Math.round(performance.now() - start));
      const replay = await request({ action: 'read', settings: final.params, gesture: { goal, kind } });
      expect(replay.level).toBeCloseTo(final.level, 5);
      expect(replay.peaks).toEqual(final.peaks);
    }
    console.log('Release to Worker reply in ms', times);
  } finally {
    await worker.terminate();
  }
}, 20000);

// Re-render only the ordinary parameters. No post-gain, event labels or trial code.
it.each(tempos)('fits drums, bass, keys and a full loop at %i BPM', bpm => {
  const clips = material(bpm);
  for (const db of levels) {
    const source = key => listen({ bpm, channels: [clips[key].map(v => v * 10 ** (db / 20))] });
    const drums = source('drums'), bass = source('bass');
    const hit = drums.a.hits[drums.fit.hit], others = drums.a.main.filter(v => v !== hit);
    const fit = solve(drums, settings);
    expect(fit.params.makeup).toBe(1);
    const [out] = render(drums.audio, fit.params);
    expect(hit.kind).toBe('snare');
    expect(Math.round(hit.t * bpm / 15)).toBe(28);
    const cut = hit.peakDb - peak(out, hit);
    const rest = Math.max(...others.map(v => Math.abs(peak(out, v) - v.peakDb)));
    expect(Math.abs(cut - 4)).toBeLessThan(0.5);
    expect(rest).toBeLessThanOrEqual(0.5);

    const even = solve(bass, settings, { ...bass.fit, drop: span(bass.a.hits.map(v => v.peakDb)) - 0.5 });
    const [notes] = render(bass.audio, even.params);
    const spread = span(bass.a.hits.map(v => power(notes, v, 0.03, 0.35)));
    expect(bass.a.hits).toHaveLength(6);
    expect(spread).toBeLessThanOrEqual(2);
    expect(Math.abs(lufs(notes) - bass.a.lufs)).toBeLessThanOrEqual(2);

    const { after, time } = drums.fit;
    const fill = solve(drums, settings, { ...drums.fit, hit: after, drop: 0, lift: 4 });
    const [full] = render(drums.audio, fill.params);
    const held = drums.a.hits[after];
    const lift = tail(full, held, time) - tail(drums.x, held, time);
    // Ghost notes rise with the gaps they sit in. The hits of the beat stay.
    const peaks = Math.max(...drums.a.main.filter(v => v.peakDb > drums.a.topDb - 12).map(v => Math.abs(peak(full, v) - v.peakDb)));
    expect(Math.abs(lift - 4)).toBeLessThan(0.5);
    expect(peaks).toBeLessThanOrEqual(0.5);
    expect(fill.level).toBeGreaterThan(-0.5);
    // Pulling up must never fade the sound, whatever plays.
    for (const key of ['bass', 'keys', 'loop']) {
      const clip = source(key);
      const up = solve(clip, settings, { ...clip.fit, drop: 0, lift: 4 });
      expect(up.lift, key).toBeGreaterThan(key === 'keys' ? 0.5 : 3);
      expect(up.level, key).toBeGreaterThan(0);
      expect(up.drop, key).toBeGreaterThan(-1);
    }

    const pulls = ['keys', 'loop'].map(key => {
      const clip = source(key);
      const solved = solve(clip, settings, { ...clip.fit, drop: 3 });
      const [processed] = render(clip.audio, solved.params);
      const v = clip.a.hits[clip.fit.hit];
      const reduction = v.peakDb - peak(processed, v);
      expect(Math.abs(reduction - 3)).toBeLessThan(0.5);
      return reduction;
    });
    const both = solve(drums, settings, { ...drums.fit, lift: 4 });
    expect(Math.abs(both.drop - 4)).toBeLessThan(0.5);
    expect(Math.abs(both.lift - 4)).toBeLessThan(0.5);
    console.log(bpm, db, [cut, rest, spread, even.level, lift, peaks, ...pulls, both.drop, both.lift].map(x => x.toFixed(2)).join(' '));
  }
}, 20000);

// Exercise the real audition message, including the existing delayed dry path.
function monitor(input, settings, message) {
  const processor = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map(d => [d.name, [settings[d.name] ?? d.defaultValue]]));
  processor.port.onmessage({ data: { type: 'audition', ...message } });
  const x = new Float32Array(128), y = new Float32Array(128), out = new Float32Array(input.length);
  for (let at = -276 * 128; at < input.length; at += 128) {
    for (let i = 0; i < x.length; i++) x[i] = input[(input.length + at + i) % input.length];
    processor.process([[x], []], [[y]], params);
    if (at >= 0) out.set(y.subarray(0, Math.min(128, out.length - at)), at);
  }
  return out;
}

it.each(tempos)('measures Before and five characters against the same input at %i BPM', bpm => {
  const { drums } = material(bpm);
  for (const db of levels) {
    const clip = listen({ channels: [drums.map(x => x * 10 ** (db / 20))], bpm });
    const base = solve(clip, settings);
    const variants = ['clean', 'punch', 'soft', 'bite', 'breathe'].map(kind => solve(clip, settings, clip.fit, kind));
    expect(new Set(variants.map(v => v.params.compressorModel)).size).toBe(3);
    for (const v of variants) {
      const loudness = lufs(monitor(clip.x, base.params, { params: v.params, gain: 10 ** ((base.level - v.level) / 20) }));
      expect(Math.abs(loudness - clip.a.lufs - base.level)).toBeLessThan(0.5);
    }
    const before = lufs(monitor(clip.x, base.params, { before: true, gain: 10 ** (base.level / 20) }));
    expect(Math.abs(before - clip.a.lufs - base.level)).toBeLessThan(0.5);
  }
}, 15000);

it('batches stereo input and sidechain within the tap budget', () => {
  const channels = [new Float32Array(128).fill(0.5), new Float32Array(128).fill(0.25)];
  const port = { postMessage(m, transfer) { this.message = structuredClone(m, { transfer }); } };
  const tap = new InputTap(port);
  const times = [];
  for (let run = 0; run < 5; run++) {
    const start = performance.now();
    for (let i = 0; i < 16000; i++) tap.push(channels, channels, i * 128);
    times.push((performance.now() - start) / 16);
  }
  const median = times.sort((a, b) => a - b)[2];
  console.log('Input tap, microseconds per block', median);
  expect(median).toBeLessThan(5);
  expect(port.message.frame).toBe((16000 - 16) * 128);
  expect(port.message.data[0]).toBe(0.5);
  expect(port.message.data[6144]).toBe(0.25);
});

it('glides the boost when its amount changes and leaves a settled one alone', () => {
  const turn = (depth) => {
    const node = new Processor(), out = new Float32Array(44032);
    for (let at = 0; at < out.length; at += 128) {
      const input = Float32Array.from({ length: 128 }, (_, i) => 0.2 * Math.sin((at + i) * 2 * Math.PI * 55 / 44100));
      const own = { ...settings, threshold: -6, ratio: 1, knee: 0, attack: 0.0007, release: 0.16, scFilterType: 0, upwardRatio: 10, upwardDepth: depth(at) };
      const params = Object.fromEntries(Processor.parameterDescriptors.map(d => [d.name, [own[d.name] ?? d.defaultValue]]));
      const y = new Float32Array(128);
      node.process([[input], []], [[y]], params);
      out.set(y, at);
    }
    let edge = 0;
    for (let i = 4000; i < out.length; i++) edge = Math.max(edge, Math.abs(out[i] - 2 * out[i - 1] + out[i - 2]));
    return edge;
  };
  const steady = turn(() => 0.6);
  expect(turn(at => (at > 15000 && at < 30000 ? 0.6 : 0))).toBeLessThan(2 * steady);
});
