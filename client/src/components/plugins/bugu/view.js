/** Which part of which pattern the glass shows, and where in it the song is. */
import { patternSteps } from '@/lib/automation/automationValues';
import { notesOf } from '@/lib/audio/effects/bugu/song';
import { slowed } from '@/lib/audio/effects/bugu/reading';

export const PAGE = 8; // bars on the glass at once: more would be too narrow to wipe
const BAR = 4;

/** `beat` of the song, or null while it stands: { patternId, local, length, page, pages, bars }, or null where nothing plays. */
export function partAt(song, beat, chosen = 0) {
  const clips = (song?.clips || []).filter((c) => song.patterns[c.patternId]);
  const lengthOf = (c) => (c.loop ? c.duration : patternSteps(song.patterns[c.patternId]) / 4);
  const clip = beat === null ? clips[0] : clips.find((c) => beat >= (Number(c.startTime) || 0) - 1e-6 && beat < (Number(c.startTime) || 0) + (Number(c.duration) || lengthOf(c)));
  if (!clip) return null;
  const length = lengthOf(clip), total = Math.max(1, Math.ceil(length / BAR - 1e-6)), pages = Math.ceil(total / PAGE);
  const local = beat === null ? 0 : (((beat - (Number(clip.startTime) || 0) + Number(clip.patternOffset || clip.offset || 0) / 4) % length) + length) % length;
  const page = beat === null ? Math.min(pages - 1, Math.max(0, chosen)) : Math.floor(local / BAR / PAGE);
  return { patternId: clip.patternId, local, length, page, pages, bars: Math.min(PAGE, total - page * PAGE) };
}

/** Notes of that part as lamps, in beats from its first bar on. At half speed they stand where they are heard. */
export function lampsOf(song, channels, part, slow) {
  if (!part) return [];
  const from = part.page * PAGE * BAR, to = from + part.bars * BAR, out = [];
  for (const n of notesOf(song.patterns[part.patternId], channels)) {
    const t = slow ? slowed(n.t, slow) : n.t, rate = slow?.rate ?? 0.5;
    if (t === null || t < from || t >= to) continue;
    out.push({ t: t - from, d: slow ? Math.min(n.d / rate, slow.cycle) : n.d, m: slow && slow.pitch !== 0 ? n.m - 12 * Math.log2(1 / rate) : n.m, s: n.s });
  }
  return out;
}
