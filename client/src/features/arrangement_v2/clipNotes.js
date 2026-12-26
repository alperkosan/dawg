const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function toMidi(pitch) {
  if (typeof pitch === 'number') return Math.round(pitch);
  const [, name, sharp, octave] = /^([A-G])([#b]?)(-?\d+)$/.exec(String(pitch ?? '')) || [];
  if (!name) return 60;
  return (Number(octave) + 1) * 12 + NOTE[name] + (sharp === '#' ? 1 : sharp === 'b' ? -1 : 0);
}

/** How long a note shows, in beats. The step length comes first: a step rings on, but shows as one step. */
export function shownBeats(note) {
  const steps = note.visualLength ?? note.length;
  if (steps > 0) return steps / 4;
  const [, value] = /^(\d+)n/.exec(String(note.duration ?? '')) || [];
  return value ? 4 / Number(value) : 0.25;
}

const STEP_PITCHES = new Set([60, 72]);
const known = new WeakMap();

/**
 * What a pattern's clip draws. A melody lies by pitch. Drums all sit on the same pitch, so each gets a
 * line of its own, in the order of the channel rack; otherwise kick, clap and hat fall onto one row.
 * @returns {{melody: object[], drums: object[], lanes: number}} times and lengths in beats; `lane` 0 is the top one
 */
export function clipNotes(pattern, instruments = []) {
  if (!pattern?.data) return { melody: [], drums: [], lanes: 0 };
  const cached = known.get(pattern);
  if (cached?.instruments === instruments) return cached.shown;

  const order = new Map(instruments.map((inst, i) => [inst.id, i]));
  const kits = new Set(instruments.filter((inst) => inst.pads).map((inst) => inst.id));
  const channels = Object.entries(pattern.data)
    .map(([id, notes]) => [id, (Array.isArray(notes) ? notes : []).filter((note) => note && !note.isMuted)])
    .filter(([, notes]) => notes.length)
    .sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));

  const melody = [];
  const drums = [];
  let lanes = 0;
  for (const [id, notes] of channels) {
    const shown = notes.map((note) => {
      const raw = typeof note.velocity === 'number' ? note.velocity : 100;
      return {
        note: toMidi(note.pitch),
        time: (note.startTime ?? note.time ?? 0) / 4,
        duration: shownBeats(note),
        velocity: raw <= 1 ? raw : raw / 127
      };
    });
    const onSteps = shown.every((note) => STEP_PITCHES.has(note.note));
    if (!kits.has(id) && !onSteps) {
      melody.push(...shown);
      continue;
    }
    const rows = kits.has(id) ? [...new Set(shown.map((note) => note.note))].sort((a, b) => b - a) : null;
    for (const note of shown) drums.push({ ...note, lane: lanes + (rows ? rows.indexOf(note.note) : 0) });
    lanes += rows ? rows.length : 1;
  }
  const shown = { melody, drums, lanes };
  known.set(pattern, { instruments, shown });
  return shown;
}
