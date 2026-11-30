/**
 * DAWG Unified Studio Cursor System
 *
 * Single source of truth for bespoke, theme-synced hardware-DAW cursors across
 * Arrangement V2, Piano Roll V7, Channel Rack, Sample Editor V3, Mixer, Plugins,
 * Automation Lanes, Controls, and Workspace chrome.
 *
 * - Every cursor is a crisp 24x24 vector SVG with dual-tone obsidian/ivory contrast
 *   plus subtle theme-synced Zenith micro-accents (legible on both dark & bright surfaces).
 * - ThemeProvider calls applyThemeCursors() synchronously before paint on every
 *   theme load/switch/edit so all cursors react instantly to any active theme.
 * - Components use CURSORS.<semantic> and setGlobalCursor()/clearGlobalCursor()
 *   so identical operations ALWAYS share the exact same studio cursor everywhere.
 */

export const CURSORS = {
  default: 'var(--dawg-cursor-default, default)',
  pointer: 'var(--dawg-cursor-pointer, pointer)',
  text: 'var(--dawg-cursor-text, text)',
  grab: 'var(--dawg-cursor-grab, grab)',
  grabbing: 'var(--dawg-cursor-grabbing, grabbing)',
  move: 'var(--dawg-cursor-move, move)',
  copy: 'var(--dawg-cursor-copy, copy)',
  crosshair: 'var(--dawg-cursor-crosshair, crosshair)',
  resizeEW: 'var(--dawg-cursor-resize-ew, ew-resize)',
  resizeW: 'var(--dawg-cursor-resize-w, w-resize)',
  resizeE: 'var(--dawg-cursor-resize-e, e-resize)',
  resizeNS: 'var(--dawg-cursor-resize-ns, ns-resize)',
  resizeCol: 'var(--dawg-cursor-resize-col, col-resize)',
  draw: 'var(--dawg-cursor-draw, crosshair)',
  erase: 'var(--dawg-cursor-erase, crosshair)',
  slice: 'var(--dawg-cursor-slice, col-resize)',
  fade: 'var(--dawg-cursor-fade, col-resize)',
  gain: 'var(--dawg-cursor-gain, ns-resize)',
  slide: 'var(--dawg-cursor-slide, alias)',
  notAllowed: 'var(--dawg-cursor-not-allowed, not-allowed)',
  wait: 'var(--dawg-cursor-wait, wait)',
  zoom: 'var(--dawg-cursor-zoom, zoom-in)',
};

const CURSOR_CSS_VAR_BY_KEY = {
  default: '--dawg-cursor-default',
  pointer: '--dawg-cursor-pointer',
  text: '--dawg-cursor-text',
  grab: '--dawg-cursor-grab',
  grabbing: '--dawg-cursor-grabbing',
  move: '--dawg-cursor-move',
  copy: '--dawg-cursor-copy',
  crosshair: '--dawg-cursor-crosshair',
  resizeEW: '--dawg-cursor-resize-ew',
  resizeW: '--dawg-cursor-resize-w',
  resizeE: '--dawg-cursor-resize-e',
  resizeNS: '--dawg-cursor-resize-ns',
  resizeCol: '--dawg-cursor-resize-col',
  draw: '--dawg-cursor-draw',
  erase: '--dawg-cursor-erase',
  slice: '--dawg-cursor-slice',
  fade: '--dawg-cursor-fade',
  gain: '--dawg-cursor-gain',
  slide: '--dawg-cursor-slide',
  notAllowed: '--dawg-cursor-not-allowed',
  wait: '--dawg-cursor-wait',
  zoom: '--dawg-cursor-zoom',
};

