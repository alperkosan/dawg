import { describe, it, expect } from 'vitest';
import { cellOf, notesInCell, padParts, timeInGroove } from '@/lib/utils/stepCells.js';
import { FillPatternCommand } from '@/lib/commands/FillPatternCommand.js';
import { AddNoteCommand } from '@/lib/commands/AddNoteCommand.js';
import { useArrangementStore } from '@/store/useArrangementStore.js';

const at = (startTime) => ({ id: `n${startTime}`, startTime, time: startTime });

describe('notes between the steps of the channel rack', () => {
  it('a swung, late or slightly early hit belongs to the step it is heard as', () => {
    expect([7, 7.16, 7.33, 7.5, 3.984, 12.05].map((t) => cellOf(at(t)))).toEqual([7, 7, 7, 7, 4, 12]);
  });

  it('finds a swung hit by its step, so a click removes it instead of doubling it', () => {
    expect(notesInCell([at(0), at(7.16), at(10)], 7).map((n) => n.id)).toEqual(['n7.16']);
    expect(notesInCell([at(7.16)], 8)).toEqual([]);
    expect(notesInCell(undefined, 0)).toEqual([]);
  });

  it('lights the pad from where the hit sounds', () => {
    expect(padParts([at(4)], 4)).toMatchObject([{ from: 0, to: 1 }]);
    expect(padParts([at(4.02)], 4)[0].from).toBe(0);
    expect(padParts([at(3.984)], 4)[0].from).toBe(0);
    expect(padParts([at(7.25)], 7)).toMatchObject([{ from: 0.25, to: 1 }]);
  });

  it('shares the pad between the hits of a roll', () => {
    expect(padParts([at(32.5), at(32)], 32)).toMatchObject([{ from: 0, to: 0.5 }, { from: 0.5, to: 1 }]);
  });
});

describe('filling a channel that already swings', () => {
  it('does not put a second hit on a step that has one', () => {
    useArrangementStore.setState({
      activePatternId: 'p',
      patterns: { p: { id: 'p', length: 16, data: { hat: [{ ...at(2.16), pitch: 'C5', length: 1, velocity: 90 }] } } },
    });
    new FillPatternCommand('hat', 2, false).execute();
    const notes = useArrangementStore.getState().patterns.p.data.hat;
    expect(notesInCell(notes, 2)).toHaveLength(1);
    expect(notes).toHaveLength(8);
  });
});

describe('a hit added on a step of a pattern with a groove', () => {
  const hats = [0, 1.16, 2, 3.16, 4, 5.16, 6, 7.16].map(at);

  it('swings like its own channel, also where no hit was yet', () => {
    expect(timeInGroove({ hat: hats }, 'hat', 9)).toBe(9.16);
    expect(timeInGroove({ hat: hats }, 'hat', 10)).toBe(10);
  });

  it('swings with the others when its channel is empty', () => {
    expect(timeInGroove({ hat: hats, kick: [] }, 'kick', 11)).toBe(11.16);
    expect(timeInGroove({ hat: [at(3.2)] }, 'kick', 9)).toBe(9.2);
  });

  it('is not dragged behind the beat by a late snare', () => {
    const data = { snare: [at(4.12), at(12.12)], kick: [at(0)] };
    expect(timeInGroove(data, 'kick', 8)).toBe(8);
    expect(timeInGroove(data, 'snare', 20)).toBe(20.12);
  });

  it('stays on the grid in a straight pattern, and in one only played by hand', () => {
    expect(timeInGroove({ hat: [0, 1, 2, 3].map(at) }, 'hat', 5)).toBe(5);
    expect(timeInGroove({ hat: [at(1.02), at(3.03)] }, 'hat', 5)).toBe(5);
    expect(timeInGroove(undefined, 'hat', 5)).toBe(5);
    expect(timeInGroove({ hat: [at(3.9)] }, 'hat', 0)).toBe(0);
  });

  it('takes the first hit of a roll, not the ones inside it', () => {
    expect(timeInGroove({ hat: [1, 1.33, 1.66, 5, 5.5].map(at) }, 'hat', 9)).toBe(9);
  });

  it('is what the rack and the fill command write', () => {
    useArrangementStore.setState({ activePatternId: 'p', patterns: { p: { id: 'p', length: 16, data: { hat: hats, kick: [] } } } });
    new AddNoteCommand('kick', 11).execute();
    expect(useArrangementStore.getState().patterns.p.data.kick.map((n) => n.time)).toEqual([11.16]);
    new FillPatternCommand('hat', 1).execute();
    expect(useArrangementStore.getState().patterns.p.data.hat.map((n) => n.time).slice(8)).toEqual([8, 9.16, 10, 11.16, 12, 13.16, 14, 15.16]);
  });
});
