/** What a Crate draws: a cover that ages, the record that turns, the arm, and the three parts as controls that show what they do. */
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const dice = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const sheet = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };

/** [window, light, second colour of the label] */
export const COLOURS = {
  kept: ['#1d4a22', '#b4e04a', '#1d4a22'], scratched: ['#7a1b14', '#f6dfb9', '#c8281c'], dusty: ['#4b2b54', '#e8cf9c', '#6f4480'], loved: ['#6a4406', '#ffc02e', '#4a2410'], rain: ['#2e2d5c', '#a9c4dc', '#2e2d5c'],
  battery: ['#6f1234', '#ff93b8', '#6f1234'], sun: ['#8c2b05', '#ffd034', '#a30d12'], sunken: ['#07393c', '#79c4b0', '#07393c'], market: ['#0a555f', '#3fdcd6', '#e5402f'], shellac: ['#3f2013', '#e9a83f', '#3f2013'],
  none: ['#3b302a', '#e2cfae', '#6b4a35'],
};
export const GREY = ['#3a3633', '#b9aea0', '#57504a'];

// ---- the cover

const N = 400;
/** Uneven paper, once for all covers: every cover looks at another corner of it. */
function paper(n, first, layers, roll) {
  const y = new Float32Array(n * n);
  for (let layer = 0, part = 0.5; layer < layers; layer++, part /= 2) {
    const cells = first * 2 ** layer, knots = Float32Array.from({ length: cells * cells }, roll);
    for (let j = 0; j < n; j++) {
      const v = (j / n) * cells, z = v | 0, q = smooth(0, 1, v - z), below = ((z + 1) % cells) * cells;
      for (let i = 0; i < n; i++) { const u = (i / n) * cells, x = u | 0, p = smooth(0, 1, u - x), next = (x + 1) % cells, k = z * cells; y[j * n + i] += part * ((knots[k + x] * (1 - p) + knots[k + next] * p) * (1 - q) + (knots[below + x] * (1 - p) + knots[below + next] * p) * q); }
    }
  }
  return y;
}
const papers = new Map();
function papersOf(n) {
  if (!papers.has(n)) { const roll = dice(982); papers.set(n, [paper(n, 5, 5, roll), paper(n, 5, 5, roll), paper(n, 46, 3, roll)]); }
  return papers.get(n);
}

/** For every spot of a cover it is settled from the start at which age it is worn through: edges, corners and the ring of the record go first. */
export class Cover {
  constructor(image, seed, small = false) {
    const n = this.n = small ? 150 : N, g = sheet(n).getContext('2d', { willReadFrequently: true }), roll = dice(seed * 977 + 5), [A, B, C] = papersOf(n);
    if (image) { g.imageSmoothingQuality = 'high'; g.drawImage(image, 0, 0, n, n); } else blank(g, n);
    this.source = g.getImageData(0, 0, n, n).data;
    this.canvas = sheet(n);
    this.pen = this.canvas.getContext('2d');
    this.out = this.pen.createImageData(n, n);
    this.age = -1;
    const worn = this.worn = new Float32Array(n * n), shift = Math.floor(roll() * n) * n + Math.floor(roll() * n), all = n * n, dirt = this.dirt = new Float32Array(all);
    const creases = Array.from({ length: 3 }, () => { const k = Math.floor(roll() * 4), u = 0.12 + roll() * 0.3, v = 0.12 + roll() * 0.3, [x, y, dx, dy] = [[u, 0, 0, v], [1 - u, 0, 1, v], [u, 1, 0, 1 - v], [1 - u, 1, 1, 1 - v]][k]; return { x, y, dx: dx - x, dy: dy - y }; });
    for (let j = 0, at = 0; j < n; j++) for (let i = 0; i < n; i++, at++) {
      const x = i / n, y = j / n, from = (at + shift) % all, a = A[from] - 0.48, b = (dirt[at] = B[from]) - 0.48, nearX = Math.min(x, 1 - x), nearY = Math.min(y, 1 - y);
      let w = Math.min(0.3 + Math.min(nearX, nearY) * 13 + a * 1.9, 0.18 + Math.hypot(nearX, nearY) * 6 + a * 1.5, 0.62 + Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.435) * 26 + b * 3.4);
      for (const c of creases) { const t = clamp(((x - c.x) * c.dx + (y - c.y) * c.dy) / (c.dx ** 2 + c.dy ** 2)); w = Math.min(w, 0.52 + Math.hypot(x - c.x - t * c.dx, y - c.y - t * c.dy) * 75 + a * 2); }
      worn[at] = Math.min(w, 1.2 + a * 1.1 + b * 0.5) + (C[from] - 0.5) * 0.34;
    }
  }

  /** @param {number} age 0 new to 1 very old */
  at(age) {
    age **= 1.3;
    if (Math.abs(age - this.age) < 0.006) return this.canvas;
    this.age = age;
    const { source, worn, dirt, n } = this, out = this.out.data, faded = 0.5 * age ** 1.5, bare = [222, 205, 174], tint = [1, 1 - 0.05 * age, 1 - 0.2 * age];
    for (let i = 0, k = 0; i < n * n; i++, k += 4) {
      const grey = 0.3 * source[k] + 0.59 * source[k + 1] + 0.11 * source[k + 2], through = clamp((age - worn[i]) * 18) * 0.92, soiled = 1 - 0.3 * age * age * clamp((dirt[i] - 0.38) * 3);
      for (let c = 0; c < 3; c++) { const v = (source[k + c] + (grey * 0.8 + 34 - source[k + c]) * faded) * tint[c]; out[k + c] = (v + (bare[c] - v) * through) * soiled; }
      out[k + 3] = 255;
    }
    this.pen.putImageData(this.out, 0, 0);
    return this.canvas;
  }
}

