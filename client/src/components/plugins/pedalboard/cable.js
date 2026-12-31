/** A patch cable that has the shape of the sound in it. */
const POINTS = 72;
const smooth = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

/** Where the picture begins, so that it stands still: the steepest way up through the middle. */
export function still(wave) {
  let from = 0, steepest = 0;
  for (let i = 1; i < 40; i++) if (wave[i - 1] <= 0 && wave[i] > 0 && wave[i] - wave[i - 1] > steepest) { steepest = wave[i] - wave[i - 1]; from = i; }
  return from;
}

/**
 * @param ends [left, right]: is it plugged in there, or does it come from outside the window?
 * @param foot y of the edge of the pedals; `hot`: over 0 dB
 */
export function cable(ctx, { x1, x2, foot, ends, data, from, scale, hot }) {
  const top = foot - 40, high = 25, bend = Math.min(0.3, 26 / Math.max(1, Math.abs(x2 - x1)));
  const line = new Path2D();
  for (let i = 0; i < POINTS; i++) {
    const t = i / (POINTS - 1), lift = Math.min(ends[0] ? smooth(t / bend) : 1, ends[1] ? smooth((1 - t) / bend) : 1);
    const move = data ? Math.max(-1, Math.min(1, data[from + i] * scale)) : 0;
    line.lineTo(x1 + (x2 - x1) * t, foot - 14 + (top - foot + 14) * lift - move * high * lift);
  }
  const stroke = (style, width, dy = 0) => { ctx.save(); ctx.translate(0, dy); ctx.strokeStyle = style; ctx.lineWidth = width; ctx.stroke(line); ctx.restore(); };
  ctx.lineCap = ctx.lineJoin = 'round';
  stroke('rgba(0,0,0,.38)', 7, 6);
  stroke(hot ? '#6E1A0C' : '#6B4A23', 6.5);
  stroke(hot ? '#E5492E' : '#D9A85C', 4.2, -0.6);
  stroke(hot ? '#FF9E86' : '#F8DFA8', 1.3, -1.6);
  [[ends[0], x1], [ends[1], x2]].forEach(([plugged, x]) => plugged && plug(ctx, x, foot));
}

function plug(ctx, x, foot) {
  const metal = ctx.createLinearGradient(x - 6, 0, x + 6, 0);
  metal.addColorStop(0, '#55514C'); metal.addColorStop(0.35, '#EDE8DF'); metal.addColorStop(0.6, '#A8A29A'); metal.addColorStop(1, '#3C3935');
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.fillRect(x - 5, foot - 14, 14, 24);
  ctx.fillStyle = '#17140F';
  ctx.beginPath(); ctx.roundRect(x - 4, foot - 24, 8, 12, 3); ctx.fill();
  ctx.fillStyle = metal;
  ctx.beginPath(); ctx.roundRect(x - 6, foot - 15, 12, 24, 2); ctx.fill();
}
