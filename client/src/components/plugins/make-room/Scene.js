/**
 * The picture: a bar or two of the song as in the arrangement, the kick above, the bass below. Every line is a measured
 * loudness. What Dalgakıran takes away stays as a shade of the bass; yellow is only what is not heard well, and it says so.
 */
export const COLOURS = { lane: '#12242c', beat: 'rgba(246,234,214,.09)', bar: 'rgba(246,234,214,.26)', bone: '#f3ecd8', text: '#cfd6cf', faint: '#a9b8b5', bass: '#4fa9a6', given: 'rgba(79,169,166,.36)', givenLit: 'rgba(120,214,208,.6)', kick: '#e2593a', kickShade: 'rgba(226,89,58,.42)', grey: '#3d5b61', trouble: '#f6b73c' };
const FONT = '"Archivo Variable",sans-serif';
const HEAD = 85; // ms of a kick that must stand free
const TAIL = 420; // ms after a hit that are looked at

/** Where the lanes are, in CSS pixels. */
export function lanes(width, height, small) {
  const top = small ? 0 : 20, gap = small ? 6 : 33, rest = Math.max(20, height - top - gap), kick = Math.round(rest * 0.31);
  return { kick: { y: top, h: kick, mid: top + kick / 2 }, gap: { y: top + kick, h: gap }, bass: { y: top + kick + gap, h: rest - kick, mid: top + kick + gap + (rest - kick) / 2 } };
}
export const xOf = (view, ms) => ((ms - view.from) / (view.to - view.from)) * view.width;
export const msOf = (view, x) => view.from + (x / view.width) * (view.to - view.from);

/** The largest value around every column. `reach`: half a wave, so that its top is always seen. */
function outline(peaks, view, columns, reach, factor) {
  const y = new Float32Array(columns), step = (view.to - view.from) / columns;
  for (let i = 0; i < columns; i++) {
    let top = 0;
    for (let j = Math.max(0, Math.floor(view.from + i * step - reach)), end = Math.min(peaks.length, Math.ceil(view.from + (i + 1) * step + reach)); j < end; j++) if (peaks[j] > top) top = peaks[j];
    y[i] = factor ? top * factor(view.from + (i + 0.5) * step) : top;
  }
  return y;
}

let hatch = null;
function hatched(g) {
  if (hatch) return hatch;
  const tile = document.createElement('canvas'), q = tile.getContext('2d');
  tile.width = tile.height = 16;
  if (!q) return COLOURS.trouble;
  q.fillStyle = COLOURS.trouble;
  q.fillRect(0, 0, 16, 16);
  q.strokeStyle = 'rgba(70,40,0,.55)';
  q.lineWidth = 4;
  for (const d of [-16, 0, 16]) { q.beginPath(); q.moveTo(d - 2, 18); q.lineTo(d + 18, -2); q.stroke(); }
  return (hatch = g.createPattern(tile, 'repeat'));
}

/**
 * view: { width, height, ratio, small, from, to (ms), barMs, zero (ms of its first bar line), bar (its number), hits, kick, kickWas,
 * bass, bassWas, kickTop, bassTop, given (ms the bass steps back), grey, troubles: { kick, bass }, lit, held, words, empty }
 * hits: [{ at, gap, over, push, covered, trouble }]
 */
