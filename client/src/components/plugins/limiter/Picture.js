/**
 * The whole song under its ceiling, and two bars of it from near. From the floor up: how it arrives and how it is now; above
 * the ceiling what was cut off, and in orange the hits that lost too much of it.
 */
import { CRUSHED } from '@/lib/audio/effects/limiter/rules';

export const INK = { floor: '#1b0c1c', above: '#321a33', was: '#96537f', now: '#efb4cd', clean: '#b9a9b6', cut: '#c99a78', crushed: '#ff9b26', bone: '#fbeedd', head: '#9fd8ff', line: 'rgba(251, 238, 221, .1)' };
const FONT = '"Archivo Variable", system-ui, sans-serif';
const MARK = 9; // dB that fill the space above the ceiling

/** Where the floor and the ceiling are, and how many pixels a level of 1 has */
export function measures(height, { size, notes, top, ceiling }) {
  const floor = height - (size === 'small' ? 0 : size === 'large' ? 22 : 17);
  if (notes) { const scale = (floor - 12) / top; return { floor, ceiling: floor - ceiling * scale, scale }; }
  const above = Math.round(size === 'small' ? 16 : Math.min(74, Math.max(34, floor * 0.235)));
  return { floor, ceiling: above, scale: (floor - above) / ceiling };
}

const highest = (list, x, width) => { let top = 0; for (let i = Math.floor((x * list.length) / width), end = Math.max(i + 1, Math.floor(((x + 1) * list.length) / width)); i < end; i++) if (list[i] > top) top = list[i]; return top; };

/**
 * scene: { size, notes, from, to (samples), bars, was, now, cut, hits, lost, kinds, ceiling (level), top, plain, even, harmed, near, rise, words }
 */
export function draw(g, width, height, scene) {
  const { size, notes, from, to, bars, was, now, cut, hits = [], lost = [], ceiling, plain, even, harmed, near, rise = 1, words = {} } = scene, m = measures(height, scene), x = (at) => ((at - from) / (to - from)) * width, small = size === 'small', large = size === 'large';
  g.clearRect(0, 0, width, height);
  g.fillStyle = INK.floor;
  g.fillRect(0, 0, width, height);
  g.fillStyle = INK.above;
  g.fillRect(0, 0, width, m.ceiling);

  // Bars. From far only as many numbers as there is room for
  g.font = `600 ${large ? 12.5 : 10.5}px ${FONT}`;
  g.textBaseline = 'middle';
  const every = near ? 1 : [1, 2, 4, 8, 16, 32, 64].find((n) => (n * width) / Math.max(1, bars.length) > 48) || 128;
  let written = -99;
  for (const bar of bars) {
    if (bar.at < from - 2 || bar.at > to - 2 || (bar.no - 1) % every) continue;
    const at = Math.round(x(bar.at));
    g.fillStyle = INK.line;
    g.fillRect(at, 0, 1, height);
    if (near) bar.beats.forEach((beat, i) => { const b = Math.round(x(beat)); if (beat >= to) return; g.fillStyle = INK.line; g.fillRect(b, 0, 1, height); if (!small) { g.fillStyle = 'rgba(251, 238, 221, .45)'; g.fillText(`${bar.no}.${i + 2}`, b + 4, height - (height - m.floor) / 2 + 0.5); } });
    if (!small && at < width - 22 && at - written > 30) { written = at; g.fillStyle = 'rgba(251, 238, 221, .62)'; g.fillText(bar.no, at + 4, height - (height - m.floor) / 2 + 0.5); }
  }

  if (was) for (let i = 0; i < width; i++) {
    const a = highest(was, i, width);
    if (plain) { // how it arrives, as loud as it is now
      const y = m.floor - a * even * m.scale;
      g.fillStyle = INK.clean;
      g.fillRect(i, Math.max(y, m.ceiling), 1, m.floor - Math.max(y, m.ceiling));
      if (y < m.ceiling) { g.globalAlpha = 0.5; g.fillRect(i, Math.max(3, y), 1, m.ceiling - Math.max(3, y)); g.globalAlpha = 1; }
      continue;
    }
    const n = now ? highest(now, i, width) : a, b = Math.min(a, n) + (n - Math.min(a, n)) * rise, y = Math.max(m.ceiling, m.floor - b * m.scale);
    if (now) { g.fillStyle = INK.now; g.fillRect(i, y, 1, m.floor - y); }
    if (!notes || !now) { const z = Math.max(m.ceiling, m.floor - Math.min(a, b) * m.scale); g.fillStyle = INK.was; g.fillRect(i, z, 1, m.floor - z); }
    if (notes && now) { const z = m.floor - a * m.scale; if (z < m.ceiling - 0.5) { g.fillStyle = harmed ? INK.crushed : INK.cut; g.fillRect(i, z, 1, m.ceiling - z); } }
  }

  if (!plain && !notes && cut) {
    const way = (m.ceiling - 5) / MARK, tall = (i) => Math.min(m.ceiling - 4, highest(cut, Math.min(width - 1, i), width) * way * rise);
    g.fillStyle = INK.cut;
    for (let i = 0; i < width; i++) { const h = tall(i); if (h > 0.3 * way) g.fillRect(i, m.ceiling - h, 1, h); }
    g.fillStyle = INK.crushed;
    if (rise === 1) hits.forEach(({ at }, i) => {
      if (!(lost[i] > CRUSHED) || at < from || at >= to) return;
      const a = Math.round(x(at));
      if (near) { for (let q = a; q < Math.min(width, x(at + 0.09 * 44100)); q++) { const h = tall(q); if (h > 1) g.fillRect(q, m.ceiling - h, 1, h); } return; }
      const h = Math.min(m.ceiling - 3, 5 + tall(a));
      g.fillRect(a, m.ceiling - h, large ? 3 : 2, h);
    });
  }

  if (near && !plain && !small) { // what happens to each hit, the hardest first
    g.font = `680 ${large ? 14 : 11.5}px ${FONT}`;
    const taken = [];
    for (const i of hits.map((_, k) => k).sort((a, b) => lost[b] - lost[a])) {
      const { at, kind } = hits[i];
      if (at < from - 400 || at >= to || lost[i] < 0.5) continue;
      const crushed = !notes && lost[i] > CRUSHED, text = words.hit(kind, lost[i], notes, crushed), a = Math.max(0, x(at)), w = g.measureText(text).width + 10, y = m.ceiling + 6, h = large ? 20 : 17;
      if (a + w > width || taken.some(([p, q]) => a < q + 3 && a + w > p - 3)) continue;
      taken.push([a, a + w]);
      g.fillStyle = crushed ? INK.crushed : INK.floor;
      g.beginPath();
      if (g.roundRect) g.roundRect(a, y, w, h, 4); else g.rect(a, y, w, h);
      g.fill();
      g.fillStyle = crushed ? '#2b1300' : INK.bone;
      g.fillText(text, a + 5, y + h / 2 + 0.5);
    }
  }
  if (ceiling !== null) { g.fillStyle = INK.bone; g.fillRect(0, m.ceiling - 1, width, small ? 1.5 : 2); }
}