const CURSOR_FALLBACK_BY_KEY = {
  default: 'default',
  pointer: 'pointer',
  text: 'text',
  grab: 'grab',
  grabbing: 'grabbing',
  move: 'move',
  copy: 'copy',
  crosshair: 'crosshair',
  resizeEW: 'ew-resize',
  resizeW: 'w-resize',
  resizeE: 'e-resize',
  resizeNS: 'ns-resize',
  resizeCol: 'col-resize',
  draw: 'crosshair',
  erase: 'crosshair',
  slice: 'col-resize',
  fade: 'col-resize',
  gain: 'ns-resize',
  slide: 'alias',
  notAllowed: 'not-allowed',
  wait: 'wait',
  zoom: 'zoom-in',
};

function sanitizeColor(value, fallback) {
  if (!value || typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return trimmed;
  if (/^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/.test(trimmed)) return trimmed;
  return fallback;
}

function encodeSvgCursor(svgBody, hotX, hotY, fallback) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">${svgBody}</svg>`;
  const encoded = encodeURIComponent(svg)
    .replace(/'/g, '%27')
    .replace(/"/g, '%22');
  return `url("data:image/svg+xml,${encoded}") ${hotX} ${hotY}, ${fallback}`;
}

/**
 * Resolve cursor palette from active Zenith theme tokens.
 * Keeps obsidian core & high-contrast ivory rim so every cursor pops cleanly
 * over dark canvases, bright clips, and accent buttons alike.
 */
export function resolveCursorPalette(tokens = {}) {
  const halo = '#050609';
  const core = sanitizeColor(tokens.bgTertiary || tokens['bg-tertiary'], '#14151D');
  const ink = sanitizeColor(tokens.textPrimary || tokens['text-primary'], '#F2EFEA');
  const muted = sanitizeColor(tokens.textSecondary || tokens['text-secondary'], '#9A958D');
  const warm = sanitizeColor(tokens.accentWarm || tokens['accent-warm'], '#D99B43');
  const cool = sanitizeColor(tokens.accentCool || tokens['accent-cool'], '#F2EFEA');
  const hot = sanitizeColor(tokens.accentHot || tokens['accent-hot'] || tokens.error, '#D9462F');
  const success = sanitizeColor(tokens.success, '#44C77B');
  const info = sanitizeColor(tokens.info, '#7896C8');

  return { halo, core, ink, muted, warm, cool, hot, success, info };
}

/**
 * Generate the full set of themed SVG cursor values.
 * Returns Record<cursorKey, { cssVar, value, svg, hotX, hotY, fallback }>.
 */
export function buildThemeCursorDefinitions(tokens = {}) {
  const p = resolveCursorPalette(tokens);

  const specs = {
    // 1. Machined Studio Arrow — architectural dark obsidian core + crisp ivory bevel
    default: {
      hotX: 4,
      hotY: 2,
      svg:
        `<path d="M4 2.5L4 19.2L8.6 15.1L11.7 21.1L14.2 19.9L11.1 13.9L17.2 13.6Z" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round"/>` +
        `<path d="M4 2.5L4 19.2L8.6 15.1L11.7 21.1L14.2 19.9L11.1 13.9L17.2 13.6Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.35" stroke-linejoin="round"/>` +
        `<path d="M5.6 5.8L5.6 15.2L8.3 12.8" stroke="${p.ink}" stroke-width="0.7" stroke-opacity="0.32" stroke-linecap="round" stroke-linejoin="round"/>`,
    },

    // 2. Refined Studio Pointer Hand — slim dark-obsidian silhouette + crisp finger joints + warm trigger tip
    pointer: {
      hotX: 9,
      hotY: 2,
      svg:
        `<path d="M8.5 2.5V11.2L6.6 9.8C5.8 9.2 4.7 9.4 4.2 10.2C3.8 10.9 4 11.8 4.6 12.4L9.2 17.8C10 18.8 11.2 19.4 12.5 19.4H15.4C17.8 19.4 19.5 17.6 19.5 15.2V11.1C19.5 10.1 18.7 9.4 17.8 9.4C17.4 9.4 17 9.5 16.7 9.8V9.2C16.7 8.3 15.9 7.6 15 7.6C14.5 7.6 14 7.8 13.7 8.2V7.6C13.7 6.7 13 6 12.1 6C11.5 6 11 6.3 10.7 6.7V2.5C10.7 1.7 10.2 1.2 9.6 1.2C9 1.2 8.5 1.7 8.5 2.5Z" stroke="${p.halo}" stroke-width="2.5" stroke-linejoin="round"/>` +
        `<path d="M8.5 2.5V11.2L6.6 9.8C5.8 9.2 4.7 9.4 4.2 10.2C3.8 10.9 4 11.8 4.6 12.4L9.2 17.8C10 18.8 11.2 19.4 12.5 19.4H15.4C17.8 19.4 19.5 17.6 19.5 15.2V11.1C19.5 10.1 18.7 9.4 17.8 9.4C17.4 9.4 17 9.5 16.7 9.8V9.2C16.7 8.3 15.9 7.6 15 7.6C14.5 7.6 14 7.8 13.7 8.2V7.6C13.7 6.7 13 6 12.1 6C11.5 6 11 6.3 10.7 6.7V2.5C10.7 1.7 10.2 1.2 9.6 1.2C9 1.2 8.5 1.7 8.5 2.5Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.3" stroke-linejoin="round"/>` +
        `<path d="M11.6 10.6V13.2M14.3 10.6V13.2M16.7 11.1V13.2" stroke="${p.ink}" stroke-width="0.9" stroke-opacity="0.45" stroke-linecap="round"/>` +
        `<circle cx="9.6" cy="3.1" r="1.05" fill="${p.warm}"/>`,
    },

    // 3. Precision Studio I-Beam — crisp thin stem + subtle warm center tick
    text: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M9 4H15M9 20H15M12 4V20" stroke="${p.halo}" stroke-width="3.2" stroke-linecap="round"/>` +
        `<path d="M9 4H15M9 20H15M12 4V20" stroke="${p.ink}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<path d="M10.2 12H13.8" stroke="${p.warm}" stroke-width="1.4" stroke-linecap="round"/>`,
    },

    // 4. Open Tactile Studio Hand (draggable clip/note/track/FX/pan ready)
    grab: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M8.5 11.5V6.4C8.5 5.6 9.1 5 9.8 5C10.5 5 11 5.6 11 6.4V10.2V4.7C11 3.9 11.6 3.3 12.3 3.3C13 3.3 13.6 3.9 13.6 4.7V10.2V5.8C13.6 5 14.2 4.4 14.9 4.4C15.6 4.4 16.2 5 16.2 5.8V10.8V7.6C16.2 6.8 16.8 6.2 17.5 6.2C18.2 6.2 18.8 6.8 18.8 7.6V14.1C18.8 17.3 16.3 19.6 13.1 19.6H11.5C9.9 19.6 8.5 18.8 7.6 17.5L5.2 13.8C4.7 13 4.9 12 5.6 11.5C6.3 11 7.2 11.1 7.8 11.7L8.5 12.4V11.5Z" stroke="${p.halo}" stroke-width="2.4" stroke-linejoin="round"/>` +
        `<path d="M8.5 11.5V6.4C8.5 5.6 9.1 5 9.8 5C10.5 5 11 5.6 11 6.4V10.2V4.7C11 3.9 11.6 3.3 12.3 3.3C13 3.3 13.6 3.9 13.6 4.7V10.2V5.8C13.6 5 14.2 4.4 14.9 4.4C15.6 4.4 16.2 5 16.2 5.8V10.8V7.6C16.2 6.8 16.8 6.2 17.5 6.2C18.2 6.2 18.8 6.8 18.8 7.6V14.1C18.8 17.3 16.3 19.6 13.1 19.6H11.5C9.9 19.6 8.5 18.8 7.6 17.5L5.2 13.8C4.7 13 4.9 12 5.6 11.5C6.3 11 7.2 11.1 7.8 11.7L8.5 12.4V11.5Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.25" stroke-linejoin="round"/>`,
    },

    // 5. Closed Grip Studio Hand (ivory rim stays crisp over amber clips + warm inner lock hub)
    grabbing: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M8.2 11.2V8.6C8.2 7.7 8.9 7 9.8 7C10.4 7 10.9 7.3 11.2 7.8C11.5 7.2 12.1 6.8 12.8 6.8C13.5 6.8 14.1 7.2 14.3 7.8C14.6 7.3 15.2 7 15.8 7C16.7 7 17.4 7.7 17.4 8.6V9.2C18.2 9.3 18.8 10 18.8 10.9V14C18.8 17.1 16.4 19.4 13.3 19.4H11.4C9.8 19.4 8.4 18.6 7.5 17.3L5.6 14.4C5.1 13.6 5.3 12.5 6.1 12C6.8 11.6 7.6 11.7 8.2 12.3V11.2Z" stroke="${p.halo}" stroke-width="2.5" stroke-linejoin="round"/>` +
        `<path d="M8.2 11.2V8.6C8.2 7.7 8.9 7 9.8 7C10.4 7 10.9 7.3 11.2 7.8C11.5 7.2 12.1 6.8 12.8 6.8C13.5 6.8 14.1 7.2 14.3 7.8C14.6 7.3 15.2 7 15.8 7C16.7 7 17.4 7.7 17.4 8.6V9.2C18.2 9.3 18.8 10 18.8 10.9V14C18.8 17.1 16.4 19.4 13.3 19.4H11.4C9.8 19.4 8.4 18.6 7.5 17.3L5.6 14.4C5.1 13.6 5.3 12.5 6.1 12C6.8 11.6 7.6 11.7 8.2 12.3V11.2Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.35" stroke-linejoin="round"/>` +
        `<path d="M11 8.8V11.1M14.2 8.8V11.1" stroke="${p.ink}" stroke-width="0.95" stroke-opacity="0.5" stroke-linecap="round"/>` +
        `<circle cx="12.6" cy="14.2" r="1.75" fill="${p.warm}"/>`,
    },

    // 6. 4-Way Precision Compass (floating windows & 2D spatial drag)
    move: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M12 2.5L9.2 5.8H14.8L12 2.5ZM12 21.5L9.2 18.2H14.8L12 21.5ZM2.5 12L5.8 9.2V14.8L2.5 12ZM21.5 12L18.2 9.2V14.8L21.5 12ZM12 5.5V18.5M5.5 12H18.5" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M12 5.5V18.5M5.5 12H18.5" stroke="${p.ink}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<path d="M12 2.5L9.3 5.7H14.7L12 2.5ZM12 21.5L9.3 18.3H14.7L12 21.5ZM2.5 12L5.7 9.3V14.7L2.5 12ZM21.5 12L18.3 9.3V14.7L21.5 12Z" fill="${p.ink}"/>` +
        `<circle cx="12" cy="12" r="2.1" fill="${p.core}" stroke="${p.cool}" stroke-width="1.15"/>`,
    },

    // 7. Alt+Drag Clone Pointer — machined arrow + emerald + chip
    copy: {
      hotX: 4,
      hotY: 2,
      svg:
        `<path d="M4 2.5L4 17.5L8 13.8L10.6 18.8L12.7 17.8L10.1 12.8L15.4 12.5Z" stroke="${p.halo}" stroke-width="2.4" stroke-linejoin="round"/>` +
        `<path d="M4 2.5L4 17.5L8 13.8L10.6 18.8L12.7 17.8L10.1 12.8L15.4 12.5Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.3" stroke-linejoin="round"/>` +
        `<rect x="13.2" y="13.2" width="9.2" height="9.2" rx="2.4" fill="${p.core}" stroke="${p.halo}" stroke-width="1.8"/>` +
        `<rect x="13.2" y="13.2" width="9.2" height="9.2" rx="2.4" fill="${p.core}" stroke="${p.success}" stroke-width="1.15"/>` +
        `<path d="M17.8 15.5V20.1M15.5 17.8H20.1" stroke="${p.success}" stroke-width="1.6" stroke-linecap="round"/>`,
    },

    // 8. Horizontal Trim / Resize Both (clip edges, waveform markers, horizontal sliders)
    resizeEW: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M12 5.5V18.5M3.2 12L7.2 8.4V15.6L3.2 12ZM20.8 12L16.8 8.4V15.6L20.8 12ZM7 12H17" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M6.8 12H17.2" stroke="${p.ink}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<path d="M3.2 12L7.2 8.6V15.4L3.2 12ZM20.8 12L16.8 8.6V15.4L20.8 12Z" fill="${p.ink}"/>` +
        `<path d="M12 5.5V18.5" stroke="${p.warm}" stroke-width="1.8" stroke-linecap="round"/>`,
    },

    // 9. Left-Edge Trim Bracket (note start / clip left trim)
    resizeW: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M15.5 5.5V18.5M4.5 12L9.2 8.1V15.9L4.5 12ZM9 12H15.5" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M8.8 12H15.2" stroke="${p.ink}" stroke-width="1.4" stroke-linecap="round"/>` +
        `<path d="M4.5 12L9.2 8.3V15.7L4.5 12Z" fill="${p.ink}"/>` +
        `<path d="M15.5 5.5V18.5" stroke="${p.warm}" stroke-width="2" stroke-linecap="round"/>`,
    },

    // 10. Right-Edge Trim Bracket (note end / clip right trim)
    resizeE: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M8.5 5.5V18.5M19.5 12L14.8 8.1V15.9L19.5 12ZM8.5 12H15" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M8.8 12H15.2" stroke="${p.ink}" stroke-width="1.4" stroke-linecap="round"/>` +
        `<path d="M19.5 12L14.8 8.3V15.7L19.5 12Z" fill="${p.ink}"/>` +
        `<path d="M8.5 5.5V18.5" stroke="${p.warm}" stroke-width="2" stroke-linecap="round"/>`,
    },

    // 11. Vertical Precision Fader / Knob Control (all Knobs, Faders, Mixer routes)
    resizeNS: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M5.5 12H18.5M12 3.2L8.4 7.2H15.6L12 3.2ZM12 20.8L8.4 16.8H15.6L12 20.8ZM12 7V17" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M12 6.8V17.2" stroke="${p.ink}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<path d="M12 3.2L8.6 7.2H15.4L12 3.2ZM12 20.8L8.6 16.8H15.4L12 20.8Z" fill="${p.ink}"/>` +
        `<path d="M6.2 12H17.8" stroke="${p.warm}" stroke-width="1.8" stroke-linecap="round"/>`,
    },

    // 12. Column Splitter / Time Selection (Workspace dividers & Piano Roll time select)
    resizeCol: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M10.4 4.8V19.2M13.6 4.8V19.2M3 12L6.8 8.6V15.4L3 12ZM21 12L17.2 8.6V15.4L21 12Z" stroke="${p.halo}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M10.4 4.8V19.2M13.6 4.8V19.2" stroke="${p.info}" stroke-width="1.5" stroke-linecap="round"/>` +
        `<path d="M3 12L6.8 8.8V15.2L3 12ZM21 12L17.2 8.8V15.2L21 12Z" fill="${p.ink}"/>`,
    },

    // 13. Studio Drafting Stylus / Draw Pen (Arrangement Draw + Piano Roll Paint Brush)
    draw: {
      hotX: 4,
      hotY: 20,
      svg:
        `<path d="M4.2 19.8L6.1 13.9L16.3 3.7C17 3 18.2 3 18.9 3.7L20.3 5.1C21 5.8 21 7 20.3 7.7L10.1 17.9L4.2 19.8Z" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round"/>` +
        `<path d="M4.2 19.8L6.1 13.9L16.3 3.7C17 3 18.2 3 18.9 3.7L20.3 5.1C21 5.8 21 7 20.3 7.7L10.1 17.9L4.2 19.8Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.3" stroke-linejoin="round"/>` +
        `<path d="M14.3 5.7L18.3 9.7" stroke="${p.warm}" stroke-width="1.45"/>` +
        `<path d="M4.2 19.8L6.2 13.8L10.2 17.8L4.2 19.8Z" fill="${p.warm}"/>` +
        `<circle cx="4.2" cy="19.8" r="1.15" fill="${p.ink}"/>`,
    },

    // 14. Nocturnal Crimson Precision Eraser (Arrangement Delete/Sweep-Erase + Piano Roll Eraser)
    erase: {
      hotX: 6,
      hotY: 18,
      svg:
        `<path d="M5.4 18.6L11.5 18.6L20 10.1C20.8 9.3 20.8 8.1 20 7.3L16.7 4C15.9 3.2 14.7 3.2 13.9 4L4.2 13.7C3.4 14.5 3.4 15.7 4.2 16.5L5.4 18.6Z" stroke="${p.halo}" stroke-width="2.6" stroke-linejoin="round"/>` +
        `<path d="M5.4 18.6L11.5 18.6L20 10.1C20.8 9.3 20.8 8.1 20 7.3L16.7 4C15.9 3.2 14.7 3.2 13.9 4L4.2 13.7C3.4 14.5 3.4 15.7 4.2 16.5L5.4 18.6Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.3" stroke-linejoin="round"/>` +
        `<path d="M8.8 9.1L14.9 15.2" stroke="${p.ink}" stroke-width="1.1" stroke-opacity="0.7"/>` +
        `<path d="M4.3 13.8L8.8 9.2L14.8 15.2L11.4 18.6H5.5L4.3 16.4C3.6 15.6 3.6 14.5 4.3 13.8Z" fill="${p.hot}" fill-opacity="0.92"/>` +
        `<path d="M4 20.4H14.5" stroke="${p.halo}" stroke-width="2.4" stroke-linecap="round"/>` +
        `<path d="M4 20.4H14.5" stroke="${p.hot}" stroke-width="1.3" stroke-linecap="round"/>`,
    },

    // 15. Studio Precision Razor / Slice Blade (Arrangement Split + Piano Roll Chopper + Sample Slice)
    slice: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M12 2.2V21.8" stroke="${p.halo}" stroke-width="2.6" stroke-linecap="round"/>` +
        `<path d="M12 2.2V21.8" stroke="${p.hot}" stroke-width="1.2" stroke-dasharray="2.4 2" stroke-linecap="round"/>` +
        `<path d="M12 12L19.6 3.8L21.5 6.6L14.5 14.4L12 12Z" stroke="${p.halo}" stroke-width="2.5" stroke-linejoin="round"/>` +
        `<path d="M12 12L19.6 3.8L21.5 6.6L14.5 14.4L12 12Z" fill="${p.core}" stroke="${p.ink}" stroke-width="1.3" stroke-linejoin="round"/>` +
        `<path d="M12.3 11.8L18.4 5.4" stroke="${p.warm}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<circle cx="12" cy="12" r="1.5" fill="${p.ink}" stroke="${p.halo}" stroke-width="0.9"/>`,
    },

    // 16. Open-Center CAD Precision Reticle (Lasso, XYPad, Curves, Automation Draw)
    crosshair: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M12 2.5V8M12 16V21.5M2.5 12H8M16 12H21.5" stroke="${p.halo}" stroke-width="3" stroke-linecap="round"/>` +
        `<path d="M12 2.5V8M12 16V21.5M2.5 12H8M16 12H21.5" stroke="${p.ink}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<circle cx="12" cy="12" r="1.5" fill="${p.info}" stroke="${p.halo}" stroke-width="0.9"/>`,
    },

    // 17. Audio Fade Curve Handle (Arrangement Fade In / Fade Out)
    fade: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M4.5 18C6.5 10.5 12 6.5 19.5 6" stroke="${p.halo}" stroke-width="3.4" stroke-linecap="round"/>` +
        `<path d="M4.5 18C6.5 10.5 12 6.5 19.5 6" stroke="${p.warm}" stroke-width="1.7" stroke-linecap="round"/>` +
        `<path d="M5 6.5L8.2 4.2V8.8L5 6.5ZM19 17.5L15.8 15.2V19.8L19 17.5Z" stroke="${p.halo}" stroke-width="2" stroke-linejoin="round"/>` +
        `<path d="M5 6.5L8.2 4.2V8.8L5 6.5ZM19 17.5L15.8 15.2V19.8L19 17.5Z" fill="${p.ink}"/>` +
        `<circle cx="11.6" cy="10.2" r="1.6" fill="${p.core}" stroke="${p.ink}" stroke-width="1.15"/>`,
    },

    // 18. Audio Clip Gain Handle (Vertical dB Adjustment)
    gain: {
      hotX: 12,
      hotY: 12,
      svg:
        `<path d="M12 3L8.8 6.8H15.2L12 3ZM12 21L8.8 17.2H15.2L12 21ZM4.5 12H8L9.6 9.2L12 14.8L14.4 9.6L16 12H19.5" stroke="${p.halo}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="M12 3L8.8 6.8H15.2L12 3ZM12 21L8.8 17.2H15.2L12 21Z" fill="${p.ink}"/>` +
        `<path d="M4.5 12H8L9.6 9.2L12 14.8L14.4 9.6L16 12H19.5" stroke="${p.success}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`,
    },

    // 19. Pitch Slide / Warp Glide (Piano Roll Slide + Sample Editor Warp)
    slide: {
      hotX: 4,
      hotY: 20,
      svg:
        `<path d="M4.5 19.5C9.5 18.5 13 14.2 18.5 5.8M13.4 6.2H18.8V11.6" stroke="${p.halo}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M4.5 19.5C9.5 18.5 13 14.2 18.5 5.8" stroke="${p.info}" stroke-width="1.65" stroke-linecap="round"/>` +
        `<path d="M13.6 6.2H18.8V11.4" stroke="${p.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="4.5" cy="19.5" r="1.5" fill="${p.ink}" stroke="${p.halo}" stroke-width="0.9"/>`,
    },

    // 20. Refined Disabled / Locked Ring (never blinding OS bright red)
    notAllowed: {
      hotX: 12,
      hotY: 12,
      svg:
        `<circle cx="12" cy="12" r="7.5" fill="${p.core}" fill-opacity="0.82" stroke="${p.halo}" stroke-width="2.6"/>` +
        `<circle cx="12" cy="12" r="7.5" stroke="${p.muted}" stroke-width="1.45"/>` +
        `<path d="M6.9 17.1L17.1 6.9" stroke="${p.hot}" stroke-width="1.65" stroke-linecap="round"/>`,
    },

    // 21. Studio Processing / Wait Ring
    wait: {
      hotX: 12,
      hotY: 12,
      svg:
        `<circle cx="12" cy="12" r="7.2" fill="${p.core}" fill-opacity="0.72" stroke="${p.halo}" stroke-width="2.6"/>` +
        `<circle cx="12" cy="12" r="7.2" stroke="${p.muted}" stroke-width="1.35" stroke-opacity="0.6"/>` +
        `<path d="M12 4.8A7.2 7.2 0 0 1 19.2 12" stroke="${p.warm}" stroke-width="1.9" stroke-linecap="round"/>` +
        `<circle cx="12" cy="12" r="1.5" fill="${p.ink}"/>`,
    },

    // 22. Precision Zoom Loupe
    zoom: {
      hotX: 10,
      hotY: 10,
      svg:
        `<circle cx="10.2" cy="10.2" r="6.2" fill="${p.core}" fill-opacity="0.72" stroke="${p.halo}" stroke-width="2.5"/>` +
        `<path d="M15 15L20 20" stroke="${p.halo}" stroke-width="3.2" stroke-linecap="round"/>` +
        `<circle cx="10.2" cy="10.2" r="6.2" stroke="${p.ink}" stroke-width="1.35"/>` +
        `<path d="M15 15L20 20" stroke="${p.ink}" stroke-width="1.7" stroke-linecap="round"/>` +
        `<path d="M10.2 7.6V12.8M7.6 10.2H12.8" stroke="${p.cool}" stroke-width="1.3" stroke-linecap="round"/>`,
    },
  };

  const out = {};
  Object.entries(specs).forEach(([key, spec]) => {
    const cssVar = CURSOR_CSS_VAR_BY_KEY[key];
    const fallback = CURSOR_FALLBACK_BY_KEY[key] || 'default';
    out[key] = {
      cssVar,
      hotX: spec.hotX,
      hotY: spec.hotY,
      fallback,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">${spec.svg}</svg>`,
      value: encodeSvgCursor(spec.svg, spec.hotX, spec.hotY, fallback),
    };
  });
  return out;
}

