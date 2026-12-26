import { beforeEach, describe, expect, it } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { patternLoop } from '@/lib/core/loopRange';
import { useArrangementStore } from '@/store/useArrangementStore';
import { CommandStack, SetLoopCommand } from '@/features/piano_roll_v7/lib/tools/CommandStack';

const store = () => useArrangementStore.getState();
const loopOf = (id) => patternLoop(store().patterns[id]);
const pattern = (id) => ({ id, name: id, data: {}, length: 64, settings: { length: 64, quantization: '16n' } });

describe('the loop of a pattern', () => {
  beforeEach(() => {
    useArrangementStore.setState({ patterns: { 'pattern-1': pattern('pattern-1'), 'pattern-2': pattern('pattern-2') }, patternOrder: ['pattern-1', 'pattern-2'], activePatternId: 'pattern-1', nextPatternNumber: 3 });
  });

  it('is saved with the project and comes back, for its own pattern only', () => {
    store().setPatternLoop('pattern-1', { start: 8, end: 24 });
    const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializePatterns(store())));
    useArrangementStore.setState({ patterns: {}, patternOrder: [], activePatternId: null });
    ProjectSerializer.deserializePatterns(saved);
    expect(loopOf('pattern-1')).toEqual({ start: 8, end: 24 });
    expect(loopOf('pattern-2')).toBeNull();
  });

  it('counts as a change to save, and undone as none', () => {
    const before = projectFingerprint();
    store().setPatternLoop('pattern-1', { start: 8, end: 24 });
    expect(projectFingerprint()).not.toBe(before);
    store().setPatternLoop('pattern-1', null);
    expect(projectFingerprint()).toBe(before);
  });

  it('replaces the loop of a pattern that is already there when a project is opened', () => {
    store().setPatternLoop('pattern-1', { start: 8, end: 24 });
    ProjectSerializer.deserializePatterns([{ ...pattern('pattern-1') }]);
    expect(loopOf('pattern-1')).toBeNull();
  });

  it('goes with a copy of the pattern and stays when the notes change', () => {
    store().setPatternLoop('pattern-1', { start: 8, end: 24 });
    const copy = store().duplicatePattern('pattern-1');
    store().setPatternLoop('pattern-1', { start: 0, end: 4 });
    expect(loopOf(copy)).toEqual({ start: 8, end: 24 });
    store().updatePatternNotes(copy, 'x', [{ id: 'n', startTime: 0, pitch: 60, length: 1 }]);
    expect(loopOf(copy)).toEqual({ start: 8, end: 24 });
  });

  it('can be undone and done again', () => {
    const stack = new CommandStack();
    const set = (loop) => store().setPatternLoop('pattern-1', loop);
    stack.execute(new SetLoopCommand(null, { start: 8, end: 24 }, set));
    stack.execute(new SetLoopCommand({ start: 8, end: 24 }, null, set));
    expect(loopOf('pattern-1')).toBeNull();
    stack.undo();
    expect(loopOf('pattern-1')).toEqual({ start: 8, end: 24 });
    stack.undo();
    expect(loopOf('pattern-1')).toBeNull();
    stack.redo();
    expect(loopOf('pattern-1')).toEqual({ start: 8, end: 24 });
  });

  it('ignores a loop that makes no sense in a saved file', () => {
    for (const loop of [{ start: 8 }, { start: 8, end: 8 }, { start: 'a', end: 9 }, 5, null]) expect(patternLoop({ settings: { loop } })).toBeNull();
  });
});
