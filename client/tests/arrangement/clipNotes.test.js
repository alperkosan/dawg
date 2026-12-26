import { describe, it, expect } from 'vitest';
import { clipNotes, shownBeats } from '@/features/arrangement_v2/clipNotes';
import { clipLayout } from '@/features/arrangement_v2/renderers/patternClipRenderer';

const note = (time, pitch, length, more) => ({ id: `${time}-${pitch}`, startTime: time, pitch, length, visualLength: length, velocity: 100, ...more });
const instruments = [{ id: 'kick' }, { id: 'clap' }, { id: 'piano' }, { id: 'kit', pads: [{}] }];

describe('what a pattern clip shows', () => {
  it('shows a held chord as long as it is, not as sixteenths', () => {
    const { melody } = clipNotes({ data: { piano: [note(0, 62, 4), note(0, 65, 8)] } }, instruments);
    expect(melody.map((n) => n.duration)).toEqual([1, 2]);
  });

  it('shows a step as one step although it rings on, and reads old notes by their duration', () => {
    expect(shownBeats({ visualLength: 1, length: 64 })).toBe(0.25);
    expect(shownBeats({ duration: '4n' })).toBe(1);
    expect(shownBeats({ duration: '32n' })).toBe(0.125);
    expect(shownBeats({})).toBe(0.25);
  });

  it('gives drums that share a pitch lines of their own, in the order of the rack', () => {
    const { drums, lanes, melody } = clipNotes({ data: { clap: [note(4, 60, 1)], kick: [note(0, 'C4', 1), note(8, 'C4', 1)] } }, instruments);
    expect(melody).toEqual([]);
    expect(lanes).toBe(2);
    expect(drums.map((n) => [n.time, n.lane])).toEqual([[0, 0], [2, 0], [1, 1]]);
  });

  it('gives every drum of a kit a line, whatever its key', () => {
    const { drums, lanes } = clipNotes({ data: { kit: [note(0, 36, 1), note(4, 38, 1), note(8, 36, 1)] } }, instruments);
    expect(lanes).toBe(2);
    expect(drums.map((n) => n.lane)).toEqual([1, 0, 1]);
  });

  it('leaves out muted notes and empty channels, and survives a pattern that is gone', () => {
    const shown = clipNotes({ data: { piano: [note(0, 62, 4, { isMuted: true })], kick: [], clap: null } }, instruments);
    expect(shown).toEqual({ melody: [], drums: [], lanes: 0 });
    expect(clipNotes(null).lanes).toBe(0);
  });

  it('is worked out once per pattern and again when it changes', () => {
    const pattern = { data: { piano: [note(0, 62, 4)] } };
    expect(clipNotes(pattern, instruments)).toBe(clipNotes(pattern, instruments));
    expect(clipNotes({ ...pattern }, instruments)).not.toBe(clipNotes(pattern, instruments));
  });

  it('puts drums under the melody, and keeps a narrow melody from filling the height', () => {
    const both = clipNotes({ data: { kick: [note(0, 60, 1)], piano: [note(0, 62, 4), note(4, 63, 4)] } }, instruments);
    const layout = clipLayout(both);
    expect(layout.drumsFrom).toBeGreaterThan(0.5);
    expect(layout.drumsFrom).toBeLessThan(1);
    expect(layout.span).toBe(7);
  });
});
