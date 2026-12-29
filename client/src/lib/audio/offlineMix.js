/**
 * Web Audio does not specify the order in which it sums the connections to
 * an input. Adding three floats in another order changes the last bits, and
 * putting those through drive and filters can change thousands of PCM samples.
 * A pair has only one sum. Keep native fan-in during playback.
 */
const offline = (node) => typeof node?.context?.startRendering === 'function';

// Static groups (oscillators): just N - 2 extra unity gains, no extra node
// at all for a single source or a pair. The gains inherit their channel count.
export function mixSignals(sources, target) {
  if (!offline(target) || sources.length <= 2) {
    for (const source of sources) source?.connect(target);
    return;
  }
  const group = sources.filter(Boolean);
  const middle = Math.ceil(group.length / 2);
  for (const half of [group.slice(0, middle), group.slice(middle)]) {
    if (!half.length) continue;
    if (half.length === 1) half[0].connect(target);
    else {
      const sum = target.context.createGain();
      sum.connect(target);
      mixSignals(half, sum);
    }
  }
}

const mixes = new WeakMap();

// For inputs that grow during the render (voices, clips, sends), reserve one
// leaf at a time. The left subtrees hold 1, 2, 4, ... sources. Never disconnect
// a running signal to grow the tree. Both depth and pending stack are O(log N).
export function mixInput(target) {
  if (!offline(target)) return target;
  let mix = mixes.get(target);
  if (!mix) {
    mix = { tail: target, depth: 0, pending: [], free: [] };
    mixes.set(target, mix);
    return target;
  }
  if (mix.free.length) return mix.free.pop();
  if (!mix.pending.length) {
    const tail = target.context.createGain();
    tail.connect(mix.tail);
    mix.tail = tail;
    mix.pending.push({ node: tail, depth: mix.depth++ });
  }
  let { node, depth } = mix.pending.pop();
  while (depth > 0) {
    const sum = target.context.createGain();
    sum.connect(node);
    node = sum;
    mix.pending.push({ node, depth: --depth });
  }
  return node;
}

// A finished synth voice was explicitly disconnected at a render pause.
// Reuse its leaf so a long song costs only the maximum concurrent voices.
export function releaseMixInput(target, input) {
  if (input) mixes.get(target)?.free.push(input);
}

const lanes = new WeakMap();

// A one-shot has a known end. Successive non-overlapping hits can share a
// leaf even when scheduled ahead. Don't depend on the order of "ended" events
// on the main thread, or assume the length of a loop or a changing pitch.
export function timedMixInput(target, start, end) {
  if (!offline(target) || !Number.isFinite(end)) return mixInput(target);
  let slots = lanes.get(target);
  if (!slots) lanes.set(target, slots = []);
  let slot = slots.find((entry) => entry.end <= start);
  if (!slot) {
    slot = { input: mixInput(target) };
    slots.push(slot);
  }
  slot.end = end + 128 / target.context.sampleRate;
  return slot.input;
}

/** Repeatable but independent noise for each insert, including copies of the same effect. */
export function renderSeed(type, insert) {
  let seed = 2166136261;
  for (const c of [type].concat(insert ?? []).join('/')) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  return seed >>> 0;
}
