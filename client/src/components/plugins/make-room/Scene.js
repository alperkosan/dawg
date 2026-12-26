/**
 * The tide: the bass is water, the kick a rock, the handle a buoy. One ms is one point across, one dB PX points down.
 * Every line is a measurement; nothing is drawn that is not heard.
 */
export const SPAN = 720, HEIGHT = 440, HIT = 130, PX = 8.5, TOP = 100;
const HORIZON = 88, FLOOR = 336, EDGE = 16;
const PURPLE = '#1b2233', BONE = '#f8f0de', ROCK = '#d2502e', DARK = '#8c2f1c', LINE = '#3a1712', SUN = '#f7b53c', FONT = '"Archivo Variable", sans-serif';

export const yOf = (level, top) => Math.min(FLOOR, Math.max(TOP - 6, TOP + (top - level) * PX));

let grain = null;
function grainFor(w, h, scale) {
  const key = `${w} ${h} ${scale}`;
  if (grain?.key === key) return grain.c;
  const c = document.createElement('canvas'), n = Math.max(1, Math.round(w * scale)), m = Math.max(1, Math.round(h * scale));
  c.width = n;
  c.height = m;
  const g = c.getContext('2d'), d = g.createImageData(n, m);
  let t = 7;
  const next = () => (t = (t * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < m; y++) {
    const thread = next();
    for (let x = 0; x < n; x++) { const i = (y * n + x) * 4, v = (next() * 0.7 + thread * 0.3) * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 15; }
  }
  g.putImageData(d, 0, 0);
  grain = { key, c };
  return c;
}

/** How far the first 80 ms of the kick stand above the bass, dB. */
function headOver(k, b) {
  let a = 0, c = 0;
  for (let x = HIT; x < HIT + 80; x++) { a += 10 ** (k[x] / 10); c += 10 ** (b[x] / 10); }
  return 10 * Math.log10(a / c);
}

/**
 * d: { w, h (size in points), kick, bass, was (the bass before), top, others: [{ kick, bass }], meets, ring, ringEnd, handle: { x, y } | null,
 *      held, over, showWas, islands: [{ at, wide, line, sunk }], shown, sun, glint, hint, hintMove, words: { kick, bass, bassUnder, kickUnder }, small }
 */
export function draw(g, scale, d) {
  const { w: W, h: H, kick: k, bass: b, was, top } = d, X = (x) => (x * W) / SPAN;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  const path = (l, down = 0) => { for (let x = 0; x < SPAN; x++) { const y = yOf(l[x], top) + down; if (x) g.lineTo(X(x), y); else g.moveTo(X(x), y); } g.lineTo(W, yOf(l[SPAN - 1], top) + down); };
  const area = (l) => { g.beginPath(); path(l); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); };
  /** Line of another hit: it ends where its sound does. */
  const trace = (l, down) => { let on = false; for (let x = 0; x < SPAN; x++) { const y = yOf(l[x], top) + down; if (y > FLOOR - 14) { on = false; continue; } if (on) g.lineTo(X(x), y); else g.moveTo(X(x), y); on = true; } };
  const between = (y1, y2, from, to) => { g.beginPath(); let on = false, start = 0; for (let x = from; x <= to; x++) { const v = x < to && y2(x) - y1(x) > 0.7; if (v && !on) { start = x; g.moveTo(X(x), y1(x)); on = true; } else if (v) g.lineTo(X(x), y1(x)); else if (on) { for (let q = x - 1; q >= start; q--) g.lineTo(X(q), y2(q)); g.closePath(); on = false; } } };
  const hatch = (colour, gap, thick, x0, x1) => { g.save(); g.clip(); g.beginPath(); for (let x = X(x0) - H; x < X(x1) + 10; x += gap) { g.moveTo(x, H); g.lineTo(x + H, 0); } g.strokeStyle = colour; g.lineWidth = thick; g.stroke(); g.restore(); };

  let q = g.createLinearGradient(0, 0, 0, HORIZON);
  q.addColorStop(0, '#e3a07c'); q.addColorStop(0.45, '#efc9a0'); q.addColorStop(1, '#f7e9cd');
  g.fillStyle = q; g.fillRect(0, 0, W, HORIZON);
  // The sun: where in this part of the song we are
  if (d.sun !== null) { g.fillStyle = SUN; g.beginPath(); g.arc(EDGE + d.sun * (W - 2 * EDGE), HORIZON - 3, 13, 0, 7); g.fill(); }
  // Islands on the horizon: its hits, and how far each kick stands out of the water
  for (const [i, a] of d.islands.entries()) {
    const x = EDGE + a.at * (W - 2 * EDGE), wide = Math.min(1.4, Math.max(0.42, a.wide * (W - 2 * EDGE)));
    g.beginPath(); g.moveTo(x - 1, HORIZON); a.line.forEach((v, j) => g.lineTo(x + j * wide, HORIZON - Math.min(30, v * 1.7))); g.lineTo(x + (a.line.length - 1) * wide, HORIZON); g.closePath();
    g.fillStyle = i === d.shown ? ROCK : DARK; g.fill();
    if (a.sunk) { g.fillStyle = BONE; g.fillRect(x - 4, HORIZON + 3, 14, 2.5); }
  }
  q = g.createLinearGradient(0, HORIZON, 0, 260); q.addColorStop(0, '#a5c4bd'); q.addColorStop(1, '#4b8893');
  g.fillStyle = q; g.fillRect(0, HORIZON, W, H - HORIZON); g.fillStyle = 'rgba(27,34,51,.5)'; g.fillRect(0, HORIZON - 0.5, W, 1);

  // The rock
  area(k); g.fillStyle = ROCK; g.fill();
  g.save(); g.clip(); g.strokeStyle = DARK; g.lineWidth = 1.4; d.others.forEach((o, j) => { g.globalAlpha = 0.75 - j * 0.09; g.beginPath(); trace(o.kick, 13 + 13 * j); g.stroke(); }); g.restore();
  g.beginPath(); path(k); g.strokeStyle = LINE; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
  // Its tail covers the bass: what stays above the water there
  if (d.ring) { between((x) => yOf(k[x], top), (x) => yOf(b[x] + 1, top), HIT + 90, HIT + d.ringEnd); hatch('rgba(40,12,8,.62)', 8, 2.2, HIT + 80, HIT + d.ringEnd); }
  // The water in front
  area(b); q = g.createLinearGradient(0, 130, 0, HEIGHT); q.addColorStop(0, 'rgba(37,107,130,.86)'); q.addColorStop(0.5, 'rgba(18,64,92,.95)'); q.addColorStop(0.78, '#0d2b45'); q.addColorStop(1, '#0a1f35'); g.fillStyle = q; g.fill();
  g.save(); g.clip(); g.strokeStyle = BONE; g.lineWidth = 1.2; d.others.forEach((o, j) => { g.globalAlpha = 0.36 - j * 0.055; g.beginPath(); trace(o.bass, 11 + 11 * j); g.stroke(); }); g.restore();
  // The bass covers the kick: the part of the rock that should be free
  const over = headOver(k, b);
  if (d.meets && over < 5.5) {
    g.globalAlpha = Math.min(1, (5.5 - over) / 1.5);
    let m = HIT, from = HIT;
    for (let x = HIT; x < HIT + 80; x++) if (k[x] > k[m]) m = x;
    while (from < m && k[from] < k[m] - 5) from++;
    between((x) => Math.max(yOf(k[x], top), yOf(b[x], top)), (x) => Math.min(yOf(b[x], top) + 400, yOf(k[x] - 6.5, top)), from, HIT + 80);
    g.fillStyle = 'rgba(255,120,70,.34)'; g.fill(); hatch('#ff8a5c', 8, 2.2, HIT - 5, HIT + 85); g.globalAlpha = 1;
  }
  // Where the water stood, and the room that was made
  if (d.showWas) {
    between((x) => yOf(was[x], top), (x) => yOf(b[x], top), HIT - 10, SPAN); g.fillStyle = 'rgba(248,240,222,.2)'; g.fill();
    g.beginPath(); let on = false; for (let x = HIT - 10; x < SPAN; x++) { const open = was[x] - b[x] > 0.35; if (open) { const y = yOf(was[x], top); if (on) g.lineTo(X(x), y); else g.moveTo(X(x), y); } on = open; }
    g.setLineDash([5, 5]); g.strokeStyle = 'rgba(248,240,222,.85)'; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]);
  }
  g.beginPath(); path(b); g.strokeStyle = BONE; g.lineWidth = d.small ? 4 : 3; g.stroke();
  // What is playing right now runs along the water
  if (d.glint !== null && d.glint < SPAN) {
    const a = Math.max(0, d.glint - 46), e = Math.min(SPAN - 1, d.glint);
    if (e > a) { const f = g.createLinearGradient(X(a), 0, X(e) + 1, 0); f.addColorStop(0, 'rgba(255,196,84,0)'); f.addColorStop(1, '#ffc454'); g.beginPath(); for (let x = a | 0; x <= e; x++) { const y = yOf(b[x], top); if (x === (a | 0)) g.moveTo(X(x), y); else g.lineTo(X(x), y); } g.strokeStyle = f; g.lineWidth = 5; g.lineCap = 'round'; g.stroke(); g.lineCap = 'butt'; }
  }
  if (!d.small) {
    g.font = `650 15px ${FONT}`; g.textAlign = 'center';
    let m = HIT; for (let x = HIT; x < HIT + 60; x++) if (k[x] > k[m]) m = x;
    g.fillStyle = LINE; g.fillText(d.words.kick, X(m) + 4, Math.max(HORIZON + 16, yOf(k[m], top) - 9));
    g.fillStyle = BONE; g.fillText(d.words.bass, W - 34, Math.min(FLOOR + 4, yOf(b[SPAN - 34], top) + 25));
    // The name of what is hatched
    g.font = `600 13.5px ${FONT}`; g.textAlign = 'left';
    if (d.ring) {
      const a = HIT + 100; let e = a; for (let x = a; x < HIT + d.ringEnd; x++) if (k[x] > b[x] + 1) e = x;
      if (e - a > 40) { const x = (a + e) / 2 + 6; let y = FLOOR; for (let i = 0; i < 150; i++) { const at = Math.min(SPAN - 1, (x | 0) + i); y = Math.min(y, yOf(Math.max(k[at], was[at]), top)); } g.fillStyle = '#17303f'; g.fillText(d.words.bassUnder, X(x), y - 11); }
    }
    if (d.meets && over < 4.5 && !d.held) { g.fillStyle = BONE; const x = HIT + 92; g.fillText(d.words.kickUnder, X(x), yOf(b[x], top) + 21); }
  }
  g.globalCompositeOperation = 'multiply'; g.drawImage(grainFor(W, H, scale), 0, 0, W, H); g.globalCompositeOperation = 'source-over';
  // The buoy
  if (d.handle) {
    const x = X(d.handle.x), { y } = d.handle, r = (d.held ? 15 : d.over ? 14.5 : 13) * (d.small ? 1.5 : 1);
    g.fillStyle = 'rgba(8,24,40,.35)'; g.beginPath(); g.ellipse(x + 2, y + r * 0.75, r * 1.15, r * 0.4, 0, 0, 7); g.fill();
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = BONE; g.fill(); g.save(); g.clip(); g.fillStyle = SUN; g.fillRect(x - 30, y - r * 0.35, 60, r * 0.7); g.restore();
    g.beginPath(); g.arc(x, y, r, 0, 7); g.lineWidth = 2; g.strokeStyle = PURPLE; g.stroke();
    if (d.hint) {
      g.globalAlpha = 0.95; g.strokeStyle = BONE; g.lineWidth = 2.6; g.lineCap = g.lineJoin = 'round';
      const y1 = y + r + 9 + d.hintMove, x1 = x + r + 9 + d.hintMove;
      g.beginPath(); g.moveTo(x - 6, y1); g.lineTo(x, y1 + 6); g.lineTo(x + 6, y1); g.moveTo(x1, y - 6); g.lineTo(x1 + 6, y); g.lineTo(x1, y + 6); g.stroke(); g.lineCap = 'butt'; g.globalAlpha = 1;
    }
  }
}

/** The outline of a kick on the shelf. `line`: its curve. */
export function drawKick(canvas, line) {
  const g = canvas.getContext('2d'), { width: w, height: h } = canvas;
  if (!g) return;
  const top = Math.max(...line);
  g.clearRect(0, 0, w, h);
  g.beginPath(); g.moveTo(0, h);
  for (let x = 0; x < w; x++) g.lineTo(x, h - Math.max(0, h - 12 + (line[Math.min(SPAN - 1, Math.round(HIT - 40 + (x * 333) / w))] - top) * 3.6));
  g.lineTo(w, h); g.fillStyle = ROCK; g.fill();
}
