import { describe, it, expect } from 'vitest';
import { ghostChannels, isInView } from '@/features/piano_roll_v7/utils/ghostNotes.js';
import { shownLength } from '@/features/piano_roll_v7/utils/noteShape.js';

const n = (startTime, pitch, more) => ({ startTime, pitch, length: 1, ...more });
const bass = { id: 'bass', mixerTrackId: 't-bass', color: '#111111' };
const piano = { id: 'piano', mixerTrackId: 't-piano', color: '#222222' };
const chord = [n(0, 60), n(0, 64), n(0, 67)];
const ids = (channels) => channels.map((channel) => channel.id);

describe('notes of the other instruments', () => {
  it('shows every channel but the edited one', () => {
    const data = { bass: [n(0, 36)], piano: chord };
    expect(ids(ghostChannels(data, [bass, piano], 'bass'))).toEqual(['piano']);
    expect(ids(ghostChannels(data, [bass, piano], 'piano'))).toEqual(['bass']);
  });

  it('leaves out channels whose keys are not pitches', () => {
    const kit = { id: 'kit', pads: [] };
    const cut = { id: 'cut', slices: [0.5] };
    const kick = { id: 'kick' };
    const data = { kit: [n(0, 36), n(4, 38)], cut: [n(0, 60), n(4, 61)], kick: [n(0, 60), n(4, 'C5'), n(8, 72)] };
    expect(ghostChannels(data, [bass, kit, cut, kick], 'bass')).toEqual([]);
  });

  it('shows a C that belongs to a melody', () => {
    const [channel] = ghostChannels({ piano: chord }, [piano], 'bass');
    expect(channel.notes.map((note) => note.pitch)).toEqual([60, 64, 67]);
  });

  it('leaves out what is muted: the channel, its mixer channel, single notes', () => {
    const data = { piano: chord };
    expect(ghostChannels(data, [{ ...piano, isMuted: true }], 'bass')).toEqual([]);
    expect(ghostChannels(data, [piano], 'bass', new Set(['t-piano']))).toEqual([]);
    const [channel] = ghostChannels({ piano: [n(0, 64, { isMuted: true }), n(0, 65, { muted: true }), n(0, 60)] }, [piano], 'bass');
    expect(channel.notes.map((note) => note.pitch)).toEqual([60]);
  });

  it('reads older notes: time, named pitch, named duration', () => {
    const [{ notes }] = ghostChannels({ piano: [{ time: 4, pitch: 'D#4', duration: '4n' }, { time: 8, pitch: 'A3', duration: '32n' }] }, [piano], 'bass');
    expect(notes.map((note) => [note.startTime, note.pitch, shownLength(note, 40)])).toEqual([[4, 63, 4], [8, 57, 0.5]]);
  });

  it('is as long as the note shows in its own piano roll', () => {
    const [{ notes }] = ghostChannels({ piano: [n(0, 64, { length: 12, visualLength: 2 })] }, [piano], 'bass');
    expect(shownLength(notes[0], 40)).toBe(2);
  });

  it('wears the colour of the mixer channel, else its own', () => {
    expect(ghostChannels({ piano: chord }, [piano], 'bass', null, { 't-piano': '#abcdef' })[0].color).toBe('#abcdef');
    expect(ghostChannels({ piano: chord }, [piano], 'bass')[0].color).toBe('#222222');
  });

  it('has nothing to show without a pattern, and skips broken notes', () => {
    expect(ghostChannels(undefined, [piano], 'bass')).toEqual([]);
    expect(ghostChannels({ piano: [null, {}, { startTime: 0 }, n(2, 64)] }, [piano], 'bass')[0].notes).toHaveLength(1);
  });
});

describe('what is on screen', () => {
  const viewport = { visibleSteps: { startStep: 16, endStep: 32 }, visibleKeys: { startKey: 50, endKey: 70 } };

  it('keeps a long note that began before the left edge', () => {
    expect(isInView(n(10, 64, { length: 8 }), viewport, 20)).toBe(true);
    expect(isInView(n(10, 64, { length: 6 }), viewport, 20)).toBe(false);
  });

  it('drops notes past the right edge, above and below', () => {
    expect(isInView(n(32, 64), viewport, 20)).toBe(false);
    expect(isInView(n(20, 78), viewport, 20)).toBe(false);
    expect(isInView(n(20, 56), viewport, 20)).toBe(false);
    expect(isInView(n(20, 57), viewport, 20)).toBe(true);
  });
});