/** A plain paper sleeve, for settings without a record. */
function blank(g, n) {
  g.fillStyle = '#c9a878'; g.fillRect(0, 0, n, n);
  g.strokeStyle = '#8d6540'; g.lineWidth = n * 0.02;
  for (const r of [0.31, 0.36, 0.41]) { g.beginPath(); g.arc(n / 2, n / 2, r * n, 0, TAU); g.stroke(); }
  const dot = (r, colour) => { g.fillStyle = colour; g.beginPath(); g.arc(n / 2, n / 2, r * n, 0, TAU); g.fill(); };
  dot(0.24, '#17110d'); dot(0.13, '#e2cfae'); dot(0.018, '#17110d');
}

// ---- the record

const roll = dice(41);
const DUST = Array.from({ length: 420 }, () => ({ a: roll() * TAU, r: 0.36 + 0.62 * Math.sqrt(roll()), size: 0.5 + 1.5 * roll() ** 3, hair: roll() < 0.12 ? 2 + 5 * roll() : 0, bend: roll() * 3 }));
const SCUFFS = Array.from({ length: 34 }, () => ({ a: roll() * TAU, r: 0.42 + 0.5 * roll(), way: (roll() - 0.5) * 1.5, inward: (roll() - 0.5) * 0.5, deep: roll() }));

export class Disc {
  constructor(n = 520) { this.n = n; this.canvas = sheet(n); this.key = ''; }

