/**
 * How loud and where the studio plays in the room. Everything the user hears leaves through here:
 * the mix, previews, the metronome. Meters, measurements and exports sit before it and never change.
 */
const FADE_S = 0.012;

let level = 1;
let sinkId = ''; // '' means system default audio output device
const outputs = new Map(); // context -> its last gain before the speakers
const listeners = new Set();
const sinkListeners = new Set();

const normalizeSinkId = (id) => (!id || id === 'default' ? '' : String(id));

/** True when the browser can route Web Audio (or media elements) to a chosen output device. */
export function supportsOutputDevice() {
  return (
    (typeof AudioContext !== 'undefined' && typeof AudioContext.prototype?.setSinkId === 'function')
    || (typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype?.setSinkId === 'function')
  );
}

async function applySinkToContext(context, targetId) {
  if (!context || context.state === 'closed' || typeof context.setSinkId !== 'function') return;
  if (context.sinkId === targetId) return;
  await context.setSinkId(targetId);
}

/** Connect here instead of to `context.destination`. */
export function speakers(context) {
  let output = outputs.get(context);
  if (!output) {
    output = context.createGain();
    output.gain.value = level;
    output.connect(context.destination);
    outputs.set(context, output);
    if (sinkId) {
      applySinkToContext(context, sinkId).catch(() => {});
    }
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

/** Currently chosen output device id ('' = system default). */
export function getOutputDevice() {
  return sinkId;
}

/**
 * Route all active studio AudioContexts and registered media players to the given output device.
 * Pass '' or 'default' to follow the system default output.
 * @param {string} deviceId
 * @param {AudioContext|null} [extraContext] optional studio context not yet connected via speakers()
 */
export async function setOutputDevice(deviceId, extraContext = null) {
  const next = normalizeSinkId(deviceId);
  const targets = new Set();
  for (const [context] of outputs) {
    if (context.state === 'closed') {
      outputs.delete(context);
      continue;
    }
    targets.add(context);
  }
  if (extraContext && extraContext.state !== 'closed') targets.add(extraContext);

  const errors = [];
  await Promise.all(
    [...targets].map(async (context) => {
      try {
        await applySinkToContext(context, next);
      } catch (err) {
        errors.push(err);
      }
    })
  );

  if (errors.length && errors.length === targets.size) {
    throw errors[0];
  }

  sinkId = next;
  sinkListeners.forEach((listener) => listener(sinkId));
  return sinkId;
}

/** For players outside Web Audio (e.g. MediaPlayer). Tells the current device at once, then every change. */
export function onOutputDevice(listener) {
  sinkListeners.add(listener);
  listener(sinkId);
  return () => sinkListeners.delete(listener);
}
