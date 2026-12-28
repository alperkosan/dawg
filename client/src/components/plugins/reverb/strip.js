import { beatsOf, decayAt, mixOf, secondsOf } from '@/lib/audio/effects/reverb/rules';
import { canvas } from './scene';

// Absolute beats for every tempo lookup. A note crossing a page keeps its real end.
export function tails(q, picked, a, rate) {
  const time = decayAt(a, 500, rate);
  const open = new Set(q.notes.filter((n) => picked.has(n.key)).map((n) => n.onset));
  const notes = q.notes.map((n) => {
    const chosen = !picked.size || picked.has(n.key);
    const off = n.beat + n.len;
    return { ...n, chosen, shared: !chosen && open.has(n.onset), off, end: off + beatsOf(time, q.map, q.from + off) };
  });
  const off = notes.find((n) => n.chosen)?.off ?? 0;
  return { notes, off, time, span: beatsOf(time, q.map, q.from + off) };
}

// Keep two bars linear, then compress the continuation. The inverse is frozen during a drag.
export function ruler(q, w, left, last) {
  const end = w - 16, split = end - (w - left) * 0.13, unit = (split - left) / q.beats;
  const extent = last + beatsOf(20, q.map, q.from + last);
  const scale = (end - split) / Math.log1p(extent - q.beats);
  const at = (b) => b <= q.beats ? left + b * unit : split + scale * Math.log1p(b - q.beats);
  const beat = (x) => x <= split ? (x - left) / unit : q.beats + Math.expm1((Math.min(x, end) - split) / scale);
  return { at, beat, split, unit };
}

export function decayFor({ a, rate, q, off, beat, endpoint }, dx) {
  const seconds = secondsOf(beat(endpoint + dx) - off, q.map, q.from + off);
  let lo = 0.1, hi = 20;
  for (let i = 0; i < 14; i++) {
    const decay = (lo + hi) / 2;
    if (decayAt({ ...a, decay }, 500, rate) < seconds) lo = decay;
    else hi = decay;
  }
  return Math.round((lo + hi) * 50) / 100;
}

// A chord has one hit area, but each of its notes has its own sustain and tail.
export function strokes(notes) {
  const groups = new Map();
  for (const n of notes) {
    const id = JSON.stringify([n.sound, n.onset]);
    if (!groups.has(id)) groups.set(id, { id, note: n, keys: [] });
    if (n.selectable) groups.get(id).keys.push(n.key);
  }
  return [...groups.values()];
}

