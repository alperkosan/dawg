import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, useNodeMessages } from '../kit';
import { useSongPlugin } from './songSync';

const SPEEDS = [
  { value: 0.25, label: '1/4' },
  { value: 1 / 3, label: '1/3' },
  { value: 0.5, label: '1/2' },
  { value: 2 / 3, label: '2/3' },
  { value: 0.75, label: '3/4' },
  { value: 2, label: '2x' },
];
const LOOPS = [
  { value: 1, label: '1 beat' },
  { value: 2, label: '2 beats' },
  { value: 4, label: '1 bar' },
  { value: 8, label: '2 bars' },
];
const CHARACTERS = [
  { value: 0, label: 'Clean' },
  { value: 1, label: 'Tape', title: 'Warm, slightly unsteady' },
  { value: 3, label: 'Vinyl', title: 'Slow wow, once per turn' },
  { value: 4, label: 'Cassette', title: 'Dull and wobbly' },
  { value: 2, label: 'Grains', title: 'Scattered grains blur the sound' },
  { value: 5, label: 'Glitch', title: 'Trips over itself' },
];
const near = (a, b) => Math.abs(a - b) < 0.004;
const speedText = (rate) => SPEEDS.find((s) => near(s.value, rate))?.label || U.x.show(rate);

const BINS = 64;
const GUTTER = 44; // room for the track names
const EDGE = 14;

/** Track positions, shared by the drawing and the handle. */
const tracks = (h) => ({ inTop: 30, inEnd: h * 0.37, outTop: h * 0.52, outEnd: h - 30 });

