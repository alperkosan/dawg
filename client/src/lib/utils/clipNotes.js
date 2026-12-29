/** Arrangement time is in beats, note positions and the saved pattern period are in steps. */
export function* noteStarts(step, period, offset, span) {
  if (!(period > 0) || !Number.isFinite(span + offset + step)) return;
  const first = Math.max(0, Math.ceil((offset - step) / period));
  for (let rep = first; rep * period < span + offset; rep++) {
    const local = rep * period + step - offset;
    if (local >= span) break;
    if (local >= 0) yield local;
  }
}

/** Numbers count steps. Older notes can carry a duration such as 8n or 3*16n. */
export function noteSteps(note) {
  const raw = note.length ?? note.duration ?? 1;
  if (typeof raw === 'number') return raw;
  const match = /^(?:(\d+)\*)?(\d+)n$/.exec(raw);
  return Number(match?.[2]) > 0 ? 16 * Number(match[1] || 1) / Number(match[2]) : 4;
}

// Live playback allows at least a tenth of a step at the cut, unless the note itself is shorter.
export function clippedSteps(note, remaining) {
  return Math.min(noteSteps(note), Math.max(0.1, remaining));
}
