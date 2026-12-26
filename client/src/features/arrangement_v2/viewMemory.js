/** The window is taken down whenever it is closed or minimized; where the user was in the song outlives that. */
let seen = new Set();
let view = null;

/** Tracks belong to one project, so they tell whether the remembered view does too */
export const isKnownSong = (tracks) => tracks.some((track) => seen.has(track.id));

export function rememberView(tracks, { scrollX, scrollY, zoomX, zoomY }) {
  if (!tracks.length) return;
  seen = new Set(tracks.map((track) => track.id));
  view = { scrollX, scrollY, zoomX, zoomY };
}

export const recallView = (tracks) => (isKnownSong(tracks) ? view : null);
