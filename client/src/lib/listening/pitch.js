/** Notes and frequencies. A note is its MIDI number and may lie between two keys. */
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteOf = (hz) => 69 + 12 * Math.log2(hz / 440);
export const hzOf = (note) => 440 * 2 ** ((note - 69) / 12);
export const nameOf = (note) => `${NAMES[((Math.round(note) % 12) + 12) % 12]}${Math.floor(Math.round(note) / 12) - 1}`;
/** "G3", or "G3 +12" when it is off by that many cents. */
export const spell = (note, from = 5) => {
  const cents = Math.round(100 * (note - Math.round(note)));
  return Math.abs(cents) >= from ? `${nameOf(note)} ${cents > 0 ? '+' : ''}${cents}` : nameOf(note);
};
/** @returns {number | null} the note of a name like "F#2", "Bb1" or of a number of hertz like "196" */
export function readNote(text) {
  const found = /^([a-g])([#b]?)(-?\d)$/i.exec(String(text).trim());
  if (found) return NAMES.indexOf(found[1].toUpperCase()) + { '': 0, '#': 1, b: -1 }[found[2].toLowerCase()] + 12 * (Number(found[3]) + 1);
  const hz = Number.parseFloat(text);
  return hz > 0 ? noteOf(hz) : null;
}
