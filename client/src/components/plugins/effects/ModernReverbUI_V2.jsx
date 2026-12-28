import React, { useMemo, useRef } from 'react';
import { selectPlace } from '../../../../public/worklets/reverb/rules.js';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, U, clamp, usePlugin, useSignal } from '../kit';

const SPACES = [
  { value: 0, label: 'Room', title: 'Close walls, short and natural' },
  { value: 1, label: 'Hall', title: 'Large and slow to build' },
  { value: 2, label: 'Plate', title: 'Dense and bright, right away' },
  { value: 3, label: 'Spring', title: 'Small, twangy' },
  { value: 4, label: 'Chamber', title: 'Between room and hall' },
];

const PLACES = [...SPACES, { value: 5, label: 'Grand', title: 'Distant walls, very long and dark' }];
const ROWS = 26;
const ROW_HZ = Array.from({ length: ROWS }, (_, i) => 60 * (12000 / 60) ** (i / (ROWS - 1))); // front row = lowest
const MARKS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20];

// Time axis: early reflections and a 20 second tail have to fit side by side
const LEFT = 0.05;
const RIGHT = 0.95;
const BEND = 0.03; // linear below this many seconds, logarithmic above
const FULL = Math.log1p(20.5 / BEND);
const timeX = (s) => LEFT + ((RIGHT - LEFT) * Math.log1p(Math.max(0, s) / BEND)) / FULL;
const xTime = (x) => BEND * Math.expm1(clamp((x - LEFT) / (RIGHT - LEFT), 0, 1) * FULL);

/** Fixed ripple for every row, so the landscape stands still in silence. */
const RIPPLE = Float32Array.from({ length: 4096 }, (_, i) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
});
const ripple = (row, u) => {
  const i = Math.floor(u);
  const f = u - i;
  const s = f * f * (3 - 2 * f);
  const at = row * 157 + i;
  return RIPPLE[at & 4095] * (1 - s) + RIPPLE[(at + 1) & 4095] * s;
};

const HISTORY = 1300; // frames of band levels, enough for the longest tail

