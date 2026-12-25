/**
 * How loud the studio plays in the room. Everything the user hears leaves through here: the mix,
 * previews, the metronome. Meters, measurements and exports sit before it and never change.
 */
const FADE_S = 0.012;

let level = 1;
const outputs = new Map(); // context -> its last gain before the speakers
const listeners = new Set();

/** Connect here instead of to `context.destination`. */
export function speakers(context) {
  let output = outputs.get(context);
  if (!output) {
    output = context.createGain();
    output.gain.value = level;
    output.connect(context.destination);
    outputs.set(context, output);
  }
  return output;
}

/** @param {number} percent 0-100; squared, so that half way sounds about half as loud */
export function setListeningVolume(percent) {
  level = (Math.max(0, Math.min(100, percent)) / 100) ** 2;
  for (const [context, { gain }] of outputs) {
    if (context.state === 'closed') {
      outputs.delete(context);
      continue;
    }
    gain.cancelScheduledValues(context.currentTime);
    gain.setTargetAtTime(level, context.currentTime, FADE_S);
  }
  listeners.forEach((listener) => listener(level));
}

/** For players outside Web Audio. Tells the present level at once, then every change. */
export function onListeningLevel(listener) {
  listeners.add(listener);
  listener(level);
  return () => listeners.delete(listener);
}
