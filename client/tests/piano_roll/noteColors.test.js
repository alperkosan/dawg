import { describe, it, expect } from 'vitest';
import { parseHex, velocityFill, inkOn } from '@/features/piano_roll_v7/utils/noteColors';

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

    it('picks the ink that reads on the fill', () => {
        expect(inkOn([250, 204, 21], DARK, LIGHT)).toBe(DARK);
        expect(inkOn([60, 20, 90], DARK, LIGHT)).toBe(LIGHT);
    });
});
