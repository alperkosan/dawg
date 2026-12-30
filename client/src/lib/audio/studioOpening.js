/**
 * Whether a project is being opened. The first blocks of its effects run cold and take longer than the output can
 * wait. That has to happen now, behind the opening, where nobody hears it, not on the first press of Play: so the
 * audio does not fall asleep meanwhile, and what the output misses is not a dropout to warn about.
 */
const REPORTED_WITHIN_MS = 2000; // the browser updates its counters once a second, and they are read once a second

let open = false;
let endedAt = -Infinity;

export function setStudioOpening(opening) {
    if (open && !opening) endedAt = Date.now();
    open = opening;
}

export const isStudioOpening = () => open;

/** What the output missed during the opening may still be coming in */
export const openingStillReported = () => open || Date.now() - endedAt < REPORTED_WITHIN_MS;
