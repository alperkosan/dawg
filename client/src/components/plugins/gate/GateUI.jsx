/**
 * Gate: the last seconds of the channel, and at their end the gate itself. While it is open light falls through; what it holds back is
 * red. Its two leaves stand where the sound is being turned down to right now, and dragging one says how far they may close.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keySources } from '@/lib/audio/mixerRoutes';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { D, Dial, Faceplate, Group, Pick, Screen, Segments, Stack, Switch, U, clamp, toDb, useNodeMessages, usePlugin } from '../kit';

const TOP = 0, BOTTOM = -80; // dB
const STEP = 3; // px for one message
const DOOR = 0.1; // share of the picture the gate takes
const FULL = 80; // FULL of public/worklets/gate/gate.js: this much is silence
const GONE = '-';
const taking = { show: (v) => (v >= FULL ? '-inf dB' : `${v > 0 ? '-' : ''}${v.toFixed(v < 10 ? 1 : 0)} dB`), read: (text) => (/inf/i.test(text) ? FULL : Math.abs(U.db.read(text))) };

export default function GateUI(props) {
  const p = usePlugin(props), { v, effectNode, trackId } = p, { t } = useLocale();
  const past = useRef([]), most = useRef({ taken: 0, at: 0 });
  const [hear, setHear] = useState(false);
  const expand = v.expand >= 0.5;

  useNodeMessages(effectNode, (m) => {
    if (m.type !== 'gate') return;
    past.current.push(m);
    if (past.current.length > 1200) past.current.splice(0, 400);
    const now = performance.now();
    if (m.taken >= most.current.taken || now - most.current.at > 400) most.current = { taken: m.taken, at: now };
  });
  // Listening to what it listens to ends with the window
  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'hear', on: hear });
    return () => { if (hear) effectNode?.port?.postMessage({ type: 'hear', on: false }); };
  }, [effectNode, hear]);

  const tracks = useMixerStore((s) => s.mixerTracks);
  const sources = useMemo(() => {
    const list = [{ value: '', label: t('pressure.This track') }, ...keySources(tracks, trackId, v.scSourceId).map((s) => ({ value: s.id, label: s.name }))];
    if (v.scSourceId && !list.some((o) => o.value === v.scSourceId)) list.push({ value: GONE, label: t('gate.gone') });
    return list;
  }, [tracks, trackId, v.scSourceId, t]);
  const source = !v.scSourceId ? '' : sources.some((o) => o.value === v.scSourceId) ? v.scSourceId : GONE;
  const other = Boolean(v.scSourceId) || v.low > 20.5 || v.high < 19500; // what is listened to is not the sound itself

  const draw = (ctx, w, h) => {
    const y = (db) => clamp(D.dbY(db, h, TOP, BOTTOM), 0, h), end = w * (1 - DOOR), list = past.current, count = Math.min(list.length, Math.ceil(end / STEP));
    D.dbGrid(ctx, end, h, [-20, -40, -60], TOP, BOTTOM);
    for (let i = 0; i < count; i++) {
      const m = list[list.length - 1 - i], x = end - (i + 1) * STEP, came = y(toDb(m.came)), left = Math.max(came, y(toDb(m.came) - m.taken));
      if (m.open) { ctx.fillStyle = D.tone(0.07); ctx.fillRect(x, 0, STEP, h); }
      ctx.fillStyle = D.tone(0.78); ctx.fillRect(x, left, STEP - 1, h - left);
      if (left - came >= 1) { ctx.fillStyle = D.hit(0.85); ctx.fillRect(x, came, STEP - 1, left - came); }
    }
    if (other && count > 1) {
      ctx.beginPath();
      for (let i = 0; i < count; i++) { const x = end - (i + 0.5) * STEP, at = y(toDb(list[list.length - 1 - i].heard)); if (i) ctx.lineTo(x, at); else ctx.moveTo(x, at); }
      ctx.strokeStyle = D.BONE; ctx.lineWidth = 1.5; ctx.stroke();
    }
    if (!expand && v.hysteresis > 0) { ctx.setLineDash([3, 5]); D.line(ctx, 0, y(v.threshold - v.hysteresis), end, y(v.threshold - v.hysteresis), D.tone(0.5)); ctx.setLineDash([]); }

    // The gate: shut as far as it takes now, and a mark where Range lets it stop
    const now = list[list.length - 1], half = (taken) => (Math.min(FULL, taken) / FULL) * (h / 2), leaf = half(now ? now.taken : 0), stop = half(v.range), left = end + 10, wide = w - end - 20;
    ctx.fillStyle = D.SCREEN; ctx.fillRect(end, 0, w - end, h);
    if (now?.open) { ctx.fillStyle = D.tone(0.14); ctx.fillRect(left, leaf, wide, h - 2 * leaf); }
    ctx.fillStyle = D.tone(0.22); ctx.fillRect(left, 0, wide, stop); ctx.fillRect(left, h - stop, wide, stop);
    ctx.fillStyle = D.tone(0.9); ctx.fillRect(left, 0, wide, Math.max(4, leaf)); ctx.fillRect(left, h - Math.max(4, leaf), wide, Math.max(4, leaf));
    D.line(ctx, end, 0, end, h, D.tone(0.3));

    // How much that is, beside it
    const { taken, at } = most.current, much = taken < 0.05 || performance.now() - at > 800 ? '0.0' : taken >= FULL ? '-inf' : `-${taken.toFixed(1)}`;
    ctx.globalAlpha = 0.85; ctx.fillStyle = D.SCREEN; ctx.fillRect(end - 96, h - 56, 88, 48); ctx.globalAlpha = 1;
    D.text(ctx, much, end - 16, h - 30, { align: 'right', size: 26, weight: 700, color: D.HIT });
    D.text(ctx, t('gate.taken'), end - 16, h - 15, { align: 'right', size: 12, alpha: 0.75 });
  };

  const handles = [
    {
      id: 'threshold', shape: 'line', axis: 'y', x: 0, y: clamp((TOP - v.threshold) / (TOP - BOTTOM), 0, 1), label: t('gate.line'), text: U.db.show(v.threshold),
      onDrag: ({ y }) => p.set('threshold', TOP - y * (TOP - BOTTOM)), onReset: () => p.set('threshold', p.defaults.threshold),
      onWheel: (dir) => p.set('threshold', clamp(v.threshold + dir, BOTTOM, TOP)),
    },
    {
      id: 'range', axis: 'y', x: 1 - DOOR / 2, y: v.range / FULL / 2, label: 'Range', text: taking.show(v.range),
      onDrag: ({ y }) => p.set('range', clamp(y * 2 * FULL, 0, FULL)), onReset: () => p.set('range', p.defaults.range),
      onWheel: (dir) => p.set('range', clamp(v.range - dir, 0, FULL)),
    },
  ];

  const main = (
    <>
      <Group>
        <Dial size="l" label="Threshold" min={-80} max={0} unit={U.db} {...p.bind('threshold')} />
        <Dial size="l" label="Range" min={0} max={FULL} unit={taking} {...p.bind('range')} />
      </Group>
      <Group>
        <Dial label="Attack" min={0.05} max={100} curve="log" unit={U.ms} {...p.bind('attack')} />
        <Dial label="Hold" min={0} max={500} unit={U.ms} {...p.bind('hold')} />
        <Dial label="Release" min={5} max={3000} curve="log" unit={U.ms} {...p.bind('release')} />
      </Group>
      <Stack>
        <Segments label={t('gate.under')} options={[{ value: 0, label: t('gate.shut'), title: t('gate.shutHint') }, { value: 1, label: t('gate.softer'), title: t('gate.softerHint') }]} {...p.bind('expand')} value={expand ? 1 : 0} />
      </Stack>
      <Group end>
        {expand ? <Dial key="ratio" label="Ratio" min={1} max={10} curve="log" unit={U.ratio} {...p.bind('ratio')} />
          : <Dial key="hysteresis" label="Hysteresis" min={0} max={20} unit={U.db} {...p.bind('hysteresis')} />}
      </Group>
    </>
  );
  const listening = (
    <>
      <Stack>
        <Pick label={t('pressure.Listens to')} options={sources} value={source} onChange={(id) => id !== GONE && p.set('scSourceId', id)} />
        <Switch label={t('gate.hear')} title={t('gate.hearHint')} on={true} off={false} value={hear} onChange={setHear} />
      </Stack>
      <Group>
        <Dial label="Low cut" min={20} max={4000} curve="log" unit={U.hz} {...p.bind('low')} />
        <Dial label="High cut" min={200} max={20000} curve="log" unit={U.hz} {...p.bind('high')} />
      </Group>
      <Group end><Dial label="Lookahead" min={0} max={10} unit={U.ms} {...p.bind('lookahead')} /></Group>
    </>
  );

  return (
    <Faceplate plugin={p} pages={[{ id: 'gate', label: 'Gate', content: main }, { id: 'key', label: 'Sidechain', on: other, content: listening }]} screen={
      <Screen label={t('gate.picture')} draw={draw} handles={handles} />
    } />
  );
}
