import { describe, it, expect } from 'vitest';
import { layoutVelocityStems, pickVelocityNotes, velocityAt, velocityTop } from '@/features/piano_roll_v7/utils/velocityStems';

const n = (id, startTime, pitch, length = 14) => ({ id, startTime, pitch, length });
const ids = (list) => list.map((note) => note.id);

describe('velocity stems', () => {
    it('draws a stem up to the place that was pointed at', () => {
        for (const velocity of [1, 40, 100, 127]) expect(velocityAt(velocityTop(velocity, 100), 100)).toBe(velocity);
        expect(velocityAt(0, 100)).toBe(127);
    });

    const chord = [n('g', 0.25, 67), n('c', 0, 60), n('e', 0.125, 64), n('next', 16, 60)];

    it('stands strummed chord notes side by side without overlap', () => {
        const groups = layoutVelocityStems(chord, 20);
        expect(groups).toHaveLength(2);
        const { stems } = groups[0];
        expect(stems.map((s) => s.note.id)).toEqual(['c', 'e', 'g']);
        for (let i = 1; i < stems.length; i++) expect(stems[i].x).toBeGreaterThan(stems[i - 1].x + stems[i - 1].width);
    });

    it('picks one stem on it, and the whole chord further along the held notes', () => {
        const groups = layoutVelocityStems(chord, 20);
        const e = groups[0].stems[1];
        expect(ids(pickVelocityNotes(groups, e.x + 1))).toEqual(['e']);
        expect(ids(pickVelocityNotes(groups, 150))).toEqual(['c', 'e', 'g']);
        expect(pickVelocityNotes(groups, 310)).toEqual([]);
    });

    it('squeezes a chord into the room before the next note', () => {
        const groups = layoutVelocityStems([n('a', 0, 60), n('b', 0, 64), n('c', 0, 67), n('d', 0, 71), n('x', 1, 60)], 20);
        const last = groups[0].stems.at(-1);
        expect(last.x + last.width).toBeLessThanOrEqual(groups[1].x);
    });
});
