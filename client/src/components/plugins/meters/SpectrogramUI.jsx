/** "When does it ring, and for how long?" The same sound over time: notes upwards, seconds to the right, louder is lighter. */
import React, { useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { HEATS } from '@/lib/listening/paint';
import { hzOf, nameOf, spell } from '@/lib/listening/pitch';
import { HIGH, LOW, ROWS, SILENT, rowOf, soundMap } from '@/lib/listening/soundMap';
import { tilted } from '@/lib/listening/meters';
import { D, Dial, Faceplate, Group, Screen, Segments, Switch, U, clamp, usePlugin } from '../kit';
import { Pointer } from './parts';
import { beatOf, useSound } from './useSound';

const COLUMNS = 1200, LATE = 0.2; // s: the lowest notes are looked at this long to both sides of a moment
const BATCH = 4, MOST = 60, LEFT = 46;
const ZOOMS = { all: [LOW, HIGH], low: [LOW, 64], middle: [48, 100], high: [88, HIGH] };

export default function SpectrogramUI(props) {
  const p = usePlugin(props), { v } = p, { t } = useLocale();
  const sound = useSound(p.effectNode, 3);
  const live = useRef(null);
  const step = v.seconds / COLUMNS, [low, high] = ZOOMS[v.zoom] || ZOOMS.all;

  const begin = () => { const canvas = document.createElement('canvas'); canvas.width = COLUMNS; canvas.height = ROWS; return { canvas, step, levels: new Float32Array(COLUMNS * ROWS).fill(SILENT), beats: new Array(COLUMNS).fill(null), count: 0, next: null, look: '' }; };
  const colour = (s, from, to) => {
    const ctx = s.canvas.getContext('2d'), image = ctx.createImageData(1, ROWS);
    for (let c = from; c < to; c++) {
      const column = c % COLUMNS;
      for (let row = 0; row < ROWS; row++) { const note = LOW + row / 3, level = s.levels[column * ROWS + row] + tilted(hzOf(note), 3), [r, g, b] = HEATS[Math.round(clamp((level - v.top + v.range) / v.range, 0, 1) * 255)], at = 4 * (ROWS - 1 - row); image.data[at] = r; image.data[at + 1] = g; image.data[at + 2] = b; image.data[at + 3] = 255; }
      ctx.putImageData(image, column, 0);
    }
  };

  const draw = (ctx, w, h) => {
    if (!live.current || live.current.step !== step) live.current = begin();
    const s = live.current, { ring } = sound, { rate } = ring, ready = ring.head - LATE * rate;
    if (s.next === null || s.next < ring.first + LATE * rate || s.next > ring.head) s.next = Math.max(ring.first + LATE * rate, ready - BATCH * step * rate);
    const count = Math.min(MOST, Math.floor((ready - s.next) / (step * rate)));
    if (count >= BATCH) {
      if (!v.freeze && !ring.silent()) { // it holds still when the music does
        const from = Math.round(s.next - LATE * rate), [left, right] = ring.take(from, Math.ceil((count * step + 2 * LATE) * rate)), at = (s.next - from) / rate;
        const { level } = soundMap([left, right], rate, { from: at, to: at + count * step, step });
        for (let c = 0; c < count; c++) { const column = (s.count + c) % COLUMNS; s.levels.set(level.subarray(c * ROWS, (c + 1) * ROWS), column * ROWS); s.beats[column] = beatOf(sound, s.next + c * step * rate); }
        colour(s, s.count, s.count + count); s.count += count;
      }
      s.next += count * step * rate;
    }
    const seen = `${v.top}${v.range}`; if (s.look !== seen) { s.look = seen; colour(s, Math.max(0, s.count - COLUMNS), s.count); }

    const wide = w - LEFT, top = (ROWS - 1 - rowOf(high)), tall = rowOf(high) - rowOf(low), split = s.count % COLUMNS;
    ctx.imageSmoothingEnabled = true;
    if (s.count >= COLUMNS) { const first = ((COLUMNS - split) / COLUMNS) * wide; ctx.drawImage(s.canvas, split, top, COLUMNS - split, tall, LEFT, 0, first, h); if (split) ctx.drawImage(s.canvas, 0, top, split, tall, LEFT + first, 0, wide - first, h); } else if (s.count) ctx.drawImage(s.canvas, 0, top, s.count, tall, LEFT, 0, (s.count / COLUMNS) * wide, h);

    const shown = Math.min(s.count, COLUMNS), start = s.count - shown, bar = sound.clock?.bar || 4;
    for (let i = 1; i < shown; i++) { const a = s.beats[(start + i - 1) % COLUMNS], b = s.beats[(start + i) % COLUMNS]; if (a === null || b === null || Math.floor(a) === Math.floor(b)) continue; const x = LEFT + (i / COLUMNS) * wide, first = Math.floor(b) % bar === 0; D.line(ctx, x, 0, x, h, D.tone(first ? 0.4 : 0.14)); if (first) D.text(ctx, String(Math.floor(b) / bar + 1), x + 4, 13, { alpha: 0.8 }); }
    const room = h / (high - low), every = room > 12 ? 1 : 12;
    for (let note = Math.ceil(low); note < high; note++) if (note % every === 0) { const y = h - ((note - low) / (high - low)) * h; if (note % 12 === 0) D.line(ctx, LEFT, y, w, y, D.tone(0.13)); D.text(ctx, nameOf(note), LEFT - 6, y + 4, { align: 'right', alpha: [1, 3, 6, 8, 10].includes(note % 12) ? 0.4 : 0.75 }); }
    if (!s.count) D.text(ctx, t('meter.waiting'), w / 2, h / 2, { align: 'center', size: 14, alpha: 0.7 });
  };

  const read = (x, y, w, h) => {
    const s = live.current, column = Math.floor(((x - LEFT) / (w - LEFT)) * COLUMNS), shown = s && Math.min(s.count, COLUMNS);
    if (!s || column < 0 || column >= shown) return '';
    const note = low + (1 - y / h) * (high - low), at = (s.count - shown + column) % COLUMNS, beat = s.beats[at], bar = sound.clock?.bar || 4, level = s.levels[at * ROWS + clamp(Math.round(rowOf(note)), 0, ROWS - 1)];
    return `${beat === null ? '' : `${Math.floor(beat / bar) + 1}.${Math.floor(beat % bar) + 1}   `}${U.hz.show(hzOf(note))}   ${spell(note, 15)}   ${level > -110 ? `${level.toFixed(0)} dB` : '-'}`;
  };

  return (
    <Faceplate plugin={p} screen={<Screen label={t('meter.spectrogramScreen')} draw={draw}><Pointer read={read} /></Screen>}>
      <Group>
        <Dial size="l" label={t('meter.time')} min={1} max={30} curve="log" unit={{ ...U.sec, show: (x) => `${x.toFixed(1)} s` }} {...p.bind('seconds')} />
        <Dial label={t('meter.light')} min={-60} max={6} unit={U.db} {...p.bind('top')} />
        <Dial label={t('meter.range')} min={24} max={100} unit={U.db} {...p.bind('range')} />
      </Group>
      <Segments label={t('meter.zoom')} options={['all', 'low', 'middle', 'high'].map((value) => ({ value, label: t(`meter.zoom.${value}`) }))} {...p.bind('zoom')} />
      <Group end><Switch label={t('meter.freeze')} {...p.bind('freeze')} /></Group>
    </Faceplate>
  );
}
