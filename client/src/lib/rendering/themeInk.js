import { globalStyleCache } from './StyleCache';

/**
 * Canvas counterparts of the fixed blacks and whites in the styles, so a drawing sits right on a
 * light theme as well as on a dark one.
 */
const read = (name, fallback) => globalStyleCache.get(`--zenith-${name}`) || fallback;

export const onLight = () => Number(read('shade', '1')) < 1;

/** What shading is made of: black in the dark; on light the theme's own ink, as black only greys it */
export const shadeRgb = () => (onLight() ? read('accent-cool-rgb', '0, 0, 0') : '0, 0, 0');

/** Ink is paler than black, so it takes a little more of it */
export const shadeStrength = () => Number(read('shade', '1')) * (onLight() ? 1.6 : 1);

/** A recess or a dimmed area */
export const shade = (alpha) => `rgba(${shadeRgb()}, ${alpha * shadeStrength()})`;

/** A faint wash that lifts something off its background */
export const lift = (alpha) => `rgba(${read('lift-rgb', '255, 255, 255')}, ${alpha})`;

/** Lettering and firm outlines */
export const ink = (alpha) => `rgba(${read('text-primary-rgb', '242, 239, 234')}, ${alpha})`;

/**
 * A line of a grid. Where the ground is light enough to be cut into it is a dark groove, which the eye
 * passes over; on a ground near black it can only be drawn on top.
 */
export const groove = (strength) => {
  const [r, g, b] = read('bg-primary-rgb', '0, 0, 0').split(',').map(Number);
  return !onLight() && r + g + b > 45 ? `rgba(0, 0, 0, ${Math.min(0.8, strength * 2.4)})` : ink(strength);
};

/** The user's own colour, made to stand out: brighter in the dark, deeper on light */
export const vivid = (value, by = 42) => (onLight() ? Math.round(value * 0.62) : Math.min(255, value + by));
