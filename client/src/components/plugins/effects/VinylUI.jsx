import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, U, clamp, useNodeMessages, usePlugin, useSignal } from '../kit';
import { ScreenPad } from './ScreenPad';

const SPEEDS = [{ value: 0, label: '33' }, { value: 1, label: '45' }, { value: 2, label: '78' }];
const TURNS = [100 / 3 / 60, 45 / 60, 78 / 60]; // per second, as in vinyl-processor.js
const TAU = Math.PI * 2;
const NEEDLE = -0.06; // where the needle rests, in turns from three o'clock
const SPOTS = 180; // places around the groove that remember what was played

// The same dust on every record
const DUST = Array.from({ length: 150 }, (_, i) => {
  const r = (k) => { const x = Math.sin((i + 1) * k) * 43758.5453; return x - Math.floor(x); };
  return { angle: r(12.9898), radius: 0.4 + 0.57 * Math.sqrt(r(78.233)), size: 0.8 + 1.6 * r(37.719) ** 3 };
});

export default function VinylUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p);
  const live = useRef({ on: false, angle: 0, at: 0, ticks: [], groove: new Float32Array(SPOTS), spot: 0 });

  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'spin') return;
    const s = live.current;
    s.on = m.on;
    s.angle = m.angle;
    s.at = performance.now();
    for (const t of m.ticks) s.ticks.push({ ...t, born: s.at });
    if (s.ticks.length > 80) s.ticks.splice(0, s.ticks.length - 80);
  });

  const draw = (ctx, w, h) => {
    const s = live.current;
    const now = performance.now();
    const turns = TURNS[Math.round(v.rpm)];
    const since = (now - s.at) / 1000;
    if (since > 0.5) s.on = false; // the engine stopped or the effect fell asleep
    const angle = s.on ? s.angle + since * turns : s.angle;
    const R = Math.min(h * 0.47, w * 0.36);
    const lean = v.wow * v.wet * R * 0.09; // off centre, as a record with wow is
    const cx = w * 0.4 + Math.cos(angle * TAU) * lean;
    const cy = h * 0.5 + Math.sin(angle * TAU) * lean;
    const spotAt = (turn, radius) => [cx + Math.cos(turn * TAU) * radius, cy + Math.sin(turn * TAU) * radius];

    // Grooves
    for (let r = 0.4; r <= 1.001; r += 0.05) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * r, 0, TAU);
      ctx.strokeStyle = D.tone(r > 0.99 ? 0.5 : 0.1);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // What the needle has just played stays in its groove for one turn
    const needle = R * (0.93 - 0.42 * v.wear * v.wet);
    const peak = s.on ? signal.peak() : 0;
    const spot = Math.floor((((NEEDLE - angle) % 1) + 1) % 1 * SPOTS);
    if (s.on) {
      for (let k = s.spot, i = 0; k !== spot && i < SPOTS / 4; i++) { k = (k + SPOTS - 1) % SPOTS; s.groove[k] = peak; }
      s.spot = spot;
    }
    ctx.beginPath();
    for (let k = 0; k <= SPOTS; k++) {
      const level = clamp(s.groove[k % SPOTS] * 1.4, 0, 1);
      const [x, y] = spotAt(angle + k / SPOTS, needle + (k % 2 ? 1 : -1) * level * R * 0.07);
      if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = D.tone(0.9);
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Dust lying on the record
    const lying = Math.round(DUST.length * clamp(v.crackle * v.wet, 0, 1));
    ctx.fillStyle = D.tone(0.6);
    for (const d of DUST.slice(0, lying)) {
      const [x, y] = spotAt(angle + d.angle, R * d.radius);
      ctx.fillRect(x - d.size / 2, y - d.size / 2, d.size, d.size);
    }

    // Dust the needle has hit
    s.ticks = s.ticks.filter((t) => now - t.born < 900 / turns);
    for (const t of s.ticks) {
      const age = (now - t.born) / (900 / turns);
      const [x, y] = spotAt(angle + NEEDLE - t.angle, needle);
      ctx.beginPath();
      ctx.arc(x, y, (2 + 20 * Math.sqrt(t.level)) * (1 - age * 0.6), 0, TAU);
      ctx.fillStyle = D.hit(1 - age);
      ctx.fill();
    }

    // Label and spindle
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.33, 0, TAU);
    ctx.fillStyle = D.tone(0.9);
    ctx.fill();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle * TAU);
    D.text(ctx, SPEEDS[Math.round(v.rpm)].label, 0, R * 0.22, { align: 'center', size: Math.max(12, R * 0.11), weight: 700, color: '#110F0D' });
    ctx.restore();
    ctx.beginPath();
    ctx.arc(w * 0.4, h * 0.5, 4, 0, TAU);
    ctx.fillStyle = '#110F0D';
    ctx.fill();

    // The arm: further in is a more worn part of the record
    const nx = w * 0.4 + Math.cos(NEEDLE * TAU) * needle;
    const ny = h * 0.5 + Math.sin(NEEDLE * TAU) * needle;
    const px = w * 0.4 + R * 1.5;
    const py = h * 0.12;
    const ex = nx + R * 0.16;
    const ey = ny - R * 0.2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(ex, ey);
    ctx.lineTo(nx, ny);
    ctx.strokeStyle = D.tone();
    ctx.lineWidth = 5;
    ctx.stroke();
    D.line(ctx, ex, ey, nx, ny, D.tone(), 9);
    ctx.beginPath();
    ctx.arc(px, py, R * 0.09, 0, TAU);
    ctx.fillStyle = D.tone();
    ctx.fill();
  };

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="A turning record: how worn, how dusty and how far off centre it is" draw={draw}>
          <ScreenPad
            label={`Wear ${U.pct.show(v.wear)}`} text={`Crackle ${U.pct.show(v.crackle)}`} x={1 - v.wear} y={v.crackle}
            tag={{ left: 86, top: 88 }}
            onMove={(at) => p.set({ wear: 1 - at.x, crackle: at.y })}
            onNudge={(dx, dy) => p.set({ wear: clamp(v.wear - dx * 0.02, 0, 1), crackle: clamp(v.crackle + dy * 0.02, 0, 1) })}
            onReset={() => p.set({ wear: p.defaults.wear, crackle: p.defaults.crackle })}
          />
        </Screen>
      )}
    >
      <Group>
        <Dial size="l" label="Wear" min={0} max={1} unit={U.pct} {...p.bind('wear')} />
        <Dial size="l" label="Crackle" min={0} max={1} unit={U.pct} {...p.bind('crackle')} />
      </Group>
      <Group>
        <Dial label="Hiss" min={0} max={1} unit={U.pct} {...p.bind('hiss')} />
        <Dial label="Follow" min={0} max={1} unit={U.pct} {...p.bind('follow')} />
      </Group>
      <Group>
        <Dial label="Wow" min={0} max={1} unit={U.pct} {...p.bind('wow')} />
        <Dial label="Flutter" min={0} max={1} unit={U.pct} {...p.bind('flutter')} />
        <Stack><Segments label="Speed" options={SPEEDS} {...p.bind('rpm')} /></Stack>
      </Group>
      <Group end><Dial label="Amount" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
    </Faceplate>
  );
}
