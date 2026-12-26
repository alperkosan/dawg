import { snap } from '@/lib/rendering/crisp';
import { timeLines } from '@/lib/rendering/timeGrid';

const STEPS_PER_BEAT = 4;

/** Steps between two snap points. Triplets are named by rounded thirds ('2.67T') but sit on exact ones. */
export function snapSteps(snapValue) {
    const value = parseFloat(snapValue);
    if (!(value > 0)) return 1;
    return typeof snapValue === 'string' && snapValue.endsWith('T') ? Math.round(value * 3) / 3 : value;
}

/**
 * The vertical lines on screen, faintest rank first; `at` holds their places in steps.
 * A grid coarser than a beat shows only its own lines.
 */
export function gridLines({ startStep, endStep }, snapValue, stepWidth) {
    return timeLines(startStep / STEPS_PER_BEAT, endStep / STEPS_PER_BEAT, stepWidth * STEPS_PER_BEAT, snapSteps(snapValue) / STEPS_PER_BEAT)
        .map(({ ink, at }) => ({ ink, at: at.map((beat) => beat * STEPS_PER_BEAT) }));
}

/** Horizontal lines on screen, in keys from the top. The line between B and C divides the octaves. */
export function rowLines({ startKey, endKey }) {
    const rows = [];
    const octaves = [];
    for (let key = startKey; key <= endKey; key++) ((127 - key) % 12 === 11 ? octaves : rows).push(key);
    return { rows, octaves };
}

/** Shift for scrolled content drawn after `offset`, so that its origin lands on a whole device pixel. */
export const crispScroll = (offset, scroll, scale) => snap(offset - scroll, scale) - offset;
