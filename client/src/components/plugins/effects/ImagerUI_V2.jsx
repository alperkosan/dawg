import React, { useEffect, useRef, useState } from 'react';
import { D, Dial, Faceplate, Group, Screen, Stack, Switch, U, clamp, useNodeMessages, usePlugin } from '../kit';

const SPLIT = 0.56; // share of the screen used by the stereo field
const BAR = { from: 0.7, to: 0.965 }; // the band bars, centre in the middle
const POINTS = 1024;
const TRAIL = 5;

const BANDS = [
  { key: 'band4Width', name: 'High' },
  { key: 'band3Width', name: 'High mid' },
  { key: 'band2Width', name: 'Low mid' },
  { key: 'band1Width', name: 'Low' },
];
const rowY = (i) => 0.14 + i * 0.24;
const short = (hz) => (hz >= 1000 ? `${Number((hz / 1000).toFixed(1))}k` : String(Math.round(hz)));

/** Left and right output samples: two analysers behind a splitter, removed again on unmount. */
function useStereo(node) {
  const taps = useRef(null);
  useEffect(() => {
    if (!node?.context) return undefined;
    const splitter = node.context.createChannelSplitter(2);
    const sides = [0, 1].map((channel) => {
      const analyser = node.context.createAnalyser();
      analyser.fftSize = POINTS;
      splitter.connect(analyser, channel);
      return { analyser, data: new Float32Array(POINTS) };
    });
    node.connect(splitter);
    taps.current = sides;
    return () => {
      taps.current = null;
      try { node.disconnect(splitter); } catch { /* the effect was already taken out of the chain */ }
      splitter.disconnect();
    };
  }, [node]);
  return taps;
}

