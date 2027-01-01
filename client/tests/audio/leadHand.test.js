import { describe, expect, it } from 'vitest';
import { LeadHand, STEP } from '@/lib/audio/instruments/sample/leadHand';
import { INSTRUMENT_CATEGORIES, MULTI_SAMPLER_PRESETS, createInstrumentFromPreset } from '@/config/instrumentCategories';
import { readPatch, pickPatch } from '@/lib/audio/synth/synthPatch';

const LEAD = { vibrato: 18, legato: true, thickString: { from: 75, note: 64, gain: 6 } };
const at = (curve, seconds) => curve[Math.round(seconds / STEP)];

describe('the left hand of a lead', () => {
  it('slides into a note that is reached while the last one sounds, and picks every other', () => {
    const hand = new LeadHand();
    const first = hand.play(69, 1, LEAD);
    expect([first.skip, first.curve[0]]).toEqual([0, 0]);
    hand.release(69, 1.5);
    const slid = hand.play(71, 1.5, LEAD);
    expect(slid.skip).toBeGreaterThan(0.09);
    expect(slid.curve[0]).toBeCloseTo(-200, 3);
    expect(at(slid.curve, 0.05)).toBeCloseTo(0, 5);
    expect(hand.play(78, 2, LEAD).skip).toBe(0); // too far for the hand
    expect(hand.play(78, 2.5, LEAD).skip).toBe(0); // the same note again
    hand.release(78, 3);
    expect(hand.play(79, 3.2, LEAD).skip).toBe(0); // after a rest
    hand.release(null, 3.4);
    expect(hand.play(80, 3.4, LEAD).skip).toBe(0); // after a stop
  });

  it('picks the notes of a chord, and what follows one', () => {
    const hand = new LeadHand();
    expect([hand.play(60, 1, LEAD), hand.play(62, 1.012, LEAD), hand.play(63, 2, LEAD)].map(({ skip }) => skip)).toEqual([0, 0, 0]);
  });

  it('lets a held note stand still first, then moves it by no more than was asked for twice over', () => {
    const { curve } = new LeadHand().play(69, 0, LEAD);
    expect(Math.max(...curve.slice(0, 0.34 / STEP).map(Math.abs))).toBe(0);
    const late = curve.slice(1.5 / STEP, 4 / STEP);
    expect(Math.max(...late) - Math.min(...late)).toBeGreaterThan(8);
    expect(Math.max(...curve.map(Math.abs))).toBeLessThan(18 * 1.4 * 1.9);
  });

  it('moves the same in every render, also when some notes are not part of it', () => {
    const whole = new LeadHand(), part = new LeadHand();
    whole.play(60, 0, LEAD);
    part.pass();
    expect([...whole.play(72, 5, LEAD).curve]).toEqual([...part.play(72, 5, LEAD).curve]);
    whole.stop();
    expect([...whole.play(64, 0, LEAD).curve]).toEqual([...new LeadHand().play(64, 0, LEAD).curve]);
  });

  it('is saved with the channel, and leaves the others without it', () => {
    expect(pickPatch('sample', { multiSamples: [{}], ...LEAD })).toEqual(LEAD);
    const nobody = readPatch('sample', {});
    expect(nobody).toMatchObject({ vibrato: null, legato: false, thickString: null });
    expect(pickPatch('sample', nobody)).not.toHaveProperty('vibrato');
    expect(pickPatch('sample', nobody)).not.toHaveProperty('thickString');
  });

  it('comes with the Distorted Guitar', () => {
    const { presets } = MULTI_SAMPLER_PRESETS.acoustic;
    const make = (id) => createInstrumentFromPreset(INSTRUMENT_CATEGORIES.MULTI_SAMPLER, presets.find((p) => p.id === id));
    expect(make('driven-guitar')).toMatchObject({ vibrato: 16, legato: true });
    expect(make('electric-guitar')).not.toHaveProperty('vibrato');
  });
});