export function draw(g, view) {
  const { width, height, ratio, small, hits, words } = view, L = lanes(width, height, small), columns = Math.round(width * ratio), col = (ms) => Math.max(0, Math.min(columns, Math.round(xOf(view, ms) * ratio)));
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  g.fillStyle = COLOURS.lane;
  g.fillRect(0, L.kick.y, width, L.kick.h);
  g.fillRect(0, L.bass.y, width, L.bass.h);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const beat = view.barMs / 4;
  for (let k = Math.ceil((view.from - view.zero) / beat - 1e-6); view.zero + k * beat < view.to; k++) {
    const x = Math.round(xOf(view, view.zero + k * beat) * ratio) / ratio, first = k % 4 === 0, bar = view.bar + Math.floor(k / 4);
    g.fillStyle = first ? COLOURS.bar : COLOURS.beat;
    g.fillRect(x, first && !small ? 0 : L.kick.y, 1, height);
    if (small) continue;
    g.font = `${first ? 700 : 500} 11px ${FONT}`;
    g.fillStyle = first ? COLOURS.text : COLOURS.faint;
    g.fillText(first ? `${bar}` : `${bar}.${(((k % 4) + 4) % 4) + 1}`, x + 5, 10);
  }
  if (view.empty) return;

  const shape = (e, mid, scale, a, b) => { g.beginPath(); g.moveTo(a / ratio, mid - e[a] * scale); for (let i = a + 1; i < b; i++) g.lineTo(i / ratio, mid - e[i] * scale); for (let i = b - 1; i >= a; i--) g.lineTo(i / ratio, mid + e[i] * scale); g.closePath(); };
  const fill = (e, mid, scale, colour) => { shape(e, mid, scale, 0, columns); g.fillStyle = colour; g.fill(); g.fillRect(0, mid - 0.5, width, 1); };
  const names = [[], []], seen = hits.map((hit, i) => ({ ...hit, i })).filter((hit) => hit.at < view.to && hit.at + TAIL > view.from);
  const trouble = (from, to, e, lane, scale, name, row) => {
    const a = col(from), b = col(to);
    if (b - a < 2) return;
    g.fillStyle = 'rgba(246,183,60,.2)';
    g.fillRect(a / ratio, L.gap.y, (b - a) / ratio, L.gap.h);
    g.save();
    shape(e, lane.mid, scale, a, b);
    g.clip();
    g.fillStyle = hatched(g);
    g.fillRect(a / ratio, lane.y, (b - a) / ratio, lane.h);
    g.restore();
    names[row].push([a / ratio + 2, name]);
  };

  if (view.kick) {
    const scale = (L.kick.h / 2 - 4) / view.kickTop, full = outline(view.kick, view, columns, 3);
    // A kick that the bass eats is lower
    const heard = hits.some((hit) => hit.push < -0.5) ? outline(view.kick, view, columns, 3, (ms) => { const hit = hits.findLast((h) => ms >= h.at - 4); return hit && ms < hit.at + hit.gap ? 10 ** (Math.min(0, hit.push + 0.5) / 14) : 1; }) : full;
    if (view.kickWas) {
      fill(outline(view.kickWas, view, columns, 3), L.kick.mid, scale, COLOURS.kickShade);
      g.font = `500 11px ${FONT}`;
      g.fillStyle = '#e9a48f';
      if (!small) for (const hit of seen) { const x = xOf(view, hit.at + view.kickEnd) + 4, long = g.measureText(words.was).width + 4; if (x > 0 && x + long < Math.min(width, xOf(view, hit.at + hit.gap))) g.fillText(words.was, x, L.kick.mid - 9); }
    } else if (heard !== full) fill(full, L.kick.mid, scale, COLOURS.kickShade);
    fill(heard, L.kick.mid, scale, COLOURS.kick);
    for (const hit of seen) if (hit.trouble) trouble(hit.at, hit.at + HEAD, full, L.kick, scale, hit.trouble === 'weak' ? words.kickWeak : words.kickUnder, 0);
  }
  if (view.bass) {
    const scale = (L.bass.h / 2 - 5) / view.bassTop, now = outline(view.bass, view, columns, 7);
    fill(now, L.bass.mid, scale, view.grey ? COLOURS.grey : COLOURS.bass);
    if (view.given > 0) {
      const was = outline(view.bassWas, view, columns, 7);
      for (const hit of seen) {
        const a = col(hit.at - 2), b = col(hit.at + view.given + 12);
        g.beginPath();
        for (let i = a; i < b; i++) { const low = now[i] * scale, more = Math.max(0, was[i] * scale - low); g.rect(i / ratio, L.bass.mid - low - more, 1.02 / ratio, more); g.rect(i / ratio, L.bass.mid + low, 1.02 / ratio, more); }
        g.fillStyle = view.held === hit.i || view.lit === 'hit' ? COLOURS.givenLit : COLOURS.given;
        g.fill();
      }
    }
    if (view.showCovered) for (const hit of seen) if (hit.covered) trouble(hit.at + HEAD, hit.at + hit.covered, now, L.bass, scale, words.bassUnder, 1);
  }

  if (view.lit && !small) { // the moment a row speaks of stays bright
    const open = view.lit === 'song' ? [[0, width]] : seen.map((hit) => (view.lit === 'hit' ? [xOf(view, hit.at) - 2, xOf(view, hit.at + HEAD)] : [xOf(view, hit.at + HEAD), xOf(view, hit.at + Math.min(TAIL, hit.gap - 10))]));
    let x = 0;
    g.fillStyle = 'rgba(8,18,23,.5)';
    for (const [a, b] of [...open, [width, width]]) { if (a > x) g.fillRect(x, L.kick.y, a - x, height); x = Math.max(x, b); }
    g.fillStyle = COLOURS.bone;
    for (const [a, b] of open) g.fillRect(a, L.kick.y, b - a, 2);
  }
  if (small) return;
  g.font = `600 12px ${FONT}`;
  g.fillStyle = COLOURS.trouble;
  names.forEach((list, row) => { let end = -1e9; for (const [at, name] of list.sort((a, b) => a[0] - b[0])) { const long = g.measureText(name).width, x = Math.min(width - long - 6, Math.max(4, at)); if (x < end + 8 || at < -30) continue; g.fillText(name, x, L.gap.y + (row ? 24 : 9)); end = x + long; } });
}

/** Over it while the song plays. `ms` null: nothing. */
export function drawHead(g, view, ms) {
  const { width, height, ratio, small } = view, L = lanes(width, height, small), x = ms === null ? -1 : xOf(view, ms);
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  if (x < 0 || x > width) return;
  g.fillStyle = COLOURS.bone;
  g.fillRect(x - 0.75, L.kick.y, 1.5, height - L.kick.y);
  if (small) return;
  g.beginPath();
  g.moveTo(x - 5, 9);
  g.lineTo(x + 5, 9);
  g.lineTo(x, 18);
  g.fill();
}

/** One hit of a kick on a small canvas. `peaks`: one value per ms. */
export function drawKick(canvas, peaks) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const { width, height } = canvas, top = Math.max(1e-9, ...peaks), step = TAIL / width;
  g.clearRect(0, 0, width, height);
  g.fillStyle = COLOURS.kick;
  for (let x = 0; x < width; x++) { let v = 0; for (let j = Math.floor(x * step), end = j + 8; j < end; j++) v = Math.max(v, peaks[j] || 0); const h = Math.max(1, (v / top) * (height / 2 - 1)); g.fillRect(x, height / 2 - h, 1, 2 * h); }
}
