import { expect, it } from 'vitest';
import { mixInput, mixSignals, releaseMixInput, renderSeed, timedMixInput } from '@/lib/audio/offlineMix';
import { fakeContext } from './fakeAudio';

// Visit the graph with the browser free to reverse the order of every sum.
function graph() {
  const context = fakeContext();
  context.startRendering = () => {};
  const gain = context.createGain;
  context.createGain = () => Object.assign(gain(), { context });
  const target = context.createGain();
  function evaluate(reverse) {
    const inputs = new Map();
    for (const node of context.made) for (const to of node.outputs) {
      if (!inputs.has(to)) inputs.set(to, []);
      inputs.get(to).push(node);
    }
    let maxDepth = 0, maxInputs = 0;
    const sum = (node, depth) => {
      maxDepth = Math.max(maxDepth, depth);
      const group = inputs.get(node) || [];
      maxInputs = Math.max(maxInputs, group.length);
      if (reverse) group.reverse();
      return group.reduce((level, source) => Math.fround(level + sum(source, depth + 1)), node.value ?? 0);
    };
    return { value: sum(target, 0), maxDepth, maxInputs };
  }
  return { target, context, evaluate };
}

it('keeps the direct connections in a live context', () => {
  const { context, target } = graph();
  delete context.startRendering;
  const sources = Array.from({ length: 7 }, context.createGain);
  mixSignals(sources, target);
  expect(sources.every((node) => node.outputs.has(target))).toBe(true);
  expect(mixInput(target)).toBe(target);
  expect(context.made).toHaveLength(8);
});

it.each([1, 2, 3, 4, 5, 7, 63, 1025])('sums all %i inputs once, in pairs with bounded depth', (count) => {
  for (const dynamic of [false, true]) {
    const { context, target, evaluate } = graph();
    const sources = Array.from({ length: count }, (_, i) => Object.assign(context.createGain(), { value: Math.fround([0.6, -0.6, 0.0001][i % 3]) }));
    if (dynamic) sources.forEach((source) => source.connect(mixInput(target)));
    else mixSignals(sources, target);
    const result = evaluate(false);
    expect(evaluate(true)).toEqual(result);
    expect(result.value).toBeCloseTo(sources.reduce((s, node) => s + node.value, 0), 4);
    expect(result.maxDepth).toBeLessThanOrEqual(1 + 2 * Math.ceil(Math.log2(count)));
    expect(result.maxInputs).toBeLessThanOrEqual(2);
    if (!dynamic) expect(context.made.length - count - 1).toBe(Math.max(0, count - 2));
  }
});

it('reuses only disconnected voice inputs, and bounds the tree for long one-shot runs', () => {
  const { context, target } = graph();
  const slots = Array.from({ length: 32 }, () => mixInput(target));
  const nodes = context.made.length;
  for (let pass = 0; pass < 10; pass++) {
    slots.forEach((node) => releaseMixInput(target, node));
    slots.forEach(() => mixInput(target));
  }
  expect(context.made).toHaveLength(nodes);
  const kit = context.createGain();
  for (let i = 0; i < 10000; i++) timedMixInput(kit, i * 0.125, i * 0.125 + 0.55);
  expect(context.made.length - nodes).toBeLessThan(12);
});

it('keeps separate streams for separate insert IDs and repeats the same one on export', () => {
  const first = renderSeed('limiter', ['drums', 'fx']);
  expect(renderSeed('limiter', ['drums', 'fx'])).toBe(first);
  expect(renderSeed('limiter', ['drums', 'other'])).not.toBe(first);
  expect(renderSeed('limiter', ['bus', 'fx'])).not.toBe(first);
});
