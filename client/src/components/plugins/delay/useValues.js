import { openAutomationMenu } from '@/components/automation/openMenu';
import { targetOf } from '@/lib/automation/targets';
import { useHeard } from '@/lib/automation/heard';
import { laneValueAt } from '@/lib/automation/songAutomation';
import { MOST, divisions } from '@/lib/audio/effects/delay/rules';
import { U } from '../kit/units';
import { nameOf } from './words';

export const controls = {
  feedbackLeft: { min: 0, max: MOST, unit: U.pct, step: 0.01 },
  wet: { min: 0, max: 1, unit: U.pct, step: 0.01 },
  lowCut: { min: 0, max: 1000, unit: U.hz, step: 10 },
  filterFreq: { min: 100, max: 20000, unit: U.hz, step: 100 },
  duck: { min: 0, max: 1, unit: U.pct, step: 0.01 },
  pingPong: { min: 0, max: 1, step: 1 },
  direct: { min: 0, max: 1, step: 1 },
};

export function useMoving(target, own, moves, beat) {
  const lane = moves?.get(target.key);
  const value = lane && beat != null ? laneValueAt(lane, beat) : null;
  return useHeard(lane ? target : null, value ?? own);
}

export function useValues(p, own, moves, beat, t) {
  const targets = {};
  for (const [key, control] of Object.entries(controls)) {
    if (key === 'direct') continue;
    targets[key] = targetOf(p.place(key), { ...control, label: key === 'wet' && !own.engine ? 'Mix' : t(key), ...(key === 'feedbackLeft' && !own.engine && { max: 1 }) });
  }
  targets.direct = targetOf(p.place('direct'), {
    label: t('direct'), options: [1, 0].map((value) => ({ value, label: t(value ? 'off' : 'on') })),
  });
  targets.noteDivision = targetOf(p.place('noteDivision'), {
    label: t('space'), options: divisions.map((value) => ({ value, label: nameOf(value, t) })),
  });
  const a = {
    ...own,
    direct: useMoving(targets.direct, own.direct, moves, beat),
    wet: useMoving(targets.wet, own.wet, moves, beat),
    feedbackLeft: useMoving(targets.feedbackLeft, own.feedbackLeft, moves, beat),
    noteDivision: useMoving(targets.noteDivision, own.noteDivision, moves, beat),
    lowCut: useMoving(targets.lowCut, own.lowCut, moves, beat),
    duck: useMoving(targets.duck, own.duck, moves, beat),
    pingPong: useMoving(targets.pingPong, own.pingPong, moves, beat),
    filterFreq: useMoving(targets.filterFreq, own.filterFreq, moves, beat),
  };
  const menu = (key) => (event) => openAutomationMenu(event, targets[key], own[key]);
  return { a, menu };
}