  draw({ light, second, wear, dust, rpm }) {
    const key = [light, second, wear.toFixed(2), dust.toFixed(2), rpm].join();
    if (key === this.key) return this.canvas;
    this.key = key;
    const { n } = this, R = n / 2, g = this.canvas.getContext('2d'), label = rpm === 1 ? 0.46 : rpm === 2 ? 0.4 : 0.33, step = rpm === 2 ? 0.026 : 0.0125; // shellac has wide grooves, a 45 a wide hole
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, n, n); g.translate(R, R);
    const dot = (r, colour) => { g.beginPath(); g.arc(0, 0, r * R, 0, TAU); g.fillStyle = colour; g.fill(); }, ring = (r, colour, width) => { g.beginPath(); g.arc(0, 0, r * R, 0, TAU); g.strokeStyle = colour; g.lineWidth = width; g.stroke(); };
    dot(0.995, rpm === 2 ? '#2a211c' : '#191719'); dot(0.965, rpm === 2 ? '#1d1613' : '#100f11');
    for (let r = label + 0.06, i = 0; r < 0.955; r += step, i++) { const gap = i % (rpm === 2 ? 40 : 15) === 13; ring(r, gap ? '#060506' : `rgba(255,244,226,${(0.05 + 0.13 * wear + (((i * 7) % 5) * 0.05) / 5).toFixed(3)})`, gap ? n / 140 : n / 420); }
    g.lineCap = 'round';
    for (const s of SCUFFS.slice(0, Math.round(34 * wear ** 1.3))) {
      const end = clamp(s.r + s.inward, 0.42, 0.93), spot = (a, r) => [Math.cos(a) * r * R, Math.sin(a) * r * R];
      g.beginPath(); g.moveTo(...spot(s.a, s.r)); g.quadraticCurveTo(...spot(s.a + s.way / 2, s.r), ...spot(s.a + s.way, end));
      g.strokeStyle = `rgba(255,240,218,${0.07 + 0.2 * s.deep * wear})`; g.lineWidth = n / 380; g.stroke();
    }
    dot(label, light); ring(label * 0.8, second, n / 110);
    g.fillStyle = second; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, label * 0.8 * R, -0.5, 0.5); g.closePath(); g.fill(); // so that one sees it turn
    dot(rpm === 1 ? 0.19 : 0.022, '#0c0908');
    g.fillStyle = g.strokeStyle = 'rgba(246,232,205,.82)';
    for (const d of DUST.slice(0, dust > 0.01 ? Math.round(420 * clamp(dust) ** 0.85) : 0)) {
      const x = Math.cos(d.a) * d.r * R, y = Math.sin(d.a) * d.r * R, b = (d.size * n) / 420;
      if (!d.hair) { g.fillRect(x - b, y - b, 2 * b, 2 * b); continue; }
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + d.hair * b, y - d.hair * b * 0.6, x + d.hair * b * Math.cos(d.bend) * 1.6, y + d.hair * b * Math.sin(d.bend)); g.lineWidth = n / 460; g.stroke();
    }
    return this.canvas;
  }
}

/**
 * The cover with its record half out, and the arm.
 * { cover, disc, angle (turns), wow, marks: hits round the record 0..1, hit: the one under the needle, lifted 0..1, arrived 0..1, small }
 */
export function drawStage(g, w, h, s) {
  const edge = s.small ? 6 : Math.round(h * 0.07), b = Math.min(h - 2 * edge, (w - 2 * edge) / 1.62), left = edge, top = (h - b) / 2, R = b * 0.492, homeX = left + b * 1.12, homeY = top + b / 2;
  g.clearRect(0, 0, w, h);
  g.save(); g.globalAlpha = s.arrived; g.translate(0, (1 - s.arrived) * h * 0.12);
  // The hole off centre and the warp are larger than life, when they come is the engine's
  const off = s.wow * R * 0.055, x = homeX + Math.cos(s.angle * TAU) * off, y = homeY + Math.sin(s.angle * TAU) * off, needle = -0.055 * TAU, groove = R * 0.74;
  g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(x + 2, y + 5, R, 0, TAU); g.fill();
  g.save(); g.translate(x, y);
  if (s.wow > 0.5) { g.rotate(s.angle * TAU); g.scale(1, 1 - 0.1 * (s.wow - 0.5)); g.rotate(-s.angle * TAU); }
  g.rotate(s.angle * TAU); g.drawImage(s.disc, -R, -R, 2 * R, 2 * R);
  // What the needle hits stays where it lies; what comes back every turn grows brighter
  s.marks.forEach((v, i) => {
    if (v < 0.02) return;
    const long = R * (0.02 + 0.1 * Math.min(1, v));
    g.save(); g.rotate(needle - (i / s.marks.length) * TAU); g.fillStyle = `rgba(255,236,200,${Math.min(1, v)})`; g.fillRect(groove - long, -Math.max(0.7, R / 130), 2 * long, Math.max(1.4, R / 65)); g.restore();
  });
  g.restore();
  const shine = g.createConicGradient(0.9, x, y);
  for (const [at, alpha] of [[0, 0], [0.07, 0.16], [0.14, 0], [0.5, 0], [0.57, 0.13], [0.64, 0], [1, 0]]) shine.addColorStop(at, `rgba(255,248,235,${alpha})`);
  g.fillStyle = shine; g.beginPath(); g.arc(x, y, R * 0.965, 0, TAU); g.arc(x, y, R * 0.47, 0, TAU, true); g.fill('evenodd');
  g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = b * 0.08; g.shadowOffsetX = b * 0.02; g.shadowOffsetY = b * 0.03;
  g.drawImage(s.cover, left, top, b, b);
  g.restore();
  // The arm follows the groove, off centre too
  const baseX = homeX + R * 0.98, baseY = top + b * 0.05, nx = x + Math.cos(needle) * groove, ny = y + Math.sin(needle) * groove, up = s.lifted * 0.45, tipX = nx + (baseX + R * 0.1 - nx) * up, tipY = ny + (baseY + R * 1.15 - ny) * up, headX = tipX + R * 0.13, headY = tipY - R * 0.2;
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = R * 0.05; g.beginPath(); g.moveTo(baseX + 2, baseY + 5); g.lineTo(headX + 2, headY + 5 + s.lifted * 5); g.lineTo(tipX + 2, tipY + 4 + s.lifted * 6); g.stroke();
  g.strokeStyle = '#efe4d0'; g.lineWidth = R * 0.045; g.beginPath(); g.moveTo(baseX, baseY); g.lineTo(headX, headY); g.stroke();
  g.lineWidth = R * 0.105; g.beginPath(); g.moveTo(headX, headY); g.lineTo(tipX + (headX - tipX) * 0.3, tipY + (headY - tipY) * 0.3); g.stroke();
  for (const [r, colour] of [[0.12, '#efe4d0'], [0.05, '#2a211b']]) { g.fillStyle = colour; g.beginPath(); g.arc(baseX, baseY, R * r, 0, TAU); g.fill(); }
  if (s.hit > 0.02) { g.fillStyle = `rgba(255,240,205,${s.hit})`; g.beginPath(); g.arc(tipX, tipY, R * (0.03 + 0.09 * s.hit), 0, TAU); g.fill(); }
}

