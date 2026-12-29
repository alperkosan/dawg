import React, { useEffect, useRef } from 'react';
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
  { value: 0, label: 'Always' },
  { value: 1, label: 'With sound' },
];

const PLATTERS = { live: 'This channel', fresh: 'Fresh', chirp: 'Chirp', ahh: 'Ahh', grain: 'Grain', voice: 'Voice' };
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (pitch) => `${NOTES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

export default function ScratcherUI(props) {
  const p = useSongPlugin(props);
  const { v } = p;
  const gestures = Array.isArray(v.gestures) ? v.gestures : [];
  const live = useRef({ pos: 0, vel: 0, fader: 1 });
  const release = useRef(null);

  useNodeMessages(p.effectNode, (m) => {
    if (m.type === 'platter') live.current = { pos: m.pos ?? 0, vel: m.vel ?? 0, fader: m.fader ?? 0 };
  });

  // Closing the window lets go of the record
  useEffect(() => () => release.current?.(), []);

  /** Holds the record under the pointer: across the screen is once through the sound. */
  const hold = (e) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const send = (active, x) => p.effectNode?.port?.postMessage({
      type: 'scratch', active, position: clamp((x - rect.left) / Math.max(1, rect.width), 0, 1), fader: active ? 1 : 0,
    });
    const move = (q) => send(true, q.clientX);
    const end = (q) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      release.current = null;
      send(false, q?.clientX ?? rect.left);
    };
    release.current?.();
    release.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    send(true, e.clientX);
  };

  const draw = (ctx, w, h) => {
    const { pos, vel, fader } = live.current;
    const r = Math.min(w * 0.22, h * 0.42);
    const cx = r + 26;
    const cy = h / 2;
    const ring = (radius, tone, width) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = D.tone(tone);
      ctx.lineWidth = width;
      ctx.stroke();
    };
    ring(r, 0.5, 2);
    for (let k = 0.45; k < 0.95; k += 0.1) ring(r * k, 0.13, 1);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = D.tone(0.25);
    ctx.fill();

    // The sticker shows where the needle is on the sound
    const angle = pos * Math.PI * 2.2 - Math.PI / 2;
    D.line(ctx, cx + Math.cos(angle) * r * 0.32, cy + Math.sin(angle) * r * 0.32,
      cx + Math.cos(angle) * r * 0.94, cy + Math.sin(angle) * r * 0.94, fader > 0.1 ? D.HIT : D.tone(0.4), 4);

    // Hand speed to either side of standing still, crossfader below
    const x = cx + r + 40;
    const wide = Math.max(40, w - x - 26);
    const mid = x + wide / 2;
    const speed = clamp(vel, -4, 4);
    D.text(ctx, `Speed ${speed.toFixed(2)}x`, x, h * 0.24, { alpha: 0.9, size: 13, weight: 600 });
    D.line(ctx, x, h * 0.36, x + wide, h * 0.36, D.tone(0.14), 8);
    D.line(ctx, mid, h * 0.36, mid + (speed / 4) * (wide / 2), h * 0.36, D.tone(0.95), 8);
    D.text(ctx, `Crossfader ${Math.round(fader * 100)}%`, x, h * 0.62, { alpha: 0.9, size: 13, weight: 600 });
    D.line(ctx, x, h * 0.74, x + wide, h * 0.74, D.tone(0.14), 8);
    D.line(ctx, x, h * 0.74, x + wide * clamp(fader, 0, 1), h * 0.74, D.tone(0.95), 8);
  };

  const screen = (
    <Screen label="Record position, hand speed and crossfader. Drag sideways to scratch." draw={draw}
      onPointerDown={hold} style={{ cursor: 'ew-resize', touchAction: 'none' }} />
  );

  if (gestures.length) {
    return (
      <Faceplate plugin={p} screen={screen}>
        <Group label="Notes that play a hand movement">
          {gestures.map((g, i) => (
            <div className="fp-field" key={i}>
              <span className="fp-label">{noteName(g.pitch)} · {PLATTERS[g.source] || g.source}</span>
              <strong>{g.name}</strong>
            </div>
          ))}
        </Group>
        <Group end>
          <Dial label="Cut" min={0.8} max={20} unit={U.ms} {...p.bind('faderCut')} />
          {gestures.some((g) => g.source !== 'live') && <Dial label="Stylus" min={0} max={100} unit={U.pct100} {...p.bind('stylus')} />}
          <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
        </Group>
      </Faceplate>
    );
  }

  const routine = (
    <>
      <Stack>
        <Segments label="Routine" options={MODES} {...p.bind('mode')} />
        <Segments label="Platter" options={SOURCES} {...p.bind('source')} />
      </Stack>
      <Stack>
        <Segments label="Cycle" options={CYCLES} {...p.bind('cycle')} />
        <Segments label="Plays" options={TRIGGERS} {...p.bind('triggerMode')} />
      </Stack>
      <Group end>
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </>
  );
  const hand = (
    <>
      <Group label="Record">
        {v.mode === 0 && <Dial label="Position" min={0} max={1} unit={U.pct} {...p.bind('position')} />}
        <Dial label="Range" min={150} max={1500} unit={U.ms} {...p.bind('range')} />
        <Dial label="Inertia" min={1} max={15} unit={U.ms} {...p.bind('inertia')} />
        <Dial label="Pitch" min={-12} max={12} unit={U.semi} {...p.bind('pitch')} />
      </Group>
      <Group label="Mixer" end>
        <Dial label="Fader" min={0} max={1} unit={U.pct} {...p.bind('fader')} />
        <Dial label="Cut" min={0.8} max={20} unit={U.ms} {...p.bind('faderCut')} />
        <Dial label="Stylus" min={0} max={100} unit={U.pct100} {...p.bind('stylus')} />
      </Group>
    </>
  );
  return (
    <Faceplate plugin={p} screen={screen}
      pages={[{ id: 'routine', label: 'Routine', content: routine }, { id: 'hand', label: 'Hand', content: hand }]} />
  );
}