export default function ModernReverbUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p, { smoothing: 0.4 });
  const past = useRef({ at: 0, level: new Float32Array(HISTORY * ROWS), time: new Float64Array(HISTORY).fill(-1e9) });

  // How long each row rings, worked out the way the processor does it
  const rows = useMemo(() => {
    const high = v.decay * (0.07 + 0.88 * (1 - v.damping) ** 1.2); // decay at 6 kHz
    return ROW_HZ.map((hz) => {
      const length = 1 / (1 / v.decay + (1 / high - 1 / v.decay) * Math.min(4, (hz / 6000) ** 1.5));
      const cut = 1 / Math.sqrt(1 + (v.lowCut / hz) ** 2) / Math.sqrt(1 + (v.highCut >= 20000 ? 0 : hz / v.highCut) ** 2);
      return { length, gain: cut };
    });
  }, [v.damping, v.decay, v.lowCut, v.highCut]);

  const listen = (now) => {
    const h = past.current;
    const bins = signal.freq();
    h.at = (h.at + 1) % HISTORY;
    h.time[h.at] = now;
    for (let r = 0; r < ROWS; r++) {
      let top = -120;
      if (bins) {
        const from = Math.max(1, Math.floor(ROW_HZ[r] / 1.12 / signal.binHz));
        const to = Math.max(from, Math.floor((ROW_HZ[r] * 1.12) / signal.binHz));
        for (let i = from; i <= to && i < bins.length; i++) if (bins[i] > top) top = bins[i];
      }
      // Highs carry less energy; tilt so every row can move
      h.level[h.at * ROWS + r] = clamp((top + 78 + r * 0.9) / 62, 0, 1);
    }
  };
  const levelAt = (row, ago, now) => {
    const h = past.current;
    const back = Math.min(HISTORY - 1, Math.round(ago * 60));
    const i = (h.at - back + HISTORY) % HISTORY;
    return now - h.time[i] < ago * 1000 + 4000 ? h.level[i * ROWS + row] : 0;
  };

  const floorY = 0.86; // front row
  const spread = 0.32 + 0.12 * v.width; // wider reverb, deeper landscape
  const draw = (ctx, w, h, now) => {
    listen(now);
    MARKS.forEach((s) => {
      const x = timeX(s) * w;
      D.line(ctx, x, 0, x, h - 22, D.tone(0.07));
      D.text(ctx, s < 1 ? `${s * 1000} ms` : `${s} s`, x, h - 8, { align: 'center', alpha: 0.45 });
    });

    const x0 = timeX(v.preDelay) * w;
    const tall = h * (0.2 + 0.03 * v.width);
    const grain = 5 + (1 - v.diffusion) * 13; // pixels per ripple: few separate echoes, or a dense wash
    const rough = 0.45 + (1 - v.diffusion) * 0.55;
    const drift = v.modDepth * 1.4;
    ctx.lineJoin = 'round';
    for (let r = ROWS - 1; r >= 0; r--) {
      const base = h * (floorY - (spread * r) / (ROWS - 1));
      const { length, gain } = rows[r];
      const x1 = timeX(v.preDelay + length) * w;
      ctx.beginPath();
      ctx.moveTo(x0, base);
      for (let x = x0; x < x1; x += 3) {
        const t = Math.max(0, xTime(x / w) - v.preDelay);
        const fall = (1 - t / length) ** 1.6;
        const rise = Math.min(1, (x - x0) / 14);
        const early = t < 0.09 ? 1.35 - v.earlyLateMix * 0.7 : 0.55 + v.earlyLateMix * 0.9;
        const n = ripple(r, (x - x0) / grain + Math.sin(now * 0.000628 * v.modRate * 10 + r) * drift);
        const shape = 1 - rough + rough * n * (0.4 + 1.2 * n);
        const live = levelAt(r, t, now);
        ctx.lineTo(x, base - tall * rise * fall * early * gain * shape * (0.28 + 0.95 * live));
      }
      ctx.lineTo(x1, base);
      ctx.fillStyle = D.SCREEN;
      ctx.fill();
      ctx.strokeStyle = D.tone(0.25 + 0.7 * gain);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  };

  const handles = [
    {
      id: 'decay', label: 'Decay', text: U.sec.show(v.decay), axis: 'x', shape: 'line',
      x: timeX(v.preDelay + v.decay), y: floorY,
      onDrag: ({ x }) => p.set('decay', clamp(xTime(x) - v.preDelay, 0.1, 20)),
      onReset: () => p.set('decay', p.defaults.decay),
      onWheel: (dir) => p.set('decay', clamp(v.decay * 1.04 ** dir, 0.1, 20)),
    },
    {
      id: 'preDelay', label: 'Pre-delay', text: U.sec.show(v.preDelay), axis: 'x',
      x: timeX(v.preDelay), y: floorY,
      onDrag: ({ x }) => p.set('preDelay', clamp(xTime(x), 0, 0.5)),
      onReset: () => p.set('preDelay', p.defaults.preDelay),
      onWheel: (dir) => p.set('preDelay', clamp(v.preDelay + dir * 0.002, 0, 0.5)),
    },
  ];

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="The reverb tail over time, low frequencies in front" draw={draw} handles={handles} />}
      pages={[
        {
          id: 'main', label: 'Space',
          content: (
            <>
              <Dial size="l" label="Decay" min={0.1} max={20} curve="log" unit={U.sec} {...p.bind('decay')} />
              <Group>
                <Dial label="Size" min={0.1} max={1} unit={U.pct} {...p.bind('size')} />
                <Dial label="Pre-delay" min={0} max={0.5} unit={U.sec} {...p.bind('preDelay')} />
                <Dial label="Width" min={0} max={2} unit={U.pct} {...p.bind('width')} />
              </Group>
              <Stack>{v.engine >= 0.5
                ? <Segments label="Type" options={PLACES} value={v.reverbAlgorithm} onChange={(id) => p.set(selectPlace(id))} />
                : <Segments label="Type" options={SPACES} {...p.bind('reverbAlgorithm')} />}</Stack>
              <Group end><Dial size="l" label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
            </>
          ),
        },
        {
          id: 'tone', label: 'Tone and texture',
          content: (
            <>
              <Group>
                <Dial label="Low cut" min={20} max={1000} curve="log" unit={U.hz} {...p.bind('lowCut')} />
                <Dial label="High cut" min={2000} max={20000} curve="log" unit={U.hz} {...p.bind('highCut')} />
                <Dial label="Damping" min={0} max={1} unit={U.pct} {...p.bind('damping')} />
              </Group>
              <Group>
                <Dial label="Early / late" min={0} max={1} unit={U.pct} {...p.bind('earlyLateMix')} />
                <Dial label="Diffusion" min={0} max={1} unit={U.pct} {...p.bind('diffusion')} />
                <Dial label="Shimmer" min={0} max={1} unit={U.pct} {...p.bind('shimmer')} />
              </Group>
              <Group end>
                <Dial label="Drift" min={0} max={1} unit={U.pct} {...p.bind('modDepth')} />
                <Dial label="Drift rate" min={0.1} max={5} curve="log" unit={U.hz} disabled={!(v.modDepth > 0)} {...p.bind('modRate')} />
              </Group>
            </>
          ),
        },
      ]}
    />
  );
}
