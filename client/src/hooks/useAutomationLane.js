import { useCallback, useSyncExternalStore } from 'react';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { getCommandStack } from '@/features/piano_roll_v7/lib/tools/CommandStack';

const NONE = [];
const manager = getAutomationManager();
const subscribe = (listener) => manager.subscribe(listener);

/** Which lanes of a channel have something drawn in them. */
export function useDrawnLanes(patternId, instrumentId) {
  const key = useSyncExternalStore(subscribe, () => manager.getLanes(patternId, instrumentId)
    .filter((lane) => lane.ccData.events.length).map((lane) => lane.ccNumber).join());
  return key ? key.split(',').map((id) => (Number.isNaN(Number(id)) ? id : Number(id))) : NONE;
}

/** The points of one lane. The manager holds them, so playback and drawing see the same. */
export function useAutomationLane(patternId, instrumentId, ccNumber) {
  const points = useSyncExternalStore(subscribe, () => (
    manager.getLanes(patternId, instrumentId).find((lane) => lane.ccNumber === ccNumber)?.ccData.events || NONE
  ));

  const setPoints = useCallback(
    (next) => manager.setPoints(patternId, instrumentId, ccNumber, next),
    [patternId, instrumentId, ccNumber]
  );

  /** A finished gesture: one step for undo, however many points it moved. */
  const commit = useCallback((before, after) => {
    if (before === after) return;
    getCommandStack().execute({
      execute: () => setPoints(after),
      undo: () => setPoints(before),
      getDescription: () => 'Automation'
    });
  }, [setPoints]);

  return { points, setPoints, commit };
}
