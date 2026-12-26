import { describe, it, expect } from 'vitest';
import { parseHex, velocityFill, inkOn, noteEdge, noteShine, noteTone, selectedTone } from '@/features/piano_roll_v7/utils/noteColors';

const DARK = [5, 5, 7];
const LIGHT = [242, 239, 234];

describe('note colours', () => {
    it('reads short and long hex, refuses anything else', () => {
        expect(parseHex('#f0a')).toEqual([255, 0, 170]);
        expect(parseHex('#A855F7')).toEqual([168, 85, 247]);
        expect(parseHex('var(--x)')).toBeNull();
        expect(parseHex(undefined)).toBeNull();
    });

    it('shows the full colour at full velocity and fades to the background below', () => {
        const color = [168, 85, 247];
        expect(velocityFill(color, DARK, 127)).toEqual(color);
        const soft = velocityFill(color, DARK, 20);
        expect(soft[2]).toBeLessThan(color[2]);
        expect(soft[2]).toBeGreaterThan(DARK[2]);
    });

    const sum = (rgb) => rgb[0] + rgb[1] + rgb[2];

    it('picks the ink that reads on the fill, with a little of the note in it', () => {
        expect(sum(inkOn([250, 204, 21], DARK, LIGHT))).toBeLessThan(150);
        expect(sum(inkOn([60, 20, 90], DARK, LIGHT))).toBeGreaterThan(560);
        expect(inkOn([250, 204, 21], DARK, LIGHT)).not.toEqual(DARK);
    });

    it('softens the colour of the instrument, and keeps a rim darker and a shine lighter than the note', () => {
        const color = [168, 85, 247];
        const tone = noteTone(color, DARK);
        expect(Math.max(...tone) - Math.min(...tone)).toBeLessThan(Math.max(...color) - Math.min(...color));
        expect(sum(noteEdge(tone))).toBeLessThan(sum(tone));
        expect(sum(noteShine(tone))).toBeGreaterThan(sum(tone));
    });

    it('keeps the instrument recognisable in a selected note', () => {
        expect(selectedTone([168, 85, 247], LIGHT)).not.toEqual(selectedTone([34, 197, 94], LIGHT));
    });
});
