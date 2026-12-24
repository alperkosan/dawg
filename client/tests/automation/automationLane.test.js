import { describe, it, expect, beforeEach } from 'vitest';
import { getAutomationManager } from '../../src/lib/automation/AutomationManager';
import { useArrangementStore } from '../../src/store/useArrangementStore';

describe('lanes of a pattern', () => {
  const manager = getAutomationManager();
  beforeEach(() => {
    manager.clearAllLanes();
    useArrangementStore.setState({
      patterns: { a: { id: 'a', name: 'A', data: { bell: [{ time: 0 }] }, settings: { length: 16 } } },
      patternOrder: ['a'], activePatternId: 'a', nextPatternNumber: 2
    });
  });

  it('makes a lane with the first point and leaves the others as they are', () => {
    manager.setPoints('a', 'bell', 7, [{ time: 0, value: 50 }]);
    const [volume] = manager.getLanes('a', 'bell');
    manager.setPoints('a', 'bell', 10, [{ time: 2, value: 0 }]);
    expect(manager.getLanes('a', 'bell').map((l) => [l.ccNumber, l.getPoints().length])).toEqual([[7, 1], [10, 1]]);
    expect(manager.getLanes('a', 'bell')[0]).toBe(volume);
  });

  it('come along when the pattern is duplicated, and are then its own', () => {
    manager.setPoints('a', 'bell', 7, [{ time: 0, value: 50 }]);
    const copy = useArrangementStore.getState().duplicatePattern('a');
    manager.setPoints('a', 'bell', 7, []);
    expect(manager.getLanes(copy, 'bell')[0].getPoints()).toEqual([{ time: 0, value: 50 }]);
  });
});
