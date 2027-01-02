import { expect, it } from 'vitest';
import { checkProject } from '../../scripts/studio/check.mjs';

const effects = new Map([['Imager', [{ name: 'stereoize', minValue: 0, maxValue: 100, defaultValue: 0 }, { name: 'wet', minValue: 0, maxValue: 1, defaultValue: 1 }]]]);
const project = (type, settings) => ({ mixer: { tracks: [{ name: 'Strings', insertEffects: [{ type, settings }] }] } });

it('finds a share of 1 where the dial counts to 100', () => expect(checkProject(project('Imager', { stereoize: 0.5, wet: 0.5 }), effects)).toEqual(['Strings · Imager: stereoize 0.5 is 0.5 of 100, as good as nothing. Was 50 meant?']));
it('has nothing to say about what works', () => { for (const stereoize of [0, 30, 100]) expect(checkProject(project('Imager', { stereoize, wet: 1 }), effects)).toEqual([]); });
it('finds what is out of reach, and effects that are not there', () => {
  expect(checkProject(project('Imager', { stereoize: 130 }), effects)[0]).toContain('outside of 0 to 100');
  expect(checkProject(project('Widener', {}), effects)).toEqual(['Strings · Widener: no such effect']);
});
