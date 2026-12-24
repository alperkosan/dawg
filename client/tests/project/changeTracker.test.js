import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { AutomationLane } from '@/features/piano_roll_v7/types/AutomationLane';
import { getScaleSystem } from '@/lib/music/ScaleSystem';
import { useArrangementStore } from '@/store/useArrangementStore';

afterAll(() => uiUpdateManager.stop());

const automation = getAutomationManager();
const volume = () => automation.getLanes('p1', 'kick').find((lane) => lane.ccNumber === 7);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useArrangementStore.setState({ patterns: { p1: { id: 'p1', name: 'P', data: { kick: [] }, settings: { length: 64 } } } });
});
afterEach(async () => { await ProjectSerializer.clearAll(); getScaleSystem().clearScale(); vi.restoreAllMocks(); });

describe('what counts as a change', () => {
  it('opening the piano roll does not: it adds empty lanes and the user\'s usual scale', () => {
    const before = projectFingerprint();
    automation.setLanes('p1', 'kick', [new AutomationLane(7, 'Volume'), new AutomationLane(10, 'Pan')]);
    getScaleSystem().setScale(3, 'minor');
    expect(projectFingerprint()).toBe(before);
  });

  it('drawing automation does, and so does removing it again', () => {
    automation.setLanes('p1', 'kick', [new AutomationLane(7, 'Volume')]);
    const before = projectFingerprint();
    volume().addPoint(0, 100);
    const drawn = projectFingerprint();
    expect(drawn).not.toBe(before);
    volume().ccData.clear();
    expect(projectFingerprint()).toBe(before);
  });
});

it('automation of the project before does not come along into the next one', async () => {
  automation.setLanes('p1', 'kick', [new AutomationLane(7, 'Volume')]);
  volume().addPoint(0, 100);
  await ProjectSerializer.clearAll();
  expect(automation.getLanes('p1', 'kick')).toEqual([]);
});
