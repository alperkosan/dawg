import { openAutomationMenu } from '@/components/automation/openMenu';
import { targetOf } from '@/lib/automation/targets';
import { U } from '../kit/units';
import { useMoving } from '../delay/useValues';

const slider = (label, min = 0, max = 1, step = 0.01, unit = U.pct) => ({ label, min, max, step, unit });
export const controls = {
  decay: slider('Decay', 0.1, 20, 0.01, U.sec),
  size: slider('Size', 0.1),
  wet: slider('Mix'),
  lowCut: slider('Low cut', 20, 1000, 5, U.hz),
  duck: slider('Ducking'),
  width: slider('Width', 0, 2),
  distance: slider('Distance'),
  damping: slider('Damping'),
  preDelay: slider('Pre-delay', 0, 0.5, 0.001, U.sec),
  highCut: slider('High cut', 2000, 20000, 100, U.hz),
  earlyLateMix: slider('Early/late'),
  diffusion: slider('Diffusion'),
  modDepth: slider('Drift'),
  modRate: slider('Drift rate', 0.1, 5, 0.01, U.hz),
  shimmer: slider('Shimmer'),
};

export function useValues(p, own, moves, beat, { choose, tr }) {
  const targets = {};
  for (const [key, control] of Object.entries(controls)) {
    const label = key === 'wet' && own.engine ? tr('reverb.wet') : key === 'distance' ? choose('Uzaklık', 'Distance') : control.label;
    targets[key] = targetOf(p.place(key), { ...control, label });
  }
  const a = {
    ...own,
    wet: useMoving(targets.wet, own.wet, moves, beat),
    decay: useMoving(targets.decay, own.decay, moves, beat),
    size: useMoving(targets.size, own.size, moves, beat),
    distance: useMoving(targets.distance, own.distance, moves, beat),
    lowCut: useMoving(targets.lowCut, own.lowCut, moves, beat),
    duck: useMoving(targets.duck, own.duck, moves, beat),
    width: useMoving(targets.width, own.width, moves, beat),
    damping: useMoving(targets.damping, own.damping, moves, beat),
    preDelay: useMoving(targets.preDelay, own.preDelay, moves, beat),
    highCut: useMoving(targets.highCut, own.highCut, moves, beat),
    earlyLateMix: useMoving(targets.earlyLateMix, own.earlyLateMix, moves, beat),
    diffusion: useMoving(targets.diffusion, own.diffusion, moves, beat),
    modDepth: useMoving(targets.modDepth, own.modDepth, moves, beat),
    modRate: useMoving(targets.modRate, own.modRate, moves, beat),
    shimmer: useMoving(targets.shimmer, own.shimmer, moves, beat),
  };
  const menu = (key) => (event) => openAutomationMenu(event, targets[key], own[key]);
  return { a, targets, menu };
}

