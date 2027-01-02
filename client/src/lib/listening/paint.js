/** The picture of a sound: time to the right in bars, pitch upwards in notes. Used by the window in the studio and by `scripts/studio`. */
import { STEPS, secondOf, stepSeconds } from './grid.js';
import { clamp } from './numbers.js';
import { hzOf, nameOf, noteOf } from './pitch.js';
import { ROWS, SILENT, rowOf } from './soundMap.js';

export const SCREEN = [23, 21, 18], BONE = [242, 239, 234], MORE = [240, 120, 62], LESS = [86, 156, 232];
const RANGE = 54; // dB from the loudest to what is as dark as the screen
const MARGIN = { left: 78, bottom: 20 };
const rgba = ([r, g, b], a = 1) => `rgba(${r}, ${g}, ${b}, ${a})`;

/** From the screen over brown and orange to bone: the same order in grey, so it can be read without colours. */
const HEAT = [[0, SCREEN], [0.3, [74, 44, 42]], [0.55, [158, 72, 44]], [0.78, [226, 148, 72]], [1, [252, 240, 214]]];
const heat = (v) => { for (let i = 1; i < HEAT.length; i++) if (v <= HEAT[i][0]) { const [a, from] = HEAT[i - 1], [b, to] = HEAT[i], t = (v - a) / (b - a); return from.map((c, k) => c + (to[k] - c) * t); } return HEAT[HEAT.length - 1][1]; };
/** 256 colours from silent to loud. */
export const HEATS = Array.from({ length: 256 }, (_, i) => heat(i / 255));

/** Where things are in the picture. `view`: { w, h, bar, bars, low, high } with notes for low and high. */
export function places({ w, h, bar, bars, low, high }) {
  const wide = w - MARGIN.left, tall = h - MARGIN.bottom;
  return {
    wide, tall, left: MARGIN.left,
    x: (at, step = 0) => MARGIN.left + (((at - bar) * STEPS + step) / (bars * STEPS)) * wide,
    y: (note) => tall - ((note - low) / (high - low)) * tall,
    /** @returns {{ bar, step, note }} what lies under a point; null beside the picture */
    at: (x, y) => { if (x < MARGIN.left || x > w || y < 0 || y > tall) return null; const steps = ((x - MARGIN.left) / wide) * bars * STEPS, over = Math.floor(steps / STEPS); return { bar: bar + over, step: steps - over * STEPS, note: low + (1 - y / tall) * (high - low) }; },
  };
}

/** The loudest of a map in a stretch of time and notes, dB. */
function loudest(map, from, to, low, high) {
  const a = clamp(Math.floor((from - map.from) / map.step), 0, map.columns - 1), b = clamp(Math.ceil((to - map.from) / map.step), a + 1, map.columns), r = clamp(Math.floor(low), 0, ROWS - 1), s = clamp(Math.ceil(high), r + 1, ROWS);
  let most = SILENT;
  for (let c = a; c < b; c++) for (let row = r; row < s; row++) { const v = map.level[c * ROWS + row]; if (v > most) most = v; }
  return most;
}

/**
 * @param {{ map, grid, bar, gain }} sound `gain` in dB is added to it
 * @param {{ map, grid, bar, gain }} [against] then the picture shows what the first has more or less of than this
 * @param {{ pixels?: number, firstStep?: number }} [how] `pixels`: width and height of one drawn square. `firstStep`: 1 for people, who count from there
 */
