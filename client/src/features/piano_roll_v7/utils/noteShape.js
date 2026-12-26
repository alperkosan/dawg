import { hair, snap } from '@/lib/rendering/crisp';

/** Narrower than this, a note can no longer be seen or grabbed. */
const MIN_NOTE_PX = 8;

/**
 * How long a note shows on the grid, in steps: its real length, but wide enough to grab (never wider than a
 * step for that). Drawing and clicking share it, so a note is caught exactly where it is seen.
 */
export const shownLength = (note, stepWidth) =>
    Math.max(note.visualLength ?? note.length, Math.min(1, MIN_NOTE_PX / stepWidth));

/**
 * Where a note is drawn, in grid pixels. The left edge falls on the same device pixel as the grid line there;
 * right and bottom stay one line short, so neighbours and the grid can be told apart.
 */
export function noteBox(note, { stepWidth, keyHeight }, scale = 1) {
    const x = snap(note.startTime * stepWidth, scale);
    const y = snap((127 - note.pitch) * keyHeight, scale);
    const right = snap((note.startTime + shownLength(note, stepWidth)) * stepWidth, scale);
    const bottom = snap((128 - note.pitch) * keyHeight, scale);
    return { x, y, width: Math.max(right - x - hair(scale), hair(scale)), height: bottom - y - hair(scale) };
}

/**
 * Joins notes of the same pitch into one note each, from where the first begins to where the last ends.
 * Notes that are alone on their pitch are left out.
 * @returns {{before: object[], after: object[]}} the notes that go, and the ones that take their place
 */
export function gluedNotes(notes) {
    const byPitch = new Map();
    for (const note of notes) byPitch.set(note.pitch, [...(byPitch.get(note.pitch) || []), note]);
    const groups = [...byPitch.values()].filter((group) => group.length > 1);
    const after = groups.map((group) => {
        const first = group.reduce((a, b) => (b.startTime < a.startTime ? b : a));
        const length = Math.max(...group.map((n) => n.startTime + (n.visualLength ?? n.length))) - first.startTime;
        return { ...first, id: `${first.id}_glued_${Math.random().toString(36).slice(2, 8)}`, length, visualLength: length };
    });
    return { before: groups.flat(), after };
}
