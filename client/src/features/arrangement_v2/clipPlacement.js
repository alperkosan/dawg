/** Where a new clip goes, and what is inside an existing one. Times in beats, notes in steps. */

const STEPS_PER_BEAT = 4;

/**
 * The first place at or after `from` where `duration` beats fit on the track without covering a clip.
 * `duration` can depend on the place: (start) => beats.
 */
export function firstFreeStart(clips, trackId, from, duration) {
  let start = Math.max(0, from);
  const length = typeof duration === 'function' ? duration : () => duration;
  clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.startTime - b.startTime)
    .forEach((c) => {
      const end = c.startTime + c.duration;
      if (c.startTime < start + length(start) - 1e-6 && end > start + 1e-6) start = end;
    });
  return start;
}

/** The instruments that play inside the clip, the one with the most different pitches first. */
export function instrumentsInClip(clip, pattern) {
  const length = pattern?.settings?.length || pattern?.length || 64;
  const from = clip.patternOffset || 0;
  const to = from + clip.duration * STEPS_PER_BEAT;
  // The pattern repeats when the clip is longer than it
  const plays = (note) => {
    const step = note.startTime ?? note.time ?? 0;
    if (note.muted || step >= length) return false;
    return step + Math.max(0, Math.ceil((from - step) / length)) * length < to;
  };
  return Object.entries(pattern?.data || {})
    .map(([id, notes]) => {
      const heard = Array.isArray(notes) ? notes.filter(plays) : [];
      return { id, count: heard.length, pitches: new Set(heard.map((n) => n.pitch)).size };
    })
    .filter((i) => i.count > 0)
    .sort((a, b) => b.pitches - a.pitches || b.count - a.count)
    .map((i) => i.id);
}