export default function ImagerUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const taps = useStereo(p.effectNode);
  const live = useRef({ corr: 1, shown: 1, trail: [] });

  useNodeMessages(p.effectNode, (m) => {
    if (m.type === 'corr') live.current.corr = m.value;
  });

  const high = Math.sqrt(v.band3Freq * Math.max(v.band3Freq, v.band4Freq));
  const ranges = [
    `${short(v.split === 0 ? v.band4Freq : high)} and up`,
    `${short(v.band2Freq)} to ${short(v.split === 0 ? v.band3Freq : high)}`,
    `${short(v.band1Freq)} to ${short(v.band2Freq)}`,
    `up to ${short(v.band1Freq)}`,
  ];

  const field = (w, h) => {
    const radius = Math.min(h - 74, w * SPLIT * 0.44);
    return { cx: (w * SPLIT) / 2, cy: 20 + radius, radius };
  };
  const [size, setSize] = useState({ w: 880, h: 280 }); // of the screen; changes only when the window is resized

  const draw = (ctx, w, h) => {
    if (w !== size.w || h !== size.h) setSize({ w, h });
    const { cx, cy, radius } = field(w, h);
    const s = live.current;
    const open = Math.atan(v.globalWidth);

    // The field, opened as far as Width allows
    ctx.fillStyle = D.tone(0.1);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI / 2 - open, -Math.PI / 2 + open);
    ctx.fill();
    ctx.strokeStyle = D.tone(0.3);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, 0);
    ctx.closePath();
    ctx.stroke();
    const spoke = Math.SQRT1_2 * radius;
    D.line(ctx, cx, cy, cx - spoke, cy - spoke, D.tone(0.18));
    D.line(ctx, cx, cy, cx + spoke, cy - spoke, D.tone(0.18));
    D.text(ctx, 'L', cx - spoke - 16, cy - spoke - 12, { align: 'right', alpha: 0.7, size: 13, weight: 600 });
    D.text(ctx, 'R', cx + spoke + 16, cy - spoke - 12, { alpha: 0.7, size: 13, weight: 600 });

    // Live left/right pairs, turned so that mono points straight up
    if (taps.current) {
      const [l, r] = taps.current.map(({ analyser, data }) => { analyser.getFloatTimeDomainData(data); return data; });
      const frame = s.trail.length < TRAIL ? new Float32Array(POINTS) : s.trail.shift();
      for (let i = 0; i < POINTS / 2; i++) {
        const mid = Math.abs(l[i * 2] + r[i * 2]) / 2;
        const side = (r[i * 2] - l[i * 2]) / 2;
        const length = Math.hypot(mid, side);
        const k = length > 1e-5 ? Math.min(1, length ** 0.55) / length : 0; // quiet sound still reaches out
        frame[i * 2] = side * k;
        frame[i * 2 + 1] = mid * k;
      }
      s.trail.push(frame);
    }
    s.trail.forEach((frame, age) => {
      ctx.fillStyle = D.tone(0.12 + (0.6 * (age + 1)) / s.trail.length);
      for (let i = 0; i < POINTS; i += 2) {
        if (frame[i] || frame[i + 1]) ctx.fillRect(cx + frame[i] * radius - 1, cy - frame[i + 1] * radius - 1, 2, 2);
      }
    });

    const edge = [Math.sin(open) * radius, Math.cos(open) * radius];
    D.line(ctx, cx, cy, cx - edge[0], cy - edge[1], D.BONE, 2.5);
    D.line(ctx, cx, cy, cx + edge[0], cy - edge[1], D.BONE, 2.5);

    // Correlation: right half is safe in mono, left half cancels
    s.shown += (s.corr - s.shown) * 0.12;
    const y = h - 26;
    const reach = radius * 0.62;
    const color = s.shown < 0 ? D.HIT : D.BONE;
    D.line(ctx, cx - reach, y, cx + reach, y, D.tone(0.25), 2);
    D.line(ctx, cx, y - 5, cx, y + 5, D.tone(0.5), 2);
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(cx, cx + s.shown * reach), y - 3, Math.abs(s.shown) * reach, 6);
    D.text(ctx, 'Correlation', cx - reach - 12, y + 4, { align: 'right', alpha: 0.6, size: 12 });
    D.text(ctx, `${s.shown < 0 ? '-' : '+'}${Math.abs(s.shown).toFixed(2)}`, cx + reach + 12, y + 6, { size: 18, weight: 700, color });

    // Band widths
    const left = w * SPLIT;
    ctx.fillStyle = D.SCREEN_SIDE;
    ctx.fillRect(left, 0, w - left, h);
    const mid = ((BAR.from + BAR.to) / 2) * w;
    const full = ((BAR.to - BAR.from) / 2) * w;
    BANDS.forEach(({ key, name }, i) => {
      const by = rowY(i) * h;
      const tall = Math.min(34, h * 0.13);
      const half = ((v[key] + 100) / 200) * full;
      ctx.fillStyle = D.tone(0.1);
      ctx.fillRect(mid - full, by - tall / 2, full * 2, tall);
      ctx.fillStyle = D.tone(0.78);
      ctx.fillRect(mid - Math.max(1, half), by - tall / 2, Math.max(2, half * 2), tall);
      D.text(ctx, name, left + 16, by - 1, { alpha: 0.95, size: 13, weight: 600 });
      D.text(ctx, ranges[i], left + 16, by + 14, { alpha: 0.6, size: 12 });
    });
    // Untouched width
    for (const side of [-0.5, 0.5]) D.line(ctx, mid + side * full, 0, mid + side * full, h, D.tone(0.28));
  };

  const { w, h } = size;
  const { cx, cy, radius } = field(w, h);
  const open = Math.atan(v.globalWidth);
  const centre = (BAR.from + BAR.to) / 2;
  const full = (BAR.to - BAR.from) / 2;
  const handles = [
    {
      id: 'globalWidth', label: 'Width', text: U.pct.show(v.globalWidth),
      x: (cx + Math.sin(open) * radius) / w, y: (cy - Math.cos(open) * radius) / h,
      onDrag: ({ x, y }) => {
        const angle = Math.atan2(Math.max(0, x * w - cx), Math.max(1, cy - y * h));
        p.set('globalWidth', clamp(Math.tan(angle), 0, 2));
      },
      onReset: () => p.set('globalWidth', p.defaults.globalWidth),
      onWheel: (dir) => p.set('globalWidth', clamp(v.globalWidth + dir * 0.02, 0, 2)),
    },
    ...BANDS.map(({ key, name }, i) => ({
      id: key, label: name, text: U.signedPct100.show(v[key]), axis: 'x',
      x: centre + ((v[key] + 100) / 200) * full, y: rowY(i),
      onDrag: ({ x }) => p.set(key, clamp(((x - centre) / full) * 200 - 100, -100, 100)),
      onReset: () => p.set(key, p.defaults[key]),
      onWheel: (dir) => p.set(key, clamp(v[key] + dir * 2, -100, 100)),
    })),
  ];

  const width = <Dial size="l" label="Width" min={0} max={2} bipolar unit={U.pct} {...p.bind('globalWidth')} />;
  const end = <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>;
  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Stereo field, correlation and the width of four bands" draw={draw} handles={handles} />}
      pages={[
        {
          id: 'main', label: 'Width',
          content: (
            <>
              <Group>
                {width}
                <Dial label="Stereoize" min={0} max={100} unit={U.pct100} {...p.bind('stereoize')} />
              </Group>
              <Group>
                <Dial label="Mid" min={0} max={2} bipolar unit={U.gainDb} {...p.bind('midGain')} />
                <Dial label="Sides" min={0} max={2} bipolar unit={U.gainDb} {...p.bind('sideGain')} />
              </Group>
              <Group>
                <Stack><Switch label="Mono lows" {...p.bind('lowMono')} /></Stack>
                <Dial label="Below" min={20} max={500} curve="log" unit={U.hz} disabled={!v.lowMono} {...p.bind('crossover')} />
              </Group>
              {end}
            </>
          ),
        },
        {
          id: 'bands', label: 'Band splits',
          content: (
            <>
              <Group>{width}</Group>
              <Group label="Where each band ends">
                <Dial label="Low" min={20} max={200} curve="log" unit={U.hz} {...p.bind('band1Freq')} />
                <Dial label="Low mid" min={200} max={1000} curve="log" unit={U.hz} {...p.bind('band2Freq')} />
                <Dial label="High mid" min={1000} max={6000} curve="log" unit={U.hz} {...p.bind('band3Freq')} />
              </Group>
              <Group>
                <Dial label="High starts" min={3000} max={20000} curve="log" unit={U.hz} {...p.bind('band4Freq')} />
              </Group>
              {end}
            </>
          ),
        },
      ]}
    />
  );
}