/** The large speed choices printed on the plate. */
function Speed({ value, onChange }) {
  return (
    <div className="fp-field">
      <span className="fp-label" style={{ fontSize: 15, fontWeight: 700 }}>Speed</span>
      <div className="fp-segments" role="radiogroup" aria-label="Speed">
        {SPEEDS.map((s) => (
          <button key={s.label} type="button" role="radio" aria-checked={near(s.value, value)} onClick={() => onChange(s.value)}
            style={{ width: 58, height: 54, padding: 0, fontSize: 25, fontWeight: 800, letterSpacing: '-.03em' }}>
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function HalfTimeUI(props) {
  const p = useSongPlugin(props);
  const { v } = p;
  const live = useRef({ phase: 0, source: 0, origin: 0, bins: new Float32Array(BINS), at: -1 });

  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'time') return;
    const s = live.current;
    const bin = Math.min(BINS - 1, Math.floor(m.phase * BINS));
    // Fill every bar passed since the last message; a bar starts over when the cycle reaches it again
    if (bin !== s.at) {
      for (let i = (s.at + 1) % BINS, n = 0; n < 8; i = (i + 1) % BINS, n++) {
        s.bins[i] = m.peak;
        if (i === bin) break;
      }
      s.at = bin;
    } else s.bins[bin] = Math.max(s.bins[bin], m.peak);
    s.phase = m.phase;
    s.source = m.source;
    s.origin = m.origin ?? 0;
  });

  const { rate } = v;
  const back = Boolean(v.reverse);

  const draw = (ctx, w, h) => {
    const s = live.current;
    const t = tracks(h);
    const x0 = GUTTER;
    const width = w - GUTTER - EDGE;
    const X = (u) => x0 + u * width;
    const wrap = (u) => u - Math.floor(u);
    const inMid = (t.inTop + t.inEnd) / 2;
    const outMid = (t.outTop + t.outEnd) / 2;
    const start = back || rate >= 1 ? 0 : s.origin;
    const from = back ? 0 : start + Math.min(0, 1 - rate);
    const to = back ? -rate : from + rate * (1 - start);
    const used = (u) => rate >= 1 || (back ? u >= 1 - rate : u >= start && u < to);
    const shape = (peak) => Math.max(0.03, Math.min(1, peak) ** 0.7);

    // The stretch: the part that is used opens out to the full width underneath
    const a = back ? Math.max(0, 1 - rate) : start;
    const b = back ? 1 : Math.min(1, to);
    ctx.fillStyle = D.tone(0.07);
    ctx.beginPath();
    ctx.moveTo(X(a), t.inEnd + 4);
    ctx.lineTo(X(b), t.inEnd + 4);
    ctx.lineTo(X(1), t.outTop - 4);
    ctx.lineTo(X(start), t.outTop - 4);
    ctx.fill();

    // In: one cycle of the beat as it arrives
    const step = width / BINS;
    for (let i = 0; i < BINS; i++) {
      const size = shape(s.bins[i]) * (t.inEnd - t.inTop);
      ctx.fillStyle = D.tone(used((i + 0.5) / BINS) ? 0.95 : 0.24);
      ctx.fillRect(X(i / BINS), inMid - size / 2, Math.max(1.5, step * 0.62), size);
    }
    // Out: the same bars, as wide as the speed makes them
    const count = Math.max(1, Math.round(BINS * rate * (1 - start)));
    const wide = width * (1 - start) / count;
    const position = t => start + t * (1 - start);
    for (let i = 0; i < count; i++) {
      const u = from + ((i + 0.5) / count) * (to - from);
      const size = shape(s.bins[Math.floor(wrap(u) * BINS) % BINS]) * (t.outEnd - t.outTop);
      ctx.fillStyle = D.tone(position(i / count) < s.phase ? 0.95 : 0.42);
      ctx.fillRect(X(position(i / count)), outMid - size / 2, Math.max(1.5, wide * 0.62), size);
    }

    // Beat numbers keep their place in the music, so the stretch reads without sound
    const beats = v.cycle || 4;
    for (let n = 0; n < beats; n++) {
      D.text(ctx, String(n + 1), X(n / beats), t.inTop - 10, { size: 13, weight: 600, alpha: used((n + 0.01) / beats) ? 0.9 : 0.35 });
      for (const lap of [-2, -1, 0]) {
        const at = ((n + (back ? 1 : 0)) / beats + lap - from) / (to - from);
        if (at >= -0.001 && at < 0.999) D.text(ctx, String(n + 1), X(position(Math.max(0, at))), h - 10, { size: 13, weight: 600, alpha: 0.9 });
      }
    }
    D.text(ctx, 'In', 14, inMid + 5, { size: 13, weight: 600, alpha: 0.6 });
    D.text(ctx, 'Out', 14, outMid + 5, { size: 13, weight: 600, alpha: 0.6 });

    // Now, and the older moment that is being heard now
    D.line(ctx, X(s.phase), t.inTop - 4, X(s.phase), t.inEnd + 4, D.tone(0.8), 1.5);
    const heard = X(wrap(s.source));
    ctx.lineJoin = 'round';
    ctx.strokeStyle = D.HIT;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(heard, t.inEnd - 6);
    ctx.lineTo(heard, t.inEnd + 4);
    ctx.lineTo(X(s.phase), t.outTop - 4);
    ctx.lineTo(X(s.phase), t.outEnd + 4);
    ctx.stroke();
  };

  const setRate = (x) => {
    const snap = SPEEDS.find((s) => Math.abs(s.value - x) < 0.018);
    p.set('rate', snap ? snap.value : clamp(x, 0.25, 1));
  };
  const span = (u) => `calc(${GUTTER}px + (100% - ${GUTTER + EDGE}px) * ${u})`;
  const follows = !(v.pitchLock >= 0.5);
  const grains = v.mode === 2 || (!follows && Math.abs(2 ** (v.pitchShift / 12) / rate - 1) > 0.003);

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen draw={draw} label="The incoming beat above, the slowed beat below">
          <Edge left={span(back ? Math.max(0, 1 - rate) : Math.min(1, rate))} rate={rate} back={back}
            onRate={setRate} onReset={() => p.set('rate', p.defaults.rate)} />
        </Screen>
      )}
      pages={[
        {
          id: 'time', label: 'Time',
          content: (
            <>
              <Stack>
                <Speed value={rate} onChange={(x) => p.set('rate', x)} />
                <Segments label="Starts over every" options={LOOPS} {...p.bind('cycle')} />
              </Stack>
              <Group>
                <Dial label="Pitch" min={-24} max={24} step={1} unit={U.semi} disabled={follows} {...p.bind('pitchShift')}
                  value={follows ? 12 * Math.log2(rate) : v.pitchShift} />
              </Group>
              <Stack>
                <Switch label="Pitch follows speed" on={0} off={1} {...p.bind('pitchLock')} />
                <Switch label="Backwards" {...p.bind('reverse')} />
              </Stack>
              <Group end>
                <Dial size="l" label="Mix" min={0} max={100} unit={U.pct100} {...p.bind('mix')} />
              </Group>
            </>
          ),
        },
        {
          id: 'character', label: 'Character', on: v.mode > 0 || v.analogWarmth > 0 || v.glitchAmount > 0,
          content: (
            <>
              <Stack><Segments label="Machine" options={CHARACTERS} {...p.bind('mode')} /></Stack>
              <Group>
                <Dial label="Warmth" min={0} max={100} unit={U.pct100} {...p.bind('analogWarmth')} />
                <Dial label="Skips" min={0} max={100} unit={U.pct100} {...p.bind('glitchAmount')} />
                <Dial label={v.timing ? "Tail fade" : "Overlap"} min={0} max={100} unit={U.pct100} {...p.bind('smoothing')} />
              </Group>
              <Group end>
                <Dial label="Grain size" min={50} max={500} curve="log" unit={U.ms} disabled={!grains} {...p.bind('grainSize')} />
              </Group>
            </>
          ),
        },
      ]}
    />
  );
}

/** Drag the end of the used part: the same setting as Speed, without steps. */
function Edge({ left, rate, back, onRate, onReset }) {
  const drag = useRef(null);
  return (
    <button type="button" className="fp-handle" aria-label={`Speed, ${speedText(rate)}`} style={{ left, top: '37%' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, rate: Math.min(1, rate), width: e.currentTarget.parentElement.clientWidth - GUTTER - EDGE };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d && e.clientX !== d.x) onRate(d.rate + ((e.clientX - d.x) / d.width) * (back ? -1 : 1));
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
        if (!dir) return;
        e.preventDefault();
        e.stopPropagation();
        onRate(Math.min(1, rate) + dir * 0.02);
      }}
    >
      <span className="fp-handle__tag">Speed<b>{speedText(rate)}</b></span>
    </button>
  );
}
