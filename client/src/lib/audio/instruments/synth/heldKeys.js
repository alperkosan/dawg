/**
 * Keys held on a mono voice, in the order they were pressed: Map(note -> { velocity, extendedParams, times }).
 * `times`: a note may begin before an earlier one of the same pitch has ended, and each of them sends its own end.
 */
export function pressKey(keys, note, key) {
  const times = (keys.get(note)?.times ?? 0) + 1;
  keys.delete(note);
  keys.set(note, { ...key, times });
}

/** Let go of a key. Returns [note, key] the voice goes back to when that was the one sounding, else null. */
export function liftKey(keys, note) {
  const key = keys.get(note);
  if (key?.times > 1) {
    key.times--;
    return null;
  }
  const sounding = [...keys.keys()].at(-1) === note;
  keys.delete(note);
  const back = (sounding && [...keys].at(-1)) || null;
  if (back) back[1].times--; // the voice goes back by playing it again, which presses it once more
  return back;
}
