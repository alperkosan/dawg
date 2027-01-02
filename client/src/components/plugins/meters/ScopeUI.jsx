/** "Do the kick and the bass meet, and where does the sound stop?" The wave itself, held to the beat of the song. */
import React, { useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { D, Dial, Faceplate, Group, Pick, Screen, Segments, Switch, U, clamp, toDb, usePlugin } from '../kit';
import { Pointer } from './parts';
import { beatOf, useOther, useSound } from './useSound';

const SPANS = [[0.25, '1/16'], [0.5, '1/8'], [1, '1/4'], [2, '1/2'], [4, '1'], [8, '2']];

export default function ScopeUI(props) {
  const p = usePlugin(props), { v } = p, { t } = useLocale();
  const sound = useSound(p.effectNode, 12);
  const other = useOther(p.effectNode, v.over, 12), tracks = useMixerStore((s) => s.mixerTracks);
  const others = [{ value: '', label: t('meter.nobody') }, ...tracks.filter((x) => x.id !== p.trackId).map(({ id, name }) => ({ value: id, label: name }))];
  const live = useRef({});
  const gain = 10 ** (v.zoom / 20);

  const draw = (ctx, w, h) => {
    const s = live.current, { ring, clock } = sound;
    const quiet = ring.silent(0.5) && (!other || other.silent(0.5));
    if (!v.freeze && ring.head !== s.head && !quiet) {
      s.head = other ? Math.min(ring.head, other.head) : ring.head; s.ring = ring; s.beat = beatOf(sound, s.head); s.bpm = clock?.bpm || s.bpm || 120;
    }
    const lanes = v.sides === 'both' ? [[0], [1]] : [[0, 1]], perBeat = (60 / (s.bpm || 120)) * ring.rate, span = v.span * perBeat;
    const tall = h / lanes.length;
    lanes.forEach((_, lane) => { const middle = tall * (lane + 0.5); D.line(ctx, 0, middle, w, middle, D.tone(0.3)); for (const level of [-6, -12, -24]) for (const sign of [-1, 1]) { const y = middle - sign * 10 ** (level / 20) * gain * tall * 0.46; if (Math.abs(y - middle) < tall / 2) { D.line(ctx, 0, y, w, y, D.tone(0.06)); if (sign > 0) D.text(ctx, String(level), 6, y - 3, { alpha: 0.35 }); } } });
    const marks = v.span >= 4 ? v.span : 4; for (let i = 1; i < marks; i++) D.line(ctx, (i / marks) * w, 0, (i / marks) * w, h, D.tone(0.1));
    if (!s.ring) { D.text(ctx, t('meter.waiting'), w / 2, h / 2 - 12, { align: 'center', size: 14, alpha: 0.7 }); return; }

    // Held to the beat, the picture is written over from the left. While the song stands still it shows the last moment
    const phase = s.beat === null ? 1 : (((s.beat % v.span) + v.span) % v.span) / v.span, start = s.head - phase * span, columns = Math.ceil(w);
    const trace = (of, sides, middle, style) => {
      ctx.fillStyle = style;
      for (let x = 0; x < columns; x++) {
        const back = (x / columns) > phase ? span : 0, from = start + (x / columns) * span - back, to = from + span / columns; let low = 0, high = 0, found = false;
        for (const side of sides) { const e = of.extremes(side, from, Math.max(to, from + 1)); if (e) { found = true; low += e[0] / sides.length; high += e[1] / sides.length; } }
        if (!found) continue;
        const a = clamp(middle - high * gain * tall * 0.46, middle - tall / 2, middle + tall / 2), b = clamp(middle - low * gain * tall * 0.46, middle - tall / 2, middle + tall / 2); ctx.fillRect(x, a, 1, Math.max(1.2, b - a));
      }
    };
    lanes.forEach((sides, lane) => { const middle = tall * (lane + 0.5); if (other) trace(other, sides, middle, D.tone(0.48)); trace(s.ring, sides, middle, other ? D.tone(0.92) : D.tone(0.82)); if (lanes.length > 1) D.text(ctx, 'LR'[lane], w - 14, tall * lane + 18, { align: 'right', alpha: 0.6, size: 12 }); });
    if (s.beat !== null) D.line(ctx, phase * w, 0, phase * w, h, D.tone(0.45));
  };

  const read = (x, y, w, h) => {
    const s = live.current, tall = v.sides === 'both' ? h / 2 : h, level = Math.abs(((y % tall) - tall / 2) / (tall * 0.46)) / gain, ms = ((x / w) * v.span * 60000) / (s.bpm || 120);
    return `${ms.toFixed(ms < 100 ? 1 : 0)} ms   ${level > 1e-4 ? `${toDb(level).toFixed(1)} dB` : ''}`;
  };

  return (
    <Faceplate plugin={p} screen={<Screen label={t('meter.scopeScreen')} draw={draw}><Pointer read={read} /></Screen>}>
      <Group><Dial size="l" label={t('meter.zoomIn')} min={-6} max={36} unit={U.db} bipolar={false} {...p.bind('zoom')} /></Group>
      <Segments label={t('meter.span')} options={SPANS.map(([value, label]) => ({ value, label, title: value >= 4 ? t('meter.bars') : undefined }))} {...p.bind('span')} />
      <Segments label={t('meter.view')} options={[{ value: 'mix', label: t('meter.together') }, { value: 'both', label: 'L / R' }]} {...p.bind('sides')} />
      <Pick label={t('meter.over')} options={others} {...p.bind('over')} />
      <Group end><Switch label={t('meter.freeze')} {...p.bind('freeze')} /></Group>
    </Faceplate>
  );
}
