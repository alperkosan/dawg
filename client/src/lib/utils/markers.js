import { nanoid } from 'nanoid';

/** Names for places in time: in the song in beats, in a pattern in steps. */
export const MARKER_COLORS = ['#8b5cf6', '#4ecdc4', '#f59e0b', '#ec4899', '#3b82f6', '#22c55e', '#f97316', '#ef4444'];

export const newMarker = (time, label, color = MARKER_COLORS[0]) => ({ id: `marker-${nanoid(8)}`, time, label, color });

export const inOrder = (markers) => [...markers].sort((a, b) => a.time - b.time);

/** The marker before or after a place; past the last one it goes round. */
export function neighbourMarker(markers, at, forward) {
  const near = 0.05;
  const sorted = inOrder(markers);
  return forward
    ? sorted.find((m) => m.time > at + near) || sorted[0]
    : sorted.findLast((m) => m.time < at - near) || sorted.at(-1);
}

const NONE = Object.freeze([]);

/** The markers of a pattern are kept with its settings, so they are saved, copied and deleted along with it. */
export const patternMarkers = (pattern) => pattern?.settings?.markers || NONE;

/** Markers out of a saved file; undefined when there is none, so that it takes no room in the next save. */
export function savedMarkers(pattern) {
  const found = pattern?.settings?.markers;
  const sound = Array.isArray(found) ? found.filter((m) => m?.id && Number.isFinite(m.time) && m.time >= 0) : [];
  return sound.length ? inOrder(sound).map(({ id, time, label, color }) => ({ id, time, label, color })) : undefined;
}
