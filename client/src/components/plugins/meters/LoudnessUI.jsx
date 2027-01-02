/** "How loud is it, really, and how much room do the hits have?" Measured as services and broadcasters do, over the whole song. */
import React, { useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { D, Dial, Faceplate, Group, Screen, U, clamp, usePlugin } from '../kit';
import { Press } from './parts';
import { useSound } from './useSound';

const TOP = 0, SIDE = 250, BARS = 74;
const lufs = { ...U.db, show: (v) => `${v.toFixed(1)} LUFS` };
const figure = (v, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '–');
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export default function LoudnessUI(props) {
  const p = usePlugin(props), { v } = p, { t } = useLocale();
  const live = useRef({ now: null, history: [], every: 0.5 });
  useSound(p.effectNode, 0.2, (m) => {
    if (m.type === 'history') live.current = { now: null, history: [...m.values], every: m.every };
    if (m.type === 'loudness') { live.current.now = m; if (m.kept !== undefined) live.current.history.push(m.kept); }
  });
  const reset = () => p.effectNode?.port?.postMessage({ type: 'resetLoudness' });

  const draw = (ctx, w, h) => {
    const { now, history, every } = live.current, y = (level) => clamp(((TOP - level) / v.range) * h, 0, h), left = BARS, right = w - SIDE, wide = right - left;
    for (let level = -6; level > -v.range; level -= 6) { D.line(ctx, 0, y(level), right, y(level), D.tone(0.09)); D.text(ctx, String(level), left + 6, y(level) - 3, { alpha: 0.4 }); }
    // Momentary and short-term, side by side
    [['M', now?.momentary, now?.maxMomentary], ['S', now?.shortTerm, now?.maxShortTerm]].forEach(([name, level, most], i) => {
      const x = 12 + i * 30; ctx.fillStyle = D.tone(0.08); ctx.fillRect(x, 0, 22, h);
      if (Number.isFinite(level)) { ctx.fillStyle = D.tone(0.8); ctx.fillRect(x, y(level), 22, h - y(level)); }
      if (Number.isFinite(most)) D.line(ctx, x, y(most), x + 22, y(most), D.BONE, 2);
      D.text(ctx, name, x + 11, h - 8, { align: 'center', alpha: 1, weight: 700, color: Number.isFinite(level) && y(level) < h - 22 ? D.SCREEN : D.BONE });
    });
    // Short-term over the song
    if (history.length > 1) {
      const px = wide / Math.max(60 / every, history.length); ctx.beginPath(); ctx.moveTo(left, h);
      history.forEach((level, i) => ctx.lineTo(left + i * px, y(level))); ctx.lineTo(left + (history.length - 1) * px, h); ctx.fillStyle = D.tone(0.18); ctx.fill();
      ctx.beginPath(); history.forEach((level, i) => (i ? ctx.lineTo(left + i * px, y(level)) : ctx.moveTo(left, y(level)))); ctx.strokeStyle = D.tone(0.7); ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.setLineDash([3, 4]); D.line(ctx, left, y(v.target), right, y(v.target), D.tone(0.55)); ctx.setLineDash([]); D.text(ctx, `${t('meter.target')} ${v.target.toFixed(1)}`, right - 8, y(v.target) - 5, { align: 'right', alpha: 0.7 });
    if (Number.isFinite(now?.integrated)) D.line(ctx, left, y(now.integrated), right, y(now.integrated), D.BONE, 2);
    if (now) D.text(ctx, clock(now.seconds), right - 8, h - 8, { align: 'right', alpha: 0.6 });

    ctx.fillStyle = D.SCREEN_SIDE; ctx.fillRect(right, 0, SIDE, h);
    const x = right + 18, tall = Math.min(1, h / 290);
    D.text(ctx, t('meter.integrated'), x, 24 * tall, { alpha: 0.65, size: 12 }); D.text(ctx, figure(now?.integrated), x, 64 * tall, { size: 40, weight: 750, color: D.BONE }); D.text(ctx, 'LUFS', x + 104, 64 * tall, { alpha: 0.6, size: 13 });
    const rows = [['meter.shortTerm', now?.shortTerm, 'LUFS'], ['meter.momentary', now?.momentary, 'LUFS'], ['meter.truePeak', now?.truePeak, 'dBTP'], ['meter.loudnessRange', now?.range, 'LU'], ['PLR', now?.plr, 'dB'], ['PSR', now?.psr, 'dB'], ['RMS', now?.rms, 'dB']];
    rows.forEach(([name, value, unit], i) => { const at = (94 + i * 27) * tall; D.text(ctx, name.includes('.') ? t(name) : name, x, at, { alpha: 0.7, size: 12.5 }); D.text(ctx, figure(value), w - 58, at, { align: 'right', size: 16, weight: 700, color: D.BONE }); D.text(ctx, unit, w - 50, at, { alpha: 0.5 }); });
  };

  return (
    <Faceplate plugin={p} screen={<Screen label={t('meter.loudnessScreen')} draw={draw} />}>
      <Group>
        <Dial size="l" label={t('meter.target')} min={-36} max={-5} step={0.5} unit={lufs} {...p.bind('target')} />
        <Dial label={t('meter.range')} min={18} max={70} unit={U.db} {...p.bind('range')} />
      </Group>
      <Press onClick={reset}>{t('meter.restart')}</Press>
      <p style={{ flex: '1 1 180px', margin: 0, maxWidth: 340, color: 'var(--quiet)', lineHeight: 1.35 }}>{t('meter.loudnessHint')}</p>
    </Faceplate>
  );
}
