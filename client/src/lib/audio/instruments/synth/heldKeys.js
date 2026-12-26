/** Keys held on a mono voice, in the order they were pressed: Map(note -> { velocity, extendedParams }). */
export function pressKey(keys, note, key) {
  keys.delete(note);
  keys.set(note, key);
}

/** Let go of a key. Returns [note, key] the voice goes back to when that was the one sounding, else null. */
export function liftKey(keys, note) {
  const sounding = [...keys.keys()].at(-1) === note;
  keys.delete(note);
  return (sounding && [...keys].at(-1)) || null;
}
