/**
 * Multiband compressor: every part of the spectrum in a column of its own, as wide as it reaches, and in it the last moments of that part.
 * The line across a column is its threshold; what is red above it is being taken away. The deck belongs to the column that was touched last.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, fromPos, toDb, toPos, useNodeMessages, usePlugin } from '../kit';
import { MOST_BANDS, NAMES, cutRange, cutsOf } from './cuts';

const TOP = 0, BOTTOM = -60; // dB
const STRIP = 46; // px, names and figures under the columns
const STEP = 3; // px for one message
const pos = (hz) => toPos(hz, D.FMIN, D.FMAX, 'log'), hertz = (x) => fromPos(x, D.FMIN, D.FMAX, 'log');

export default function MultibandUI(props) {
  const p = usePlugin(props), { v, effectNode } = p, { t } = useLocale();
  const past = useRef([]), calm = useRef(Array(MOST_BANDS).fill(0));
  const [chosen, setChosen] = useState(0), [hear, setHear] = useState(false), [height, setHeight] = useState(300);
  const count = clamp(Math.round(v.count), 2, MOST_BANDS), at = Math.min(chosen, count - 1), names = NAMES[count].map((name) => t(`bands.${name}`));
  const cuts = cutsOf(v), edges = [0, ...cuts.map(pos), 1], key = (i, name) => `band${i + 1}${name}`;

  useNodeMessages(effectNode, (m) => {
    if (m.type !== 'bands') return;
    past.current.push(m.bands);
    if (past.current.length > 1200) past.current.splice(0, 400);
    m.bands.forEach(({ taken }, i) => { calm.current[i] += (taken - calm.current[i]) * (taken > calm.current[i] ? 0.6 : 0.15); });
  });
  // Listening to one part ends with the window
  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'hear', band: hear ? at : -1 });
    return () => { if (hear) effectNode?.port?.postMessage({ type: 'hear', band: -1 }); };
  }, [effectNode, hear, at]);

  const draw = (ctx, w, h) => {
    if (h !== height) setHeight(h);
    const floor = h - STRIP, y = (db) => clamp(D.dbY(db, floor, TOP, BOTTOM), 0, floor), list = past.current;
    for (let b = 0; b < count; b++) {
      const left = edges[b] * w + (b ? 1 : 0), right = edges[b + 1] * w, on = v[key(b, 'On')] >= 0.5, sounds = !hear || b === at;
      if (b === at) { ctx.fillStyle = D.tone(0.07); ctx.fillRect(left, 0, right - left, h); }
      ctx.save(); ctx.beginPath(); ctx.rect(left, 0, right - left, h); ctx.clip();
      const shown = Math.min(list.length, Math.ceil((right - left) / STEP));
      for (let i = 0; i < shown; i++) {
        const part = list[list.length - 1 - i][b];
        if (!part) break;
        const x = right - (i + 1) * STEP, came = y(toDb(part.level)), rest = y(toDb(part.level) - part.taken);
        ctx.fillStyle = D.tone(!sounds ? 0.16 : on ? 0.72 : 0.34); ctx.fillRect(x, rest, STEP - 1, floor - rest);
        if (rest - came >= 1) { ctx.fillStyle = D.hit(sounds ? 1 : 0.4); ctx.fillRect(x, came, STEP - 1, rest - came); }
      }
      if (on) D.line(ctx, left, y(v[key(b, 'Threshold')]), right, y(v[key(b, 'Threshold')]), D.BONE, 2);
      const gain = v[key(b, 'Gain')], narrow = right - left < 150;
      D.text(ctx, names[b], left + 12, h - (narrow ? 25 : 17), { alpha: b === at ? 1 : 0.7, size: 14, weight: 600 });
      if (on) D.text(ctx, calm.current[b] < 0.05 ? '0.0' : `-${calm.current[b].toFixed(1)}`, narrow ? left + 12 : right - 12, h - (narrow ? 8 : 15), { align: narrow ? 'left' : 'right', size: narrow ? 14 : 20, weight: 700, color: D.HIT });
      if (on && Math.abs(gain) >= 0.05) D.text(ctx, `${gain > 0 ? '+' : ''}${gain.toFixed(1)} dB`, left + 12, 20, { alpha: 0.8, size: 12, weight: 600 });
      ctx.restore();
    }
    D.line(ctx, 0, floor, w, floor, D.tone(0.18));
  };

  const share = (height - STRIP) / height; // part of the screen the levels use
  const handles = [
    ...Array.from({ length: count }, (_, b) => ({
      id: `line-${b}`, axis: 'y', label: `${names[b]}, threshold`, text: U.db.show(v[key(b, 'Threshold')]),
      x: (edges[b] + edges[b + 1]) / 2, y: ((TOP - v[key(b, 'Threshold')]) / (TOP - BOTTOM)) * share,
      onDrag: ({ y }) => { setChosen(b); p.set(key(b, 'Threshold'), clamp(TOP - (y / share) * (TOP - BOTTOM), BOTTOM, TOP)); },
      onReset: () => p.set(key(b, 'Threshold'), p.defaults[key(b, 'Threshold')]),
      onWheel: (dir) => { setChosen(b); p.set(key(b, 'Threshold'), clamp(v[key(b, 'Threshold')] + dir * 0.5, BOTTOM, TOP)); },
    })),
    ...cuts.map((hz, i) => {
      const [low, high] = cutRange(v, i);
      return {
        id: `cut-${i}`, shape: 'line', axis: 'x', x: edges[i + 1], y: 0, label: t('bands.cut'), text: U.hz.show(hz),
        onDrag: ({ x }) => p.set(`cut${i + 1}`, clamp(hertz(x), low, high)), onReset: () => p.set(`cut${i + 1}`, clamp(p.defaults[`cut${i + 1}`], low, high)),
      };
    }),
  ];
  const choose = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    setChosen(Math.max(0, edges.findIndex((edge, i) => i && x < edge) - 1));
  };

  const mix = <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>, off = v[key(at, 'On')] < 0.5;
  const one = (
    <>
      <Stack>
        <Segments label={t('bands.band')} value={at} onChange={setChosen} options={names.map((label, value) => ({ value, label }))} />
        <div style={{ display: 'flex', gap: 16 }}>
          <Switch label={t('bands.on')} title={t('bands.onHint')} {...p.bind(key(at, 'On'))} />
          <Switch label={t('bands.hear')} title={t('bands.hearHint')} on={true} off={false} value={hear} onChange={setHear} />
        </div>
      </Stack>
      <Group>
        <Dial size="l" label="Threshold" min={-60} max={0} unit={U.db} disabled={off} {...p.bind(key(at, 'Threshold'))} />
        <Dial label="Ratio" min={1} max={20} curve="log" unit={U.ratio} disabled={off} {...p.bind(key(at, 'Ratio'))} />
      </Group>
      <Group>
        <Dial label="Attack" min={0.1} max={200} curve="log" unit={U.ms} disabled={off} {...p.bind(key(at, 'Attack'))} />
        <Dial label="Release" min={5} max={2000} curve="log" unit={U.ms} disabled={off} {...p.bind(key(at, 'Release'))} />
        <Dial label="Gain" min={-18} max={18} unit={U.db} disabled={off} {...p.bind(key(at, 'Gain'))} />
      </Group>
      {mix}
    </>
  );
  const all = (
    <>
      <Stack><Segments label={t('bands.count')} options={[2, 3, 4].map((value) => ({ value, label: String(value) }))} {...p.bind('count')} value={count} /></Stack>
      <Group label={t('bands.cuts')}>
        {cuts.map((hz, i) => { const [low, high] = cutRange(v, i); return <Dial key={i} label={`${names[i]} / ${names[i + 1]}`} min={30} max={16000} curve="log" unit={U.hz} {...p.bind(`cut${i + 1}`)} value={hz} onChange={(to) => p.set(`cut${i + 1}`, clamp(to, low, high))} />; })}
      </Group>
      <Group><Dial label="Knee" min={0} max={24} unit={U.db} {...p.bind('knee')} /><Dial label="Output" min={-24} max={24} unit={U.db} {...p.bind('output')} /></Group>
      {mix}
    </>
  );

  return <Faceplate plugin={p} pages={[{ id: 'band', label: t('bands.page'), content: one }, { id: 'all', label: t('bands.all'), content: all }]} screen={<Screen label={t('bands.picture')} draw={draw} handles={handles} onPointerDown={choose} />} />;
}
