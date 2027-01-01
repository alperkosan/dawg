import { clampVelocity } from '@/lib/utils/velocity';

/**
 * Layout of the velocity lane: every note gets its own slim stem. Notes that
 * start together (a chord, a strum) stand side by side instead of on top of
 * each other, so each one can be seen and grabbed.
 */
export const STEM_PITCH = 8;
const MIN_STEM_PITCH = 2;
/** Zoomed out, chords keep some air between them, or their stems merge into one block */
const FILLED = 0.7;

/** The tallest stem, as a part of the lane: leaves room for the number above it */
export const VELOCITY_RANGE = 0.8;

/** Where the top of a stem is drawn, and the velocity that is meant by a place in the lane. */
export const velocityTop = (velocity, height) => height * (1 - (velocity / 127) * VELOCITY_RANGE);
export const velocityAt = (y, height) => clampVelocity(((1 - y / height) / VELOCITY_RANGE) * 127);

/** @returns {{groups: Array<{x:number, end:number, stems:Array<{note:object,x:number,width:number}>}>}} */
export function layoutVelocityStems(notes, stepWidth) {
    const sorted = [...notes].sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
    const reach = Math.max(STEM_PITCH, Math.min(STEM_PITCH * 2, stepWidth / 2));
    const groups = [];

    for (const note of sorted) {
        const x = note.startTime * stepWidth;
        const end = x + Math.max(1, (note.visualLength ?? note.length) * stepWidth);
        const last = groups[groups.length - 1];
        if (last && x - last.x <= reach) {
            last.notes.push(note);
            last.end = Math.max(last.end, end);
        } else {
            groups.push({ x, end, notes: [note] });
        }
    }

    return groups.map((group, i) => {
        const room = (groups[i + 1]?.x ?? Infinity) - group.x;
        const pitch = Math.max(MIN_STEM_PITCH, Math.min(STEM_PITCH, (room * FILLED) / group.notes.length));
        const width = pitch >= 5 ? pitch - 2 : Math.max(1, pitch - 1);
        return {
            x: group.x,
            end: group.end,
            stems: group.notes.map((note, n) => ({ note, x: group.x + n * pitch, width }))
        };
    });
}

/**
 * What lies under the pointer: one stem, or, further along the held notes,
 * the whole group. Returns the notes to edit (empty when nothing is there).
 */
export function pickVelocityNotes(groups, x) {
    let held = null;
    for (const group of groups) {
        if (group.x - 3 > x) break;
        const last = group.stems[group.stems.length - 1];
        if (x <= last.x + last.width + 3) {
            let best = group.stems[0];
            for (const stem of group.stems) {
                if (Math.abs(stem.x + stem.width / 2 - x) < Math.abs(best.x + best.width / 2 - x)) best = stem;
            }
            return [best.note];
        }
        if (x <= group.end) held = group;
    }
    return held ? held.stems.map((stem) => stem.note) : [];
}
