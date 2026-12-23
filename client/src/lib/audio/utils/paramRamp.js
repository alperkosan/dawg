/**
 * Ramps that can be interrupted at any moment.
 *
 * A Web Audio ramp starts at the previous event, whenever that was. cancelAndHoldAtTime
 * only leaves an event behind while a ramp is running; on a flat stretch (a held note in
 * its sustain) it leaves none, so the next ramp starts back at the end of the decay and
 * the value jumps. holdParam puts the missing event in place.
 */
const lastRamp = new WeakMap(); // AudioParam -> { value, end }

/** Ramp from the previous event to `value` at `end`, and remember where it lands. */
export function rampParam(param, value, end, exponential = false) {
  if (exponential) param.exponentialRampToValueAtTime(value, end);
  else param.linearRampToValueAtTime(value, end);
  lastRamp.set(param, { value, end });
}

/** Freeze the value it has at `time`; the next ramp starts there. `now` is the context time. */
export function holdParam(param, time, now) {
  const last = lastRamp.get(param);
  // Once the last ramp has landed the current value is the held one, edits included
  const settled = last && now < last.end ? last.value : param.value;
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(time);
    if (!last || last.end <= time) param.setValueAtTime(settled, time);
  } else {
    param.cancelScheduledValues(time);
    param.setValueAtTime(last?.end <= time ? settled : param.value, time);
  }
}
