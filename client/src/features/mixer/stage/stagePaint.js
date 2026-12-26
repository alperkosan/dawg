import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { onLight } from '@/lib/rendering/themeInk';

const read = (name, fallback) => globalStyleCache.get(`--zenith-${name}`) || fallback;

/** A sound that is covered by another, on the stage and under it. Deeper on light, where a pale red is lost. */
export const coveredColor = () => (onLight() ? '#c4321f' : '#ff7a6e');

/**
 * What the room of the 3D mixer is painted with. In the dark the sounds are light and add up;
 * light on a light ground cannot be seen, so there they are paint.
 */
export const stagePaint = () => ({
  light: onLight(),
  ground: read('bg-primary', '#171614'),
  floor: read('bg-secondary', '#1D1C1A'),
  ink: read('text-primary', '#F2EFEA'),
  quiet: read('text-secondary', '#9A958D'),
  covered: coveredColor(),
});
