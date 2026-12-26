/** Canvas helpers. Only these tones exist on a screen: bone at a few strengths, and HIT. */
import { BONE, HIT, SCREEN, SCREEN_SIDE } from './plates';
import { toPos, fromPos } from './units';

export const tone = (alpha = 1) => `rgba(242, 239, 234, ${alpha})`;
export const hit = (alpha = 1) => `rgba(229, 73, 46, ${alpha})`;
export { BONE, HIT, SCREEN, SCREEN_SIDE };

export const FMIN = 20;
export const FMAX = 20000;
export const freqX = (hz, w) => toPos(hz, FMIN, FMAX, 'log') * w;
export const xFreq = (x, w) => fromPos(x / w, FMIN, FMAX, 'log');
export const dbY = (db, h, top = 0, bottom = -60) => ((top - db) / (top - bottom)) * h;

export function text(ctx, str, x, y, { align = 'left', alpha = 0.55, size = 11, weight = 500, color } = {}) {
  ctx.font = `${weight} ${size}px "Archivo Variable", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color || tone(alpha);
  ctx.fillText(str, x, y);
}

export function line(ctx, x1, y1, x2, y2, style = tone(0.12), width = 1) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/** Line through y values, one per step across the width. fn(x) returns y. */
export function curve(ctx, w, fn, style = tone(), width = 2, step = 2) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let x = 0; x <= w; x += step) x ? ctx.lineTo(x, fn(x)) : ctx.moveTo(0, fn(0));
  ctx.stroke();
}

export function dbGrid(ctx, w, h, marks, top = 0, bottom = -60, labelX = 8) {
  for (const db of marks) {
    const y = dbY(db, h, top, bottom);
    line(ctx, 0, y, w, y, tone(0.09));
    text(ctx, String(db), labelX, y - 4, { alpha: 0.4 });
  }
}

export function freqGrid(ctx, w, h, marks = [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
  for (const hz of marks) {
    const x = freqX(hz, w);
    line(ctx, x, 0, x, h, tone(0.09));
    text(ctx, hz >= 1000 ? `${hz / 1000}k` : String(hz), x + 4, h - 7, { alpha: 0.4 });
  }
}

/** Filled output spectrum behind a curve. Pass signal.freq() and signal.binHz. */
export function spectrum(ctx, w, h, bins, binHz, { top = -10, bottom = -100, fill = tone(0.16) } = {}) {
  if (!bins) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 2) {
    const lo = Math.max(1, Math.floor(xFreq(x, w) / binHz));
    const hi = Math.min(bins.length - 1, Math.max(lo, Math.floor(xFreq(x + 2, w) / binHz)));
    let max = -200;
    if (hi === lo) {
      // Fewer bins than pixels down here: slope between them instead of drawing steps
      const at = Math.max(0, xFreq(x, w) / binHz);
      const i = Math.min(bins.length - 2, Math.floor(at));
      max = bins[i] + (bins[i + 1] - bins[i]) * (at - i);
    } else for (let i = lo; i <= hi; i++) if (bins[i] > max) max = bins[i];
    ctx.lineTo(x, Math.min(h, Math.max(0, dbY(max, h, top, bottom))));
  }
  ctx.lineTo(w, h);
  ctx.fill();
}
