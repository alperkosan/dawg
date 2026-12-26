import { describe, expect, it, vi } from 'vitest';
import { SynthMasterFX } from '@/lib/audio/synth/SynthMasterFX';
import { getCachedNoiseBuffer } from '@/lib/audio/synth/WavetableBank';

const RATE = 48000;
const buffer = (channels, length) => { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { numberOfChannels: channels, length, getChannelData: (c) => data[c] }; };

/** A context whose nodes remember where they lead. */
function wired() {
  const nodes = new Set(), node = (kind) => () => {
    const params = {}, made = { kind, to: new Set(), start() {}, stop() {}, connect(next) { this.to.add(next); return next; }, disconnect(next) { if (next) this.to.delete(next); else this.to.clear(); } };
    const one = new Proxy(made, { get: (t, name) => (name in t ? t[name] : typeof name === 'string' && name !== 'then' && name !== 'buffer' ? (params[name] ||= { value: 0, setValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; } }) : undefined) });
    nodes.add(one);
    return one;
  };
  const context = { currentTime: 0, sampleRate: RATE, createBuffer: buffer };
  for (const kind of ['Gain', 'BiquadFilter', 'WaveShaper', 'Delay', 'StereoPanner', 'Oscillator', 'Convolver', 'DynamicsCompressor']) context[`create${kind}`] = node(kind);
  return { context, nodes };
}
/** The nodes sound can come back to. */
function loopOf(nodes) {
  const reach = (from) => { const seen = new Set(), way = [...from.to]; while (way.length) { const next = way.pop(); if (seen.has(next) || !nodes.has(next)) continue; seen.add(next); way.push(...next.to); } return seen; };
  return new Set([...nodes].filter((node) => reach(node).has(node)));
}

describe('a synth sounds the same every time', () => {
  // Where sound leaves a loop in two places, the browser decides by chance which of them is one block late
  it('lets its echo out of the loop in one place, also after the tails were cut', () => {
    const { context, nodes } = wired(), fx = new SynthMasterFX(context);
    fx.update({ delay: { wet: 0.3, time: 0.2, timeRight: 0.3, feedback: 0.4 } });
    const check = () => {
      const loop = loopOf(nodes), out = [...loop].filter((node) => [...node.to].some((next) => nodes.has(next) && !loop.has(next)));
      expect(loop.size).toBeGreaterThan(3);
      expect(out).toEqual([fx.delayL]);
      expect(loop.has(fx.delayR)).toBe(false);
      expect([fx.delayR, fx.delayBack].map((node) => node.delayTime.value)).toEqual([0.3, 0.3]);
      expect([fx.delayToR, fx.delayFbL, fx.delayFbR].map((node) => node.gain.value)).toEqual([0.4, 0.4, 0.4]);
    };
    check();
    fx.flushTails();
    check();
    fx.update({ delay: { wet: 0 } });
    expect(loopOf(nodes).size).toBe(0);
    expect(fx.delayL.to.size + fx.delayBack.to.size + fx.delayToR.to.size).toBe(0);
  });

  it('hisses the same in every context, evenly and differently on both sides', () => {
    const chance = vi.spyOn(Math, 'random');
    for (const type of ['white', 'pink']) {
      const [a, b] = [0, 1].map(() => getCachedNoiseBuffer({ sampleRate: RATE, createBuffer: buffer }, type)), [left, right] = [a.getChannelData(0), a.getChannelData(1)];
      expect(b.getChannelData(0)).toEqual(left);
      expect(b.getChannelData(1)).toEqual(right);
      const mean = (x) => x.reduce((t, v) => t + v, 0) / x.length, power = (x) => mean(x.map((v) => v * v));
      expect(Math.abs(mean(left))).toBeLessThan(0.02);
      expect(Math.abs(mean(left.map((v, i) => v * right[i])))).toBeLessThan(0.15 * power(left));
      if (type === 'white') expect(power(left)).toBeCloseTo(1 / 3, 2);
    }
    expect(chance).not.toHaveBeenCalled();
    chance.mockRestore();
  });
});
