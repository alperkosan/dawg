import { countOf, mixOf, levelOf, HEARD } from '../../../../public/worklets/delay/rules.js';
import { beats, seconds, clamp } from '@/lib/audio/effects/delay/rules';
export function draw(area, {
  q,
  off,
  mini,
  extra,
  a,
  picked,
  focus,
  preview,
  peaks,
  t,
  locale
}) {
  const el = name => area.querySelector('.' + name);
  const canvas = el('canvas'),
    w = area.clientWidth,
    h = area.clientHeight,
    dpr = devicePixelRatio;
  if (!w || !h) return;
  const W = Math.round(w * dpr),
    H = Math.round(h * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(W / w, 0, 0, H / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const kit = q.many,
    record = q.record,
    big = w > 850;
  const first = el('first'),
    last = el('last'),
    notes = q.notes,
    holder = el('notes');
  const direct = off || mixOf(a).dry > 0;
  const active = i => !picked.size || picked.has(notes[i]?.key);
  const N = countOf(a),
    step = beats(a),
    anchor = notes[focus] && active(focus) ? focus : notes.findIndex((_, i) => active(i));
  const base = notes[anchor],
    origin = Math.max(0, base?.beat ?? 0),
    show = !off && (record || !!base);
  const left = kit ? mini ? 61 : 88 : mini ? 14 : 24,
    right = mini ? 15 : 25,
    top = mini ? 18 : 24;
  // Kesitin sonundaki notadan yalnız bu döngüde çalan bölüm var.
  const length = n => Math.min(n.len, q.beats - n.beat);
  const when = (beat, k) => a.tempoSync ? beat + k * step : q.map.beatAfter(q.from + beat, k * seconds(a)) - q.from;
  const lastEnd = record ? q.beats : Math.max(0, ...notes.map(n => n.beat + length(n)));
  // Leave space for the loudest repeat train. A vertical drag must never move the score.
  const roomFor = a.engine ? countOf({ ...a, wet: 1 }) : Math.max(N, 1);
  const limit = show ? Math.max(q.beats, when(lastEnd, roomFor)) : q.beats;
  // İlk üç tekrarın ve iki ölçünün ölçeği ortak. Yalnız çok uzun kuyruk daralır.
  const split = Math.min(limit, Math.max(q.beats, when(origin, Math.min(3, roomFor))));
  const span = roomFor <= 12 ? limit : Math.min(limit, Math.max(q.beats + 6, split + Math.max(3, roomFor * (mini ? .15 : .085))));
  const unit = (w - left - right) / span,
    tail = limit > split ? unit * (span - split) / (limit - split) : unit;
  const at = t => left + Math.min(split, t) * unit + Math.max(0, t - split) * tail;
  const snap = x => Math.round(x * dpr) / dpr;
  const stroke = (x, y, to, bottom, color, dash = []) => {
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    ctx.lineWidth = 1 / dpr;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(to, bottom);
    ctx.stroke();
  };
  ctx.font = (big ? '14' : '12') + 'px "Archivo Variable",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (limit > q.beats) {
    const edge = at(q.beats);
    ctx.fillStyle = '#150f0c55';
    ctx.fillRect(edge, 0, w - edge, h);
    ctx.fillStyle = '#e1b395';
    const add = limit > span ? '+' + Number((limit - q.beats).toFixed(1)).toLocaleString(locale) + ' ' + t('beats') : t('later');
    const captionStart = limit > span ? at(split) + 6 : edge;
    if (w - captionStart > ctx.measureText(add).width + 8) ctx.fillText(add, (captionStart + w) / 2, top / 2);
    if (limit > span) {
      const x = at(split);
      stroke(x, top, x, h, '#e6b99277', [3, 4]);
      for (const dx of [-2, 2]) stroke(x + dx - 2, top / 2 + 4, x + dx + 2, top / 2 - 4, '#ffd0aa');
    }
  }
  for (let j = 0; j <= q.beats * 2; j++) {
    const x = snap(at(j / 2)) + .5 / dpr;
    if (j % 2 === 0 || !mini) stroke(x, top, x, h, j % 8 === 0 ? '#e6b99255' : j % 2 === 0 ? '#dbac8940' : '#cb9e7b26', j % 2 ? [2, 5] : []);
    if (j % 2 === 0 && j < q.beats * 2) {
      ctx.fillStyle = j % 8 ? '#bc9984' : '#ffe6cc';
      ctx.fillText(j % 8 ? String(j / 2 % 4 + 1) : String((q.from + j / 2) / 4 + 1) + '.1', x, top / 2);
    }
  }
  const lanes = [...new Set(notes.map(n => n.lane))];
  if (!kit) lanes.sort((a, b) => b - a);
  const lane = n => lanes.indexOf(n.lane);
  const focusRow = base ? lane(base) : 0,
    room = h - top,
    count = Math.max(1, lanes.length);
  // Tutamaç ve yazı için yalnız bakılan satırda yer ayır. İpuçları gidince satırlar oynamaz.
  const before = mini ? 33 : big ? 51 : 39,
    after = mini ? 29 : big ? 45 : 35;
  const ping = show && a.pingPong >= 0.5 && N ? mini && count > 5 ? 5 : 14 : 0;
  const extraHeight = record ? 0 : mini ? 6 : big ? 13 : 10;
  const slot = Math.max(13, (room - before - after - ping - extraHeight) / count);
  const strip = record ? mini ? 18 : big ? 42 : 28 : count > 6 && !big ? mini ? 4 : 10 : Math.min(mini ? 9 : big ? 20 : 14, Math.ceil(slot * .56));
  const focusStrip = strip + extraHeight;
  const thickness = record ? mini ? 30 : big ? 69 : 48 : Math.min(mini ? 11 : big ? 25 : 16, Math.max(5, Math.floor(slot - strip - 1.5)));
  const row = i => snap(top + slot * (i + .5) + (i < focusRow ? 0 : before) + (i > focusRow ? after + ping + extraHeight : 0) - strip / 2 - thickness / 2) + thickness / 2;
  const stripTop = i => (record ? top + room / 2 - 18 : row(i)) + thickness / 2 + 1;
  const noteY = record ? top + room / 2 - 18 : row(focusRow),
    band = stripTop(focusRow);
  lanes.forEach((name, i) => {
    const y = row(i);
    stroke(left, y, w - right + 6, y, '#e0af8b17');
    if (kit) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f7d4bc';
      let label = notes.find(n => n.lane === name).name;
      if (ctx.measureText(label).width > left - 12) {
        while (label && ctx.measureText(label + '…').width > left - 12) label = label.slice(0, -1).trimEnd();
        label += '…';
      }
      ctx.fillText(label, left - 8, y);
    }
  });
  const geometry = n => ({
    x: at(Math.max(0, n.beat)),
    y: row(lane(n)),
    width: Math.max(mini ? 5 : 7, at(n.beat + length(n)) - at(Math.max(0, n.beat)) - 1)
  });
  const shape = (x, y, width, t, fill, outline) => {
    ctx.beginPath();
    ctx.roundRect(x, y - t / 2, width, t, Math.min(3, width / 3, t / 3));
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (outline) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  };
  const strength = k => clamp(1 - levelOf(a, k) / HEARD, 0, 1);
  const tone = (k, focus) => {
    const f = strength(k);
    // Başlar opak kalır. Diğer satırlarda yalnız üçüncü tekrardan itibaren geri çekil.
    const rgb = focus ? [242 + 13 * f, 97 + 93 * f, 69 + 65 * f] : [195 + 45 * f, 83 + 48 * f, 64 + 24 * f];
    const gain = focus || k <= 2 ? 1 : .45 + .42 * Math.min(1, 3 / N);
    return 'rgb(' + rgb.map(v => Math.round(v * gain)).join(',') + ')';
  };
  const bars = [];
  function echo(i, k) {
    const n = notes[i],
      focus = record || i === anchor;
    const beat = when(n?.beat ?? 0, k);
    if (beat < 0) return;
    if (beat >= limit) return;
    const x = at(beat),
      width = at(beat + (record ? q.beats : length(n))) - x;
    const line = n ? lane(n) : 0,
      space = line === focusRow ? focusStrip : strip;
    const scale = mini ? .62 : big ? 1.4 : 1;
    const f = strength(k);
    const head = Math.round(scale * (focus ? 5 + 10 * f : 4 + 7 * f));
    const t = Math.min(space, Math.round(scale * (focus ? 4 + 17 * f : 3 + 11 * f)));
    const y = stripTop(line) + space / 2;
    bars.push({
      i,
      k,
      x,
      y,
      width,
      t,
      head,
      space,
      focus,
      color: tone(k, focus)
    });
  }
  if (show) {
    for (let k = N; k > 0; k--) {
      if (record) echo(-1, k);else notes.forEach((n, i) => {
        if (active(i) || extra.includes(i)) echo(i, k);
      });
    }
    // Aynı satırda farklı notaların yankıları da komşu olabilir.
    const next = new Map();
    for (const b of [...bars].sort((a, b) => b.x - a.x)) {
      const x = snap(b.x),
        neighbor = next.get(b.y),
        gap = (neighbor?.x ?? w) - x;
      if (gap >= 2) {
        b.head = Math.min(b.head, Math.max(1, Math.floor(gap - 2)));
        next.set(b.y, {
          x,
          head: b.head
        });
      } else if (neighbor) b.head = Math.min(b.head, neighbor.head);
    }
    bars.sort((a, b) => Number(a.focus) - Number(b.focus));
  }
  function wave(x, y, width, t, color) {
    if (!peaks) return;
    const dx = width / peaks.length;
    ctx.fillStyle = color;
    for (let j = 0; j < peaks.length; j++) {
      const ht = Math.max(1, peaks[j] * t);
      ctx.fillRect(x + dx * j, y - ht / 2, Math.max(1, dx * .74), ht);
    }
  }
  // Önce gerçek uzunlukta kuyruklar, sonra bütün başlar. Üstteki notadan piksel ödünç alınmaz.
  for (const {
    x,
    y,
    width,
    t,
    color,
    focus
  } of bars) {
    const fade = ctx.createLinearGradient(x, y, x + width, y);
    fade.addColorStop(0, color);
    fade.addColorStop(1, 'transparent');
    if (record) wave(x, y, width, t, fade);else {
      ctx.fillStyle = fade;
      const thin = focus && strip >= 6 ? 2 : 1;
      ctx.fillRect(x, snap(y - thin / 2), width, thin);
    }
  }
  for (const {
    x,
    y,
    t,
    head,
    color
  } of bars) {
    ctx.fillStyle = color;
    ctx.fillRect(snap(x), snap(y - t / 2), head, t);
  }
  if (record) wave(left, noteY, unit * q.beats, thickness, direct ? '#fff0d5' : '#fff0d54d');
  notes.forEach((n, i) => {
    const {
        x,
        y,
        width
      } = geometry(n),
      lit = preview.includes(i);
    if (lit) {
      ctx.shadowColor = '#ff985c';
      ctx.shadowBlur = 10;
      shape(x - 1, y, width + 2, thickness + 1, null, '#ff9d50');
      ctx.shadowBlur = 0;
    }
    if (!direct) {
      shape(x, y, width, thickness, null, extra.includes(i) ? '#ff815e' : active(i) ? '#fff3d8' : '#b5998577');
    } else if (extra.includes(i) && !lit) {
      shape(x, y, width, thickness, null, '#ff815e');
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#e66c4f';
      ctx.fillRect(x, y, width, thickness / 2);
      ctx.restore();
    } else shape(x, y, width, thickness, lit ? '#fffde4' : off || active(i) ? preview.length ? '#ad9582' : '#fff3d8' : '#ad9582', active(i) ? '#2c1b14' : '#b59985bb');
  });
  notes.forEach((n, i) => {
    const b = holder.children[i],
      {
        x,
        y,
        width
      } = geometry(n);
    b.style.cssText = 'width:' + width + 'px;height:' + thickness + 'px;transform:translate(' + x + 'px,' + (y - thickness / 2) + 'px)';
  });
  const position = k => at(when(origin, k));
  if (ping) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 12px "Archivo Variable",sans-serif';
    for (let k = 1; k <= N; k++) {
      const x = position(k),
        dir = k % 2 ? t('left') : t('right'),
        space = position(k + 1) - x;
      const d = k % 2 ? -1 : 1,
        sy = band + focusStrip + ping / 2;
      ctx.fillStyle = '#ffe3bd';
      if (space < 12 || ping < 12) {
        const r = Math.min(3, space * .4, ping / 2);
        ctx.beginPath();
        ctx.moveTo(x + d * r, sy);
        ctx.lineTo(x - d * r, sy - r);
        ctx.lineTo(x - d * r, sy + r);
        ctx.fill();
      } else ctx.fillText(space >= 28 ? dir : k % 2 ? '←' : '→', x, sy);
    }
  }
  const measureY = noteY - thickness / 2 - 4;
  if (show && N) {
    const x = position(1),
      start = position(0);
    ctx.fillStyle = '#ffc397';
    ctx.fillRect(start, measureY, x - start, 1);
    ctx.fillRect(start, measureY - 2, 1, 5);
    ctx.fillRect(x - .5, measureY - 3, 1, 4);
    // Kılavuz notanın içinden geçer, tuş alanı bütünüyle notada kalır.
    ctx.fillStyle = '#b84c30';
    ctx.fillRect(x - .5, measureY + 1, 1, band - measureY - 1);
  }
  function handle(button, k) {
    const label = button.nextElementSibling,
      isFirst = button === first;
    button.hidden = label.hidden = !show || !isFirst && !N;
    if (button.hidden) return;
    const rad = button.offsetWidth / 2,
      x = position(k);
    const cy = isFirst ? measureY - 3 - rad : band + focusStrip + ping + rad;
    button.style.transform = 'translate(' + (x - rad) + 'px,' + (cy - rad) + 'px)';
    const gap = rad + (mini ? 5 : 8),
      reverse = x + gap + label.offsetWidth > w - 4;
    const tx = clamp(reverse ? x - gap - label.offsetWidth : x + gap, 2, w - label.offsetWidth - 2);
    const ty = isFirst ? Math.max(0, measureY - 5 - label.offsetHeight) : Math.min(h - label.offsetHeight, band + focusStrip + ping + 2);
    label.style.textAlign = reverse ? 'right' : 'left';
    label.style.transform = 'translate(' + tx + 'px,' + ty + 'px)';
  }
  handle(first, 1);
  handle(last, Math.max(1, N));
  return {
    unit,
    left
  };
}
