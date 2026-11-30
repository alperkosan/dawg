import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

/**
 * Automatically maps standard CSS cursor keywords across all stylesheets and
 * Tailwind utilities to DAWG's unified theme-synced --dawg-cursor-* system,
 * while preserving explicit var(--dawg-cursor-*), url(...), none, and inherit.
 */
const DAWG_CURSOR_KEYWORD_MAP = {
  default: 'var(--dawg-cursor-default, default)',
  pointer: 'var(--dawg-cursor-pointer, pointer)',
  text: 'var(--dawg-cursor-text, text)',
  grab: 'var(--dawg-cursor-grab, grab)',
  grabbing: 'var(--dawg-cursor-grabbing, grabbing)',
  move: 'var(--dawg-cursor-move, move)',
  copy: 'var(--dawg-cursor-copy, copy)',
  crosshair: 'var(--dawg-cursor-crosshair, crosshair)',
  'ew-resize': 'var(--dawg-cursor-resize-ew, ew-resize)',
  'w-resize': 'var(--dawg-cursor-resize-w, w-resize)',
  'e-resize': 'var(--dawg-cursor-resize-e, e-resize)',
  'ns-resize': 'var(--dawg-cursor-resize-ns, ns-resize)',
  'row-resize': 'var(--dawg-cursor-resize-ns, row-resize)',
  'col-resize': 'var(--dawg-cursor-resize-col, col-resize)',
  'not-allowed': 'var(--dawg-cursor-not-allowed, not-allowed)',
  wait: 'var(--dawg-cursor-wait, wait)',
  alias: 'var(--dawg-cursor-slide, alias)',
  'zoom-in': 'var(--dawg-cursor-zoom, zoom-in)',
  'zoom-out': 'var(--dawg-cursor-zoom, zoom-out)',
};

const dawgThemedCursors = () => ({
  postcssPlugin: 'dawg-themed-cursors',
  Declaration(decl) {
    if (decl.prop !== 'cursor') return;
    const raw = decl.value.trim();
    if (raw.includes('var(') || raw.includes('url(')) return;
    const mapped = DAWG_CURSOR_KEYWORD_MAP[raw.toLowerCase()];
    if (mapped) {
      decl.value = mapped;
    }
  },
});
dawgThemedCursors.postcss = true;

export default {
  plugins: [
    tailwindcss(),
    dawgThemedCursors(),
    autoprefixer(),
  ],
};