/** Holds the two canvases: the picture, and over it the place that is heard. */
export class Picture {
  /** `head()`: the sample that is heard now, or null while nothing plays */
  constructor(canvas, over, head) {
    Object.assign(this, { canvas, over, head, g: canvas.getContext('2d'), h: over.getContext('2d'), size: null, scene: null, dirty: false, shown: null });
    this.frame = this.frame.bind(this);
  }

  dispose() { this.gone = true; cancelAnimationFrame(this.timer); }

  resize(width, height, ratio = window.devicePixelRatio || 1) {
    const r = Math.min(3, Math.max(1, ratio));
    this.size = { width: Math.round(width), height: Math.round(height), ratio: r };
    for (const canvas of [this.canvas, this.over]) { canvas.width = Math.max(1, Math.round(width * r)); canvas.height = Math.max(1, Math.round(height * r)); }
    this.paint();
  }

  show(scene) { this.scene = scene; this.paint(); }
  paint() { this.dirty = true; this.wake(); }
  wake() { if (!this.timer && !this.gone) this.timer = requestAnimationFrame(this.frame); }

  frame() {
    this.timer = 0;
    const { size, scene } = this;
    if (!size || !scene || !size.width) return;
    if (this.dirty) { this.dirty = false; this.g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0); draw(this.g, size.width, size.height, scene); }
    const at = this.head();
    if (at !== this.shown) {
      this.shown = at;
      const g = this.h, x = at === null ? -9 : Math.round((((at - scene.from) / (scene.to - scene.from)) * size.width) * size.ratio) / size.ratio;
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0);
      g.clearRect(0, 0, size.width, size.height);
      if (at !== null && x >= -5 && x <= size.width + 5) { g.fillStyle = INK.head; g.fillRect(x - 0.75, 0, 1.5, size.height); g.beginPath(); g.moveTo(x - 5, 0); g.lineTo(x + 5, 0); g.lineTo(x, 7); g.fill(); }
    }
    if (at !== null) this.wake();
  }
}