/**
 * Synchronously write all --dawg-cursor-* variables onto documentElement (:root).
 * Called inside ThemeProvider's useLayoutEffect on mount and every theme change.
 */
export function applyThemeCursors(root, tokens = {}) {
  if (!root || !root.style) return null;
  const defs = buildThemeCursorDefinitions(tokens);
  Object.values(defs).forEach(({ cssVar, value }) => {
    root.style.setProperty(cssVar, value);
  });
  return defs;
}

/**
 * Map a legacy/native cursor keyword or semantic key to a unified CURSORS token.
 */
export function getCursorCssValue(key = 'default') {
  if (!key) return CURSORS.default;
  if (CURSORS[key]) return CURSORS[key];
  const aliasMap = {
    'ew-resize': CURSORS.resizeEW,
    'w-resize': CURSORS.resizeW,
    'e-resize': CURSORS.resizeE,
    'ns-resize': CURSORS.resizeNS,
    'row-resize': CURSORS.resizeNS,
    'col-resize': CURSORS.resizeCol,
    'not-allowed': CURSORS.notAllowed,
    'resize-left': CURSORS.resizeW,
    'resize-right': CURSORS.resizeE,
    'resize-both': CURSORS.resizeEW,
    alias: CURSORS.slide,
    'zoom-in': CURSORS.zoom,
    'zoom-out': CURSORS.zoom,
    paintBrush: CURSORS.draw,
    'paint-premium': CURSORS.draw,
    eraser: CURSORS.erase,
    'erase-premium': CURSORS.erase,
    delete: CURSORS.erase,
    split: CURSORS.slice,
    chopper: CURSORS.slice,
    'slice-premium': CURSORS.slice,
    'slide-premium': CURSORS.slide,
  };
  return aliasMap[key] || CURSORS.default;
}

/**
 * Lock global cursor on document.body during continuous drag gestures
 * (knobs, faders, sliders, splitters, route controls) so hovering over child elements
 * never flickers back to a button cursor.
 */
export function setGlobalCursor(key = 'default') {
  if (typeof document === 'undefined' || !document.body) return;
  const normalized = CURSOR_CSS_VAR_BY_KEY[key]
    ? key
    : ({
        'ns-resize': 'resizeNS',
        'ew-resize': 'resizeEW',
        'w-resize': 'resizeW',
        'e-resize': 'resizeE',
        'col-resize': 'resizeCol',
        'not-allowed': 'notAllowed',
      }[key] || 'default');
  document.body.setAttribute('data-dawg-cursor', normalized);
  document.body.style.cursor = CURSORS[normalized] || CURSORS.default;
}

/**
 * Release global drag cursor lock cleanly.
 */
export function clearGlobalCursor() {
  if (typeof document === 'undefined' || !document.body) return;
  document.body.removeAttribute('data-dawg-cursor');
  document.body.style.cursor = '';
}
