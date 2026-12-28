/**
 * The arrangement always offers all its lanes, as a sheet of paper does. A lane becomes a track, with a channel of
 * its own, once something is put on it; until then it is only a number.
 */
export const LANES = 500;

const PREFIX = 'lane-';
const EMPTY = Array.from({ length: LANES }, (_, i) => ({ id: `${PREFIX}${i}`, name: `Track ${i + 1}`, empty: true }));

/** The tracks followed by the empty lanes under them */
export const withLanes = (tracks) => (tracks.length >= LANES ? tracks : [...tracks, ...EMPTY.slice(tracks.length)]);

/** Which lane an id stands for, or -1 for the id of a real track */
export const laneOf = (id) => (typeof id === 'string' && id.startsWith(PREFIX) ? Number(id.slice(PREFIX.length)) : -1);
