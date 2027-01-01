/**
 * Ramps that can be interrupted at any moment.
 *
 * A Web Audio ramp starts at the previous event, whenever that was. cancelAndHoldAtTime
 * only leaves an event behind while a ramp is running; on a flat stretch (a held note in
 * its sustain) it leaves none, so the next ramp starts back at the end of the decay and
 * the value jumps. holdParam puts the missing event in place.
 *
 * A note can be cut before a release that is already planned (a choked drum, a stolen voice).
 * That release is then dropped, so the flat stretch before it has to be remembered too.
 *
 * A note that ends where the next one cuts it is held twice at one moment. Holding again would take the first
 * hold away, and the value would drop to nothing at once: a click. So the first one stays.
 */
const heldAt = new WeakMap(); // AudioParam -> when a running ramp was last held
const SAME = 0.00002; // seconds, less than a sample
const lastRamp = new WeakMap(); // AudioParam -> { value, end, before? }, before: { value, since, until }

/** Several AudioParams that move as one. The first of them says where they stand. */
export function together(params) {
  const all = { get value() { return params[0].value; } };
  for (const name of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime']) {
    if (typeof params[0][name] === 'function') all[name] = (...how) => { for (const param of params) param[name](...how); return all; };
  }
  return all;
}

/** Ramp from the previous event to `value` at `end`, and remember where it lands. */
export function rampParam(param, value, end, exponential = false) {
  if (exponential) param.exponentialRampToValueAtTime(value, end);
  else param.linearRampToValueAtTime(value, end);
  lastRamp.set(param, { value, end, before: lastRamp.get(param)?.before });
}

/** Drop everything that was planned or remembered: this value from now on. */
export function resetParam(param, value, now) {
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
  lastRamp.delete(param);
  heldAt.delete(param);
}

/** Freeze the value it has at `time`; the next ramp starts there. `now` is the context time. */
export function holdParam(param, time, now) {
  const last = lastRamp.get(param);
  const before = last?.before;
  const flat = !last || last.end <= time ? { value: last?.value, since: last?.end ?? -Infinity }
    : before && before.since <= time && time < before.until ? before
      : null; // a ramp is running
  // Once a ramp has landed the current value is the held one, edits included
  const settled = flat && now < flat.since ? flat.value : param.value;
  const held = heldAt.get(param);
  if (!flat && Math.abs(time - held) < SAME) {
    param.cancelScheduledValues(Math.max(time, held) + SAME / 2); // only what was planned after it
  } else if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(time);
    if (flat) heldAt.delete(param);
    else heldAt.set(param, time);
    if (flat) param.setValueAtTime(settled, time);
  } else {
    param.cancelScheduledValues(time);
    param.setValueAtTime(settled, time);
  }
  if (last && flat) last.before = { value: settled, since: flat.since, until: time };
}