export function draw(el, buttons, handle, { a, rate, q, model, hits, words, mini, off, peaks, blank }) {
  const { c, w, h } = canvas(el);
  if (w < 60 || h < 30) return null;
  const { notes, off: start, span } = model, { choose, t } = words;
  const lanes = [...new Map(notes.map((n) => [n.sound, n.name])).entries()];
  const rows = Math.max(1, lanes.length), many = rows > 1;
  const left = many ? Math.min(mini ? 44 : 84, Math.ceil(Math.max(...lanes.map(([, s]) => s.length)) * 7 + 8)) : 13;
  const last = notes.reduce((end, n) => Math.max(end, n.off), q.beats);
  const grid = ruler(q, w, left, last), { at, split } = grid;
  const top = mini ? 3 : 19, bottom = h - (mini ? 22 : 28), height = (bottom - top) / rows;
  const endpoint = at(start + span), Y = h - (mini ? 11 : 14);
  const line = (x, y, X, B, k, l = 1) => {
    c.beginPath(); c.moveTo(x, y); c.lineTo(X, B); c.strokeStyle = k; c.lineWidth = l; c.stroke();
  };
  const label = (s, x, y, k, max = w, size = w > 800 ? 14 : 12) => {
    c.font = '540 ' + size + 'px "Archivo Variable", sans-serif';
    c.fillStyle = k;
    c.fillText(s, x, y, max);
  };
  for (let i = 0; i <= q.beats; i++) {
    const x = Math.round(at(i)) + 0.5;
    line(x, mini ? 0 : 17, x, bottom + 2, i % 4 ? '#4c4e68' : '#8286aa');
    if (!mini && i < q.beats) label(String(i % 4 + 1), x - 3, 14, i % 4 ? '#c6c9e2' : '#fff');
  }
  if (!mini) label(choose('devam', 'tail'), split + 6, 14, '#b6bad5');
  const tracks = new Map();
  lanes.forEach(([id, name], j) => {
    const y = top + height * j;
    tracks.set(id, y);
    if (j) line(left, y, w, y, '#3d3d56');
    if (many && height >= 7) {
      const chars = Math.floor((left - 4) / 6);
      label(name.length > chars ? name.slice(0, chars - 1) + '…' : name, 0, y + height / 2 + Math.min(4, height / 3),
        a.only && notes.some((n) => n.sound === id && n.chosen) ? '#ffe0a2' : '#dfe1ff', left - 5, Math.min(12, height));
    }
  });
  if (q.record && peaks) {
    c.fillStyle = '#d7d9fa';
    peaks.forEach((value, i) => {
      const size = Math.max(1, height * value);
      c.fillRect(left + (split - left) * i / peaks.length, top + (height - size) / 2, 1.6, size);
    });
  }
  if (q.empty) label(t(blank ? 'noSound' : 'emptyPage'), left + 6, top + height * 0.65, '#dddff8', split - left - 8);

  const on = a.wet > 0 && !off && !blank;
  const level = on ? Math.sqrt(mixOf(a).wet / mixOf({ ...a, wet: 1, distance: 1 }).wet) : 0;
  const pitches = notes.map((n) => n.m), low = Math.min(...pitches), range = Math.max(...pitches) - low;
  const melody = !many && range > 0;
  c.save();
  c.beginPath(); c.rect(left, top, w - left, bottom - top); c.clip();
  for (const n of notes) {
    const x = Math.max(left, at(n.beat)), fall = at(n.off), finish = at(n.end);
    const y = tracks.get(n.sound) + height * (melody ? 0.73 - 0.58 * (n.m - low) / range : 0.5);
    const thick = melody ? Math.min(8, height * 0.1) : Math.min(many ? 16 : 28, height * 0.7);
    const tail = height * level * (melody ? 0.21 : 0.94), base = y + (melody ? tail : tail / 2);
    if ((n.chosen || n.shared) && on) {
      const grad = c.createLinearGradient(fall, 0, finish, 0);
      grad.addColorStop(0, n.shared ? '#eca38f' : '#b2b7fb'); grad.addColorStop(1, '#9299ec30');
      c.fillStyle = grad; c.beginPath(); c.moveTo(x, base - tail); c.lineTo(fall, base - tail);
      c.lineTo(finish, base); c.lineTo(x, base); c.closePath(); c.fill();
    }
    const width = Math.max(2, fall - x);
    c.fillStyle = !on ? '#9195ae' : n.chosen ? '#ffe0a2' : n.shared ? '#ffae95' : '#9195ae';
    // A note that is held lies on top of the room it fills, or the room would seem to begin when it ends
    const held = !melody && on && (n.chosen || n.shared) && width > 2 * thick, tall = held ? Math.max(3, thick * 0.36) : thick, up = held ? base - tail - tall / 2 : y - thick / 2;
    c.fillRect(x, up, width, tall);
    if (n.shared && on) {
      c.fillStyle = '#342638'; c.fillRect(x + 1, up + 1, width - 2, Math.max(1, tall / 2 - 1));
    }
  }
  c.restore();
  const next = new Map();
  for (let i = hits.length - 1; i >= 0; i--) {
    const n = hits[i].note, x = Math.max(left, at(n.beat)), edge = next.get(n.sound) ?? split;
    const begin = Math.max(left - 4, x - 4);
    next.set(n.sound, begin);
    Object.assign(buttons.children[i].style, { left: begin + 'px', top: tracks.get(n.sound) + 'px',
      width: Math.max(2, Math.min(edge, Math.max(x + 12, at(n.off))) - begin) + 'px', height: height + 'px' });
  }
  const color = on ? '#ffe0a2' : '#9294ae';
  line(at(start), Y - 6, at(start), Y + 2, color, 2);
  line(at(start), Y, endpoint, Y, color, 2);
  handle.style.left = endpoint + 'px'; handle.style.background = color;
  return { ...grid, endpoint, off: start, q, rate, a };
}
