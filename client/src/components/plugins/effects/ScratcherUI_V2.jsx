import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, U, clamp, useNodeMessages } from '../kit';
import { useSongPlugin } from './songSync';

const MODES = [
  { value: 0, label: 'Manual' },
  { value: 1, label: 'Baby' },
  { value: 2, label: 'Chirp' },
  { value: 3, label: 'Hook' },
  { value: 4, label: 'Transf.' },
  { value: 5, label: 'Flare' },
  { value: 6, label: 'Tear' },
];

const SOURCES = [
  { value: 0, label: 'Live' },
  { value: 1, label: 'Fresh' },
  { value: 2, label: 'Chirp' },
  { value: 3, label: 'Ahh' },
];

const CYCLES = [
  { value: 0.25, label: '1/4' },
  { value: 0.5, label: '1/2' },
  { value: 1, label: '1 beat' },
  { value: 2, label: '2 beats' },
  { value: 4, label: '1 bar' },
];

const TRIGGERS = [
  { value: 0, label: 'Fader / Sync' },
  { value: 1, label: 'Note Gate' },
];

export default function ScratcherUI(props) {
  const p = useSongPlugin(props);
  const { v } = p;
  const gestures = props.effect.settings?.gestures;
  const live = useRef({ pos: 0, vel: 0, fader: 1, peak: 0, dragging: false });

  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'platter') return;
    live.current.pos = m.pos ?? 0;
    live.current.vel = m.vel ?? 0;
    live.current.fader = m.fader ?? 0;
    live.current.peak = m.peak ?? 0;
  });

  const sendScratch = (active, position, fader = 1) => {
    const port = p.effectNode?.workletNode?.port || p.effectNode?.port;
    if (port) port.postMessage({ type: 'scratch', active, position, fader });
  };

  const draw = (ctx, w, h) => {
    const s = live.current;
    const cx = w * 0.34;
    const cy = h * 0.5;
    const r = Math.min(w * 0.28, h * 0.43);

    // Vinyl platter disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = D.tone(0.08);
    ctx.fill();
    ctx.strokeStyle = D.tone(0.32);
    ctx.lineWidth = 2;
    ctx.stroke();

    // Grooves
    for (let k = 0.42; k <= 0.92; k += 0.1) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * k, 0, Math.PI * 2);
      ctx.strokeStyle = D.tone(0.11);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Center label & rotating cue sticker
    const angle = -Math.PI * 0.5 + s.pos * Math.PI * 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = D.tone(0.22);
    ctx.fill();

    // Cue marker line (rotates with real platter position!)
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r * 0.14, cy + Math.sin(angle) * r * 0.14);
    ctx.lineTo(cx + Math.cos(angle) * r * 0.92, cy + Math.sin(angle) * r * 0.92);
    ctx.strokeStyle = D.tone(s.fader > 0.1 ? 0.95 : 0.35);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    // Right side: Live stylus velocity & crossfader meter
    const rx = w * 0.66;
    const rw = w * 0.28;
    const speedX = clamp(s.vel, -3, 3);
    ctx.fillStyle = D.tone(0.65);
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.fillText(`SPEED  ${speedX >= 0 ? '+' : ''}${speedX.toFixed(2)}x`, rx, h * 0.28);
    ctx.fillText(`FADER  ${Math.round(s.fader * 100)}%`, rx, h * 0.56);
    ctx.fillText(`GROOVE ${Math.round(s.pos * 100)}%`, rx, h * 0.80);

    // Bidirectional velocity bar
    const by = h * 0.34;
    ctx.fillStyle = D.tone(0.12);
    ctx.fillRect(rx, by, rw, 8);
    const mid = rx + rw / 2;
    const barW = (speedX / 3) * (rw / 2);
    ctx.fillStyle = D.tone(0.9);
    ctx.fillRect(barW >= 0 ? mid : mid + barW, by, Math.abs(barW), 8);

    // Crossfader gate bar
    const fy = h * 0.62;
    ctx.fillStyle = D.tone(0.12);
    ctx.fillRect(rx, fy, rw, 8);
    ctx.fillStyle = D.tone(0.9);
    ctx.fillRect(rx, fy, rw * clamp(s.fader, 0, 1), 8);
  };

  const handleDrag = (e, rect, isDown) => {
    const u = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    live.current.dragging = isDown;
    sendScratch(isDown, u, isDown ? 1 : 0);
    if (v.mode === 0) p.set('position', u);
  };

  if (Array.isArray(gestures) && gestures.length) {
    return (
      <Faceplate {...p.plate} title="Scratcher" subtitle="Recorded gestures">
        <Stack gap={12}>
          <Screen height={148} draw={draw} />
          <Group title="Piano Roll · MIDI">
            {gestures.map(({ pitch, name, source }, i) => (
              <Stack key={i} gap={4}>
                <strong>{pitch} · {name}</strong>
                <span>{source}</span>
              </Stack>
            ))}
          </Group>
          <Group title="Crossfader & Mixer">
            <Dial label="Cut" value={v.faderCut} min={0.8} max={20} onChange={(x) => p.set('faderCut', x)} unit={U.ms} />
            {gestures.some(g => g.source !== 'live') && <Dial label="Stylus" value={v.stylus} min={0} max={100} onChange={(x) => p.set('stylus', x)} unit={U.pct100} />}
            <Dial label="Mix" value={v.wet} min={0} max={1} onChange={(x) => p.set('wet', x)} unit={U.pct} />
          </Group>
        </Stack>
      </Faceplate>
    );
  }

  return (
    <Faceplate {...p.plate} title="Scratcher" subtitle="Turntable & Crossfader">
      <Stack gap={12}>
        <div
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            handleDrag(e, e.currentTarget.getBoundingClientRect(), true);
          }}
          onPointerMove={(e) => {
            if (live.current.dragging) handleDrag(e, e.currentTarget.getBoundingClientRect(), true);
          }}
          onPointerUp={(e) => {
            if (live.current.dragging) handleDrag(e, e.currentTarget.getBoundingClientRect(), false);
          }}
          style={{ cursor: 'ew-resize', userSelect: 'none' }}
          title="Drag left/right to scratch the vinyl platter live"
        >
          <Screen height={148} draw={draw} />
        </div>

        <Group title="Deck & Routine">
          <Segments label="Routine" options={MODES} value={v.mode} onChange={(x) => p.set('mode', x)} />
          <Segments label="Platter" options={SOURCES} value={v.source} onChange={(x) => p.set('source', x)} />
          <Segments label="Cycle" options={CYCLES} value={v.cycle} onChange={(x) => p.set('cycle', x)} />
          <Segments label="Trigger" options={TRIGGERS} value={v.triggerMode} onChange={(x) => p.set('triggerMode', x)} />
        </Group>

        <Group title="Turntable Physics & Mixer">
          <Dial label="Position" value={v.position} min={0} max={1} onChange={(x) => p.set('position', x)} unit={U.pct} />
          <Dial label="Fader" value={v.fader} min={0} max={1} onChange={(x) => p.set('fader', x)} unit={U.pct} />
          <Dial label="Range" value={v.range} min={150} max={1500} onChange={(x) => p.set('range', x)} unit={U.ms} />
          <Dial label="Inertia" value={v.inertia} min={1} max={15} onChange={(x) => p.set('inertia', x)} unit={U.ms} />
          <Dial label="Cut" value={v.faderCut} min={0.8} max={20} onChange={(x) => p.set('faderCut', x)} unit={U.ms} />
          <Dial label="Stylus" value={v.stylus} min={0} max={100} onChange={(x) => p.set('stylus', x)} unit={U.pct100} />
          <Dial label="Pitch" value={v.pitch} min={-12} max={12} onChange={(x) => p.set('pitch', x)} unit={U.semi} />
          <Dial label="Mix" value={v.wet} min={0} max={1} onChange={(x) => p.set('wet', x)} unit={U.pct} />
        </Group>
      </Stack>
    </Faceplate>
  );
}
