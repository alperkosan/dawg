/** "Is it wide, and what is left of it in mono?" Left against right as a cloud, and how much the two have in common, range by range. */
import React, { useMemo, useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { Look, REGIONS, balanceOf, correlation, widthOf } from '@/lib/listening/meters';
import { D, Dial, Faceplate, Group, Screen, Switch, U, usePlugin } from '../kit';
import { useSound } from './useSound';

const SIZE = 4096, POINTS = 2400, TRAIL = 4;
const short = (hz) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));
const signed = (v, digits = 2) => `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(digits)}`;

export default function StereoFieldUI(props) {
  const p = usePlugin(props), { v } = p, { t } = useLocale();
  const sound = useSound(p.effectNode, 1);
  const look = useMemo(() => new Look(sound.ring.rate, SIZE), [sound]);
  const live = useRef({ sums: REGIONS.map(() => [0, 0, 0]), trail: [], next: 0 });

  const draw = (ctx, w, h) => {
    const s = live.current, { ring } = sound;
    if (ring.head < s.next) s.next = 0;
    if (!v.freeze && !ring.silent() && ring.head - s.next >= SIZE / 4 && ring.head - ring.first >= SIZE) {
      const [left, right] = ring.take(ring.head - SIZE, SIZE), keep = Math.exp(-Math.min(SIZE, ring.head - s.next) / ring.rate / v.window); s.next = ring.head; look.take(left, right);
      REGIONS.forEach(([low, high], i) => { const now = look.both(low, high); s.sums[i] = s.sums[i].map((x, j) => x * keep + now[j]); });
      const cloud = new Float32Array(2 * POINTS), from = SIZE - POINTS, gain = 10 ** (v.zoom / 20);
      for (let i = 0; i < POINTS; i++) { const l = left[from + i] * gain, r = right[from + i] * gain; cloud[2 * i] = (r - l) / 2; cloud[2 * i + 1] = (l + r) / 2; }
      s.trail.push(cloud); if (s.trail.length > TRAIL) s.trail.shift();
    }
    const split = Math.round(Math.min(w * 0.5, h * 1.25)), cx = split / 2, cy = h / 2 - 12, reach = Math.min(split / 2 - 22, h / 2 - 34);
    ctx.strokeStyle = D.tone(0.22); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx, cy - reach); ctx.lineTo(cx + reach, cy); ctx.lineTo(cx, cy + reach); ctx.lineTo(cx - reach, cy); ctx.closePath(); ctx.stroke();
    D.line(ctx, cx, cy - reach, cx, cy + reach, D.tone(0.16)); D.line(ctx, cx - reach, cy, cx + reach, cy, D.tone(0.16));
    for (const [side, name] of [[-1, 'L'], [1, 'R']]) { D.line(ctx, cx, cy, cx + side * reach / 2, cy - reach / 2, D.tone(0.16)); D.text(ctx, name, cx + side * (reach / 2 + 12), cy - reach / 2 - 6, { align: side < 0 ? 'right' : 'left', alpha: 0.75, size: 13, weight: 600 }); }
    D.text(ctx, 'M', cx, cy - reach - 7, { align: 'center', alpha: 0.6, size: 12 }); D.text(ctx, 'S', cx + reach + 8, cy + 4, { alpha: 0.6, size: 12 });
    s.trail.forEach((cloud, age) => { ctx.fillStyle = D.tone(0.1 + (0.5 * (age + 1)) / TRAIL); for (let i = 0; i < POINTS; i++) { const x = cloud[2 * i] * reach, y = cloud[2 * i + 1] * reach; if ((x || y) && Math.abs(x) + Math.abs(y) < reach * 1.05) ctx.fillRect(cx + x - 0.7, cy - y - 0.7, 1.5, 1.5); } });

    const meter = (sums, x, y, wide, tall) => { const c = correlation(sums), middle = x + wide / 2; ctx.fillStyle = D.tone(0.1); ctx.fillRect(x, y - tall / 2, wide, tall); D.line(ctx, middle, y - tall / 2 - 3, middle, y + tall / 2 + 3, D.tone(0.5)); if (c === null) return '–'; ctx.fillStyle = c < 0 ? D.HIT : D.tone(0.85); ctx.fillRect(Math.min(middle, middle + c * wide / 2), y - tall / 2, Math.max(1.5, Math.abs(c) * wide / 2), tall); return signed(c); };
    const left = split + 10; ctx.fillStyle = D.SCREEN_SIDE; ctx.fillRect(split, 0, w - split, h);
    const columns = { bar: left + 104, wide: Math.max(60, w - left - 104 - 150) }, line = (h - 52) / (REGIONS.length + 1);
    D.text(ctx, t('meter.correlation'), columns.bar + columns.wide / 2, 20, { align: 'center', alpha: 0.65, size: 12 }); D.text(ctx, t('meter.width'), w - 16, 20, { align: 'right', alpha: 0.65, size: 12 });
    D.text(ctx, '-1', columns.bar, 34, { alpha: 0.4 }); D.text(ctx, '0', columns.bar + columns.wide / 2, 34, { align: 'center', alpha: 0.4 }); D.text(ctx, '+1', columns.bar + columns.wide, 34, { align: 'right', alpha: 0.4 });
    const whole = s.sums.reduce((a, b) => a.map((x, i) => x + b[i]), [0, 0, 0]);
    [[t('meter.all'), whole], ...REGIONS.map(([low, high], i) => [`${short(low)} - ${short(high)} Hz`, s.sums[i]]).reverse()].forEach(([name, sums], i) => {
      const y = 48 + line * (i + 0.5), text = meter(sums, columns.bar, y, columns.wide, Math.min(18, line * 0.5)), wide = widthOf(sums);
      D.text(ctx, name, left + 4, y + 4, { alpha: 0.9, size: 12, weight: i ? 500 : 700 }); D.text(ctx, text, columns.bar + columns.wide + 52, y + 5, { align: 'right', size: 14, weight: 700, color: text.startsWith('-') ? D.HIT : D.BONE }); D.text(ctx, wide === null ? '–' : `${wide.toFixed(0)} dB`, w - 16, y + 5, { align: 'right', alpha: 0.85, size: 13 });
    });
    const balance = balanceOf(whole); D.text(ctx, `${t('meter.balance')}  ${balance === null || Math.abs(balance) < 0.1 ? 'C' : `${balance > 0 ? 'L' : 'R'} ${Math.abs(balance).toFixed(1)} dB`}`, cx, h - 12, { align: 'center', alpha: 0.85, size: 13 });
  };

  return (
    <Faceplate plugin={p} screen={<Screen label={t('meter.stereoScreen')} draw={draw} />}>
      <Group>
        <Dial label={t('meter.zoomIn')} min={0} max={36} unit={U.db} bipolar={false} {...p.bind('zoom')} />
        <Dial label={t('meter.average')} min={0.1} max={5} curve="log" unit={U.sec} {...p.bind('window')} />
      </Group>
      <p style={{ flex: '1 1 180px', margin: 0, maxWidth: 360, color: 'var(--quiet)', lineHeight: 1.35 }}>{t('meter.stereoHint')}</p>
      <Group end><Switch label={t('meter.freeze')} {...p.bind('freeze')} /></Group>
    </Faceplate>
  );
}