// ---- the parts

const roll2 = dice(9), SPECKS = Array.from({ length: 260 }, () => ({ x: roll2() ** 0.62, y: roll2(), size: 0.7 + roll2() * 0.8 }));

/**
 * A slider whose way shows what it does: the tone narrows, the wave grows, the dust gets thicker.
 * { amount, own: where it would be untouched or null, on, light, phase, bend (cents), hit }
 */
export function drawPart(g, w, h, part, s) {
  const middle = h / 2, left = 10, W = w - 20, x = left + W * s.amount;
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,.26)'; g.beginPath(); g.roundRect(0, 0, w, h, h / 2); g.fill();
  const paint = (until) => {
    if (part === 'tone') { g.beginPath(); g.moveTo(left, middle - h * 0.34); g.bezierCurveTo(left + W * 0.45, middle - h * 0.3, left + W * 0.6, middle - 2, left + W, middle - 1.2); g.lineTo(left + W, middle + 1.2); g.bezierCurveTo(left + W * 0.6, middle + 2, left + W * 0.45, middle + h * 0.3, left, middle + h * 0.34); g.closePath(); g.fill(); }
    if (part === 'drift') { g.beginPath(); for (let at = 0; at <= W; at += 1.5) { const t = at / W, y = middle - Math.sin(t * 34 - s.phase) * h * 0.34 * t ** 0.8; if (at) g.lineTo(left + at, y); else g.moveTo(left, y); } g.lineWidth = 2; g.lineJoin = 'round'; g.stroke(); }
    if (part === 'dust') for (const d of SPECKS) { const at = left + W * d.x; if (at > until) continue; g.beginPath(); g.arc(at, h * (0.16 + 0.68 * d.y), d.size * (0.7 + 0.6 * d.x), 0, TAU); g.fill(); }
  };
  g.fillStyle = g.strokeStyle = 'rgba(255,243,223,.24)'; paint(Infinity);
  if (!s.on) return;
  if (s.own !== null) { g.fillStyle = 'rgba(255,243,223,.85)'; g.fillRect(left + W * s.own - 1, 2, 2, h - 4); }
  g.save(); g.beginPath(); g.rect(0, 0, x, h); g.clip(); g.fillStyle = g.strokeStyle = s.light; paint(x); g.restore();
  g.beginPath(); g.arc(clamp(x, left, left + W), middle - (part === 'drift' ? clamp(s.bend / 5, -h * 0.12, h * 0.12) : 0), h * 0.4 + (part === 'dust' ? s.hit * 1.5 : 0), 0, TAU);
  g.fillStyle = '#fff3df'; g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 4; g.fill(); g.shadowBlur = 0;
}
