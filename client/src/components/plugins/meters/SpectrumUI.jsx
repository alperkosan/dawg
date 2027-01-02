/** "Which frequency is it?" Everything a channel has, from the lowest to the highest, with the names of what stands out. */
import React, { useMemo, useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { Look, peaksOf, smooth, tilted } from '@/lib/listening/meters';
import { noteOf, spell } from '@/lib/listening/pitch';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, usePlugin } from '../kit';
import { Pointer, Press } from './parts';
import { useSound } from './useSound';

const LABELS_MS = 450;
const VIEWS = { stereo: ['stereo'], sides: ['left', 'right'], ms: ['mid', 'side'] };
const slopeUnit = { ...U.db, show: (v) => `${v.toFixed(1)} dB/oct` };
const db = (power) => (power > 1e-14 ? 10 * Math.log10(power) : -140);

export default function SpectrumUI(props) {
  const p = usePlugin(props), { v } = p, { t } = useLocale();
  const sound = useSound(p.effectNode, 2);
  const look = useMemo(() => new Look(sound.ring.rate, v.size), [sound, v.size]);
  const live = useRef({});
  const views = VIEWS[v.view] || VIEWS.stereo;
  const clear = () => { live.current = {}; };
  const key = `${v.size}${v.view}`;
  if (live.current.key !== key) live.current = { key };
  const yOf = (level, hz, h) => ((-level - tilted(hz, v.slope)) / v.range) * h;

  const draw = (ctx, w, h, now) => {
    const s = live.current, { ring } = sound, seconds = Math.min(0.2, (now - (s.at ?? now)) / 1000);
    s.at = now;
    if (!v.freeze && ring.head !== s.head && ring.head - ring.first > v.size / 2 && !ring.silent()) {
      s.head = ring.head;
      const [left, right] = ring.take(ring.head - v.size, v.size); look.take(left, right);
      s.power ||= views.map(() => new Float64Array(v.size / 2)); s.hold ||= new Float64Array(v.size / 2); s.calm ||= views.map(() => new Float64Array(v.size / 2)); s.now ||= new Float64Array(v.size / 2);
      const keep = s.started ? Math.exp(-seconds / Math.max(0.01, v.average)) : 0; s.started = true;
      views.forEach((view, i) => { look.power(view, s.now); const own = s.power[i]; for (let k = 0; k < own.length; k++) own[k] = own[k] * keep + s.now[k] * (1 - keep); smooth(own, v.smooth, s.calm[i]); });
      for (let k = 0; k < s.hold.length; k++) if (s.calm[0][k] > s.hold[k]) s.hold[k] = s.calm[0][k];
      if (now - (s.named ?? 0) > LABELS_MS) { s.named = now; s.peaks = peaksOf(s.power[0], look.binHz, { floor: -v.range + 6 }); }
    }

    D.freqGrid(ctx, w, h);
    for (let level = -12; level > -v.range; level -= 12) { const y = yOf(level, 1000, h); D.line(ctx, 0, y, w, y, D.tone(0.09)); D.text(ctx, String(level), 8, y - 4, { alpha: 0.4 }); }
    if (!s.calm) { D.text(ctx, t('meter.waiting'), w / 2, h / 2, { align: 'center', size: 14, alpha: 0.7 }); return; }
    const path = (power) => {
      ctx.beginPath();
      for (let x = 0; x <= w; x += 1.5) {
        const a = D.xFreq(x, w) / look.binHz, b = D.xFreq(x + 1.5, w) / look.binHz; let level;
        if (Math.floor(b) <= Math.floor(a)) { const i = Math.min(power.length - 2, Math.floor(a)); level = db(power[i]) + (db(power[i + 1]) - db(power[i])) * (a - i); } else { let most = 0; for (let i = Math.ceil(a); i <= Math.min(power.length - 1, b); i++) if (power[i] > most) most = power[i]; level = db(most); }
        const y = clamp(yOf(level, D.xFreq(x, w), h), -4, h + 4); if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
    };
    path(s.calm[0]); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fillStyle = D.tone(0.2); ctx.fill();
    path(s.calm[0]); ctx.strokeStyle = D.tone(0.95); ctx.lineWidth = 1.8; ctx.stroke();
    if (s.calm[1]) { path(s.calm[1]); ctx.strokeStyle = D.tone(0.55); ctx.setLineDash([5, 3]); ctx.stroke(); ctx.setLineDash([]); }
    if (v.hold) { path(s.hold); ctx.strokeStyle = D.tone(0.4); ctx.lineWidth = 1; ctx.stroke(); }

    const taken = [];
    for (const { hz, note, level } of s.peaks || []) {
      const x = D.freqX(hz, w), y = clamp(yOf(level, hz, h), 34, h - 30), text = `${U.hz.show(hz)}  ${spell(note, 8)}`, half = ctx.measureText(text).width / 2 + 10, cx = clamp(x, half, w - half);
      if (taken.some((o) => Math.abs(o.x - cx) < o.half + half && Math.abs(o.y - y) < 16)) continue;
      taken.push({ x: cx, y, half }); D.line(ctx, x, y - 4, x, y - 9, D.tone(0.6)); D.text(ctx, text, cx, y - 14, { align: 'center', alpha: 0.95, size: 12, weight: 600 });
    }
    if (views.length > 1) D.text(ctx, `${t(`meter.${views[0]}`)}  /  - - ${t(`meter.${views[1]}`)}`, w - 12, 18, { align: 'right', alpha: 0.7, size: 12 });
  };

  const read = (x, y, w) => {
    const hz = D.xFreq(x, w), s = live.current, level = s.calm && db(s.calm[0][Math.min(s.calm[0].length - 1, Math.round(hz / look.binHz))]);
    return `${U.hz.show(hz)}   ${spell(noteOf(hz), 15)}${level > -130 ? `   ${level.toFixed(1)} dB` : ''}`;
  };

  return (
    <Faceplate plugin={p} screen={<Screen label={t('meter.spectrumScreen')} draw={draw}><Pointer read={read} /></Screen>}>
      <Group>
        <Dial label={t('meter.average')} min={0.03} max={10} curve="log" unit={U.sec} {...p.bind('average')} />
        <Dial label={t('meter.slope')} min={0} max={6} step={0.5} unit={slopeUnit} {...p.bind('slope')} />
        <Dial label={t('meter.range')} min={36} max={120} unit={U.db} {...p.bind('range')} />
      </Group>
      <Stack>
        <Segments label={t('meter.view')} options={[{ value: 'stereo', label: t('meter.stereo') }, { value: 'sides', label: 'L / R' }, { value: 'ms', label: 'M / S' }]} {...p.bind('view')} />
        <Segments label={t('meter.detail')} options={[{ value: 4096, label: t('meter.fast') }, { value: 8192, label: t('meter.even') }, { value: 16384, label: t('meter.fine') }]} {...p.bind('size')} />
      </Stack>
      <Stack>
        <Segments label={t('meter.smooth')} options={[{ value: 0, label: t('meter.off') }, { value: 1 / 12, label: '1/12' }, { value: 1 / 6, label: '1/6' }, { value: 1 / 3, label: '1/3' }]} {...p.bind('smooth')} />
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}><Switch label={t('meter.hold')} {...p.bind('hold')} /><Press onClick={clear}>{t('meter.clear')}</Press></div>
      </Stack>
      <Group end><Switch label={t('meter.freeze')} {...p.bind('freeze')} /></Group>
    </Faceplate>
  );
}
