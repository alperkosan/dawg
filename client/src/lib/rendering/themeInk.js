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

/** The user's own colour, made to stand out: brighter in the dark, deeper on light */
export const vivid = (value, by = 42) => (onLight() ? Math.round(value * 0.62) : Math.min(255, value + by));
