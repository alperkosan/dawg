import { localStep, songSegment } from '../automation/automationValues';
import { noteStarts } from './clipNotes';

/** As the scheduler does it: with a solo anywhere only solo tracks play, whatever is muted */
export function silentTracks(tracks) {
  const solo = tracks.some((track) => track.solo);
  return new Set(tracks.filter((track) => (solo ? !track.solo : track.muted)).map((track) => track.id));
}

/** Prepare only when the arrangement changes. Preserve playback order for overlapping clips. */
export function patternSegments(clips, tracks, patternId, pattern) {
  if (!pattern) return [];
  const silent = silentTracks(tracks);
  return clips.filter(c => c && (!c.type || c.type === 'pattern') && c.patternId === patternId
    && !c.muted && !silent.has(c.trackId) && c.duration > 0)
    .map(c => ({ ...songSegment(c, pattern), id: c.id }));
}

/** The live occurrence, including its source for ruler gestures. The end belongs to the next clip. */
export function clipPlace(segments, songStep, openedId) {
  let segment;
  for (const candidate of segments) {
    if (!(songStep >= candidate.start && songStep < candidate.end)) continue;
    segment ??= candidate;
    if (candidate.id === openedId) {
      segment = candidate;
      break;
    }
  }
  return segment ? { segment, step: localStep(segment, songStep), songStep } : null;
}

/** Prefer the current repetition. A trimmed repetition may only have the target in another pass. */
export function songStepAt(place, step) {
  const { start, end, offset, length } = place.segment;
  if (!(step >= 0 && step < length)) return null;
  // Derive the origin from the clip, so clock fractions cannot push a snapped seek just before a boundary.
  const pass = Math.floor((offset + (place.songStep - start)) / length);
  const current = start + (pass * length + step - offset);
  if (current >= start && current < end) return current;
  let target = null;
  for (const local of noteStarts(step, length, offset, end - start)) {
    target = start + local;
    if (target >= place.songStep) break;
  }
  return target;
}