export function paintMap(ctx, view, sound, against = null, { pixels = 2, top = null, names = true, firstStep = 0 } = {}) {
  const { w, h, bar, bars, low, high } = view, { wide, tall, left, x, y } = places(view), columns = Math.ceil(wide / pixels), rows = Math.ceil(tall / pixels);
  ctx.fillStyle = rgba(SCREEN); ctx.fillRect(0, 0, w, h);
  const second = ({ grid, bar: own }, column) => secondOf(grid, own) + (column / columns) * bars * STEPS * stepSeconds(grid);
  const read = (one, extra) => {
    const out = new Float32Array(columns * rows);
    for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) {
      const a = rowOf(low + ((rows - r - 1) / rows) * (high - low)), b = rowOf(low + ((rows - r) / rows) * (high - low));
      out[c * rows + r] = loudest(one.map, second(one, c) - extra, second(one, c + 1) + extra, a - extra * 40, b + extra * 40) + (one.gain || 0);
    }
    return out;
  };
  const extra = against ? 0.015 : 0, mine = read(sound, extra), other = against && read(against, extra), of = against ? other : mine;
  let most = top ?? SILENT; if (top === null) for (const v of of) if (v > most) most = v;
  const canvas = ctx.canvas.ownerDocument.createElement('canvas'); canvas.width = columns; canvas.height = rows;
  const small = canvas.getContext('2d'), image = small.createImageData(columns, rows);
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) {
    const i = c * rows + r, loud = clamp((mine[i] - most + RANGE) / RANGE, 0, 1);
    let colour = HEATS[Math.round(loud * 255)];
    if (against) {
      const heard = clamp((Math.max(mine[i], other[i]) - most + RANGE - 8) / 24, 0, 1), off = mine[i] - other[i], amount = clamp((Math.abs(off) - 5) / 13, 0, 1) * heard;
      const grey = 30 + 50 * clamp((other[i] - most + RANGE) / RANGE, 0, 1);
      colour = (off > 0 ? MORE : LESS).map((v) => grey + (v - grey) * amount);
    }
    const at = 4 * (r * columns + c); for (let k = 0; k < 3; k++) image.data[at + k] = colour[k]; image.data[at + 3] = 255;
  }
  small.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false; ctx.drawImage(canvas, left, 0, wide, tall);

  ctx.font = '500 11px "Archivo Variable", system-ui, sans-serif'; ctx.textBaseline = 'middle';
  const line = (x1, y1, x2, y2, a) => { ctx.strokeStyle = rgba(BONE, a); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5); ctx.lineTo(Math.round(x2) + 0.5, Math.round(y2) + 0.5); ctx.stroke(); };
  for (let b = bar; b <= bar + bars; b++) {
    line(x(b), 0, x(b), tall, 0.4);
    if (b === bar + bars) break;
    for (let s = 1; s < STEPS; s++) if (s % 4 === 0 || (wide / bars / STEPS > 9)) line(x(b, s), 0, x(b, s), tall, s % 4 ? 0.07 : 0.17);
    ctx.fillStyle = rgba(BONE, 0.7); ctx.textAlign = 'left'; ctx.fillText(String(b), x(b) + 3, tall + 11);
    if (wide / bars > 150) for (let s = 4; s < STEPS; s += 4) { ctx.fillStyle = rgba(BONE, 0.45); ctx.fillText(`${b}.${s + firstStep}`, x(b, s) + 3, tall + 11); }
  }
  // Every key where there is room for its name, else the Cs; hertz beside them
  const room = tall / (high - low), every = names && room >= 11 ? 1 : 12;
  for (let note = Math.ceil(low); note < high; note++) {
    if (note % every) continue;
    const black = [1, 3, 6, 8, 10].includes(note % 12);
    line(left - 4, y(note), note % 12 ? left : w, y(note), note % 12 ? 0.25 : 0.16);
    ctx.textAlign = 'right'; ctx.fillStyle = rgba(BONE, black ? 0.45 : 0.75); ctx.fillText(nameOf(note), left - 7, y(note));
    if (note % 12 === 0 || room >= 22) { const hz = hzOf(note); ctx.textAlign = 'left'; ctx.fillStyle = rgba(BONE, 0.4); ctx.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : hz.toFixed(0), 4, y(note)); }
  }
  return most;
}

export const noteAtHz = noteOf;
