/**
 * One hit of the channel as it arrives and as it is now, standing on the ground: height is dB, so what is pulled moves with the hand.
 * Red was added, hatched was taken away, grey are the other sounds of the channel.
 */
export const INK = { ink: '#13262c', quiet: '#3d555d', line: 'rgba(19, 38, 44, .13)', red: '#d93a1e', others: 'rgba(19, 38, 44, .17)', covered: 'rgba(19, 38, 44, .2)' };
const FONT = '"Archivo Variable", system-ui, sans-serif';
export const BEFORE = 0.035; // seconds shown before the hit
const GROUND = -31, ROOF = 12; // dB below and above the top of the hit as it arrived
const dB = (v, top) => 20 * Math.log10(v / top + 1e-9);

/** Where time and level lie in the picture */
export function places(width, height, seconds) {
  const floor = height - 20, roof = height < 190 ? 8 : 26, all = seconds + BEFORE;
  return {
    width, height, floor, roof,
    x: (t) => ((t + BEFORE) / all) * width, y: (d) => floor - (Math.max(0, d - GROUND) / (ROOF - GROUND)) * (floor - roof),
    time: (dx) => (dx / width) * all, level: (dy) => (-dy / (floor - roof)) * (ROOF - GROUND),
  };
}

/** The view of a hit made ready: tops as dB, what differs, and how high its head stands */
export function read({ was, now, others, seconds, who }, same) {
  const top = was.reduce((m, v) => Math.max(m, v), 1e-9), a = Float32Array.from(was, (v) => dB(v, top)), b = same ? a : Float32Array.from(now, (v, i) => { const d = dB(v, top); return Math.abs(d - a[i]) < 0.35 ? a[i] : d; }), o = others && Float32Array.from(others, (v) => dB(v, top)), n = a.length, all = seconds + BEFORE;
  // Where another sound is 6 dB and more above, this one is not heard: it is drawn faint. The engine opens a moment before a hit
  const near = Math.ceil((0.006 / all) * n), most = (list, from, to) => { let m = -200; for (let i = Math.max(0, from); i < Math.min(n, to); i++) m = Math.max(m, list[i]); return m; };
  const covered = o ? Uint8Array.from(a, (_, i) => Number(most(o, i, i + near) > Math.max(most(a, i - near, i + near), most(b, i - near, i + near)) + 6)) : null, open = (i) => !covered?.[i];
  const head = [Math.floor(((BEFORE - 0.002) / all) * n), Math.ceil(((BEFORE + 0.014) / all) * n)];
  return { who, seconds, was: a, now: b, others: o, covered, head: most(a, ...head), added: b.some((v, i) => open(i) && v > Math.max(GROUND, a[i]) + 1.5), taken: a.some((v, i) => open(i) && v > Math.max(GROUND, b[i]) + 1.5) };
}

/** scene: { view, plain, mark: { at (seconds), runs } | null, head: seconds since the hit that is heard, or null, large } */
export function draw(g, width, height, { view, plain, mark, playing, large }) {
  g.clearRect(0, 0, width, height);
  if (!view) return;
  const at = places(width, height, view.seconds), n = view.was.length, step = width / n, { floor } = at;
  g.font = `540 ${large ? 13 : 11.5}px ${FONT}`;
  g.textAlign = 'center';
  const every = view.seconds > 0.9 ? 0.2 : view.seconds > 0.42 ? 0.1 : 0.05;
  for (let t = 0; t < view.seconds - 0.01; t += every) {
    const x = at.x(t);
    g.fillStyle = INK.line;
    g.fillRect(x, 0, 1, floor);
    g.fillStyle = INK.quiet;
    if (t > 0 && x < width - 24) g.fillText(`${Math.round(t * 1000)}${t < every * 1.5 ? ' ms' : ''}`, x, floor + 14);
  }
  const shape = (list, open = null) => { g.beginPath(); g.moveTo(0, floor); for (let i = 0; i < n; i++) g.lineTo((i + 0.5) * step, open && !open(i) ? floor : at.y(list[i])); g.lineTo(width, floor); g.closePath(); };
  const seen = (i) => !view.covered?.[i], now = plain ? view.was : view.now, differs = !plain && (view.added || view.taken);
  if (view.others) { shape(view.others); g.fillStyle = INK.others; g.fill(); }
  if (differs) {
    g.save(); shape(view.was, seen); g.clip();
    g.fillStyle = 'rgba(217, 58, 30, .1)'; g.fillRect(0, 0, width, height);
    g.strokeStyle = 'rgba(217, 58, 30, .55)'; g.lineWidth = 1.2; g.beginPath();
    for (let x = -height; x < width; x += 7) { g.moveTo(x, floor); g.lineTo(x + height, floor - height); }
    g.stroke(); g.restore();
  }
  if (view.others) { shape(now); g.fillStyle = INK.covered; g.fill(); }
  shape(now, seen); g.fillStyle = INK.ink; g.fill();
  if (differs) {
    g.save(); shape(view.now, seen); g.clip();
    g.beginPath(); g.moveTo(0, 0); for (let i = 0; i < n; i++) g.lineTo((i + 0.5) * step, at.y(view.was[i])); g.lineTo(width, 0); g.closePath();
    g.fillStyle = INK.red; g.fill(); g.restore();
  }
  g.fillStyle = INK.ink;
  g.fillRect(0, floor, width, 1.5);
  if (mark) { const x = at.x(mark.at); g.strokeStyle = mark.runs ? INK.red : 'rgba(19, 38, 44, .6)'; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, 4); g.lineTo(x, floor); g.stroke(); g.setLineDash([]); }
  if (playing !== null && playing !== undefined && playing < view.seconds) { const x = at.x(playing); g.fillStyle = '#fff'; g.fillRect(x - 2, 0, 4, floor); g.fillStyle = INK.red; g.fillRect(x - 1, 0, 2, floor); }
}

/** A sound without hits, as it arrives */
export function drawOutline(g, width, height, outline) {
  g.clearRect(0, 0, width, height);
  if (!outline) return;
  const top = outline.reduce((m, v) => Math.max(m, v), 1e-9), middle = height * 0.36;
  g.fillStyle = 'rgba(19, 38, 44, .42)';
  for (let x = 0; x < width; x++) { const tall = (outline[Math.min(outline.length - 1, Math.floor((x / width) * outline.length))] / top) * height * 0.24; g.fillRect(x, middle - tall, 1, tall * 2 + 1); }
}
