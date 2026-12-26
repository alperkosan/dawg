import { snap } from '@/lib/rendering/crisp';

const BAR = 16;
const BEAT = 4;
/** Closer together than this, the lines between the beats turn into a haze */
const MIN_STEP_PX = 8;

/** Steps between two snap points. Triplets are named by rounded thirds ('2.67T') but sit on exact ones. */
export function snapSteps(snapValue) {
    const value = parseFloat(snapValue);
    if (!(value > 0)) return 1;
    return typeof snapValue === 'string' && snapValue.endsWith('T') ? Math.round(value * 3) / 3 : value;
}

const isOn = (step, unit) => Math.abs(step - Math.round(step / unit) * unit) < 1e-6;

function multiples(unit, from, to, skip) {
    const steps = [];
    for (let i = Math.ceil(from / unit); i * unit < to; i++) {
        if (!skip || !isOn(i * unit, skip)) steps.push(i * unit);
    }
    return steps;
}

/**
 * The vertical lines on screen by rank, each in one list only.
 * @returns {{bars: number[], beats: number[], steps: number[]}} their places in steps
 */
export function gridLines({ startStep, endStep }, snapValue, stepWidth) {
    const unit = snapSteps(snapValue);
    const beat = Math.max(BEAT, unit); // on a coarse grid only its own lines
    return {
        bars: multiples(BAR, startStep, endStep),
        beats: beat < BAR ? multiples(beat, startStep, endStep, BAR) : [],
        steps: unit < BEAT && unit * stepWidth >= MIN_STEP_PX ? multiples(unit, startStep, endStep, BEAT) : []
    };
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
