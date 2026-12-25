import React, { useEffect, useRef, useState } from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, useNodeMessages, useSignal } from '../kit';
import { useSongPlugin } from './songSync';

const followsSong = (settings) => settings.tempoSync > 0.5;
const STEPS = 16;
const FULL = new Array(STEPS).fill(1);
const MODES = [
  { value: 0, label: 'Gate', title: 'Each step sets the volume' },
  { value: 1, label: 'Stutter', title: 'Each step repeats a short slice' },
  { value: 2, label: 'Hold', title: 'Neighbouring steps keep repeating one slice' },
  { value: 3, label: 'Reverse', title: 'Plays the last moment backwards' },
  { value: 4, label: 'Glitch', title: 'Jumps to random moments' },
  { value: 5, label: 'Tape stop', title: 'Slows down over neighbouring steps' },
];
const LENGTHS = [
  { value: 1, label: '1/4' },
  { value: 0.5, label: '1/8' },
  { value: 1 / 3, label: '1/8 T', title: 'Eighth triplets' },
  { value: 0.25, label: '1/16' },
  { value: 1 / 6, label: '1/16 T', title: 'Sixteenth triplets' },
  { value: 0.125, label: '1/32' },
];

const SLICES = [
  { value: 0, label: 'ms' },
  { value: 1 / 16, label: '1/64' },
  ...LENGTHS.slice().reverse(),
  { value: 2, label: '1/2' },
  { value: 4, label: '1 bar' },
];

const sliceUnit = {
  show: index => SLICES[index].label,
  read: text => {
    const index = SLICES.findIndex(s => s.label.toLowerCase() === text.trim().toLowerCase());
    return index < 0 ? NaN : index;
  },
};

/** Height of a step's bar at `t` 0..1 within it: a picture of what the mode does to the sound. */
const SHAPES = {
  0: () => 1,
  1: (t, n) => 1 - 0.75 * ((t * n) % 1),
  2: (t, n, run) => 1 - 0.75 * (((run + t) * n) % 1),
  3: (t, n, run, length) => 0.15 + 0.85 * ((run + t) / length),
  4: (t, n, run, length, i) => 0.3 + 0.7 * ((Math.floor(t * 4) * 0.618 + i * 0.377) % 1),
  5: (t, n, run, length, i, end) => 1 - (0.92 - 0.92 * end) * ((run + t) / length),
};

const SOUND = 0.2; // share of the screen under the pattern that shows the result
const PAD = 14;

const Tool = ({ children, ...rest }) => (
  <button type="button" style={{ height: 28, padding: '0 11px', borderRadius: 5, background: 'var(--soft)', fontWeight: 600, whiteSpace: 'nowrap' }} {...rest}>
    {children}
  </button>
);

export default function RhythmFXUI(props) {
  const p = useSongPlugin(props, followsSong);
  const { v } = p;
  const synced = followsSong(v);
  const signal = useSignal(p, { fftSize: 1024 });
  const pattern = Array.isArray(v.pattern) && v.pattern.length === STEPS ? v.pattern : FULL;
  const live = useRef({ step: -1, since: 0, sound: new Float32Array(STEPS * 8) });

  // The store holds the pattern, the processor only hears about it through messages
  useEffect(() => {
    p.effectNode?.port?.postMessage({ type: 'setPattern', data: { pattern } });
  }, [p.effectNode, pattern]);

  useNodeMessages(p.effectNode, (m) => {
    if (m.type === 'currentStep') { live.current.step = m.step; live.current.since = performance.now(); }
    if (m.type === 'patternGenerated') p.set('pattern', m.pattern);
  });

  const beats = synced ? v.noteDivision : 4 / v.division;
  const stepMs = (60000 / v.bpm) * beats;
  const sliceMs = v.timing && v.sliceBeats ? 60000 * v.sliceBeats / v.bpm : v.bufferSize;
  const swing = clamp(v.swing, 25, 75) / 50;

  const draw = (ctx, w, h, now) => {
    const s = live.current;
    const slot = (w - PAD * 2) / STEPS;
    const floor = h * (1 - SOUND) - 12;
    const top = 16;
    const size = floor - top;
    const x = (i) => PAD + (i + (i % 2 ? swing - 1 : 0)) * slot;
    const widthOf = (i) => slot * (i % 2 ? 2 - swing : swing);

    // Result, written under each step as it plays
    const within = Math.min(0.999, (now - s.since) / (stepMs * (s.step % 2 ? 2 - swing : swing)));
    if (s.step >= 0) s.sound[s.step * 8 + Math.floor(within * 8)] = signal.peak();
    const mid = h - (h * SOUND) / 2;
    for (let i = 0; i < STEPS * 8; i++) {
      const step = i >> 3;
      const tall = Math.max(1.5, Math.min(1, s.sound[i]) ** 0.7 * h * SOUND * 0.8);
      ctx.fillStyle = D.tone(step === s.step ? 0.9 : 0.4);
      ctx.fillRect(x(step) + ((i & 7) / 8) * widthOf(step), mid - tall / 2, (widthOf(step) / 8) * 0.6, tall);
    }

    let run = 0;
    for (let i = 0; i < STEPS; i++) {
      const left = x(i) + 2;
      const wide = widthOf(i) - 4;
      ctx.fillStyle = D.tone(i % 4 ? 0.06 : 0.12);
      ctx.fillRect(left, top, wide, size);
      if (i === s.step) {
        ctx.fillStyle = D.HIT;
        ctx.fillRect(left, floor + 4, wide, 3);
      }
      if (!pattern[i]) { run = 0; continue; }
      let after = 1;
      while (i + after < STEPS && pattern[i + after]) after++;
      const n = clamp(stepMs / sliceMs, 0.05, 12);
      const joined = [2, 3, 5].includes(v.mode);
      const fraction = v.gateLength / 100;
      const open = wide * (joined ? clamp((run + after) * fraction - run, 0, 1) : fraction);
      const duration = (run + after) * (v.mode === 5 ? fraction : 1);
      const shape = SHAPES[v.mode] || SHAPES[0];
      ctx.fillStyle = i === s.step ? D.HIT : D.tone(0.95);
      const columns = v.mode ? Math.max(1, Math.floor(wide / 3)) : 1;
      for (let c = 0; c < columns; c++) {
        const cx = (c / columns) * wide;
        if (cx >= open) break;
        const tall = Math.max(2, size * pattern[i] * shape((c + 0.5) / columns, n, run, duration, i, clamp(v.tapeSpeed / 100, 0, 1)));
        ctx.fillRect(left + cx, floor - tall, Math.min(open - cx, v.mode ? 2 : wide), tall);
      }
      run++;
    }
  };

  const setLength = (x) => p.set({ noteDivision: x, division: 4 / x });
  const shift = (by) => p.set('pattern', pattern.map((_, i) => pattern[(i - by + STEPS) % STEPS]));
  const random = () => p.set('pattern', pattern.map((_, i) => {
    const r = Math.random();
    if (r > (i % 4 ? 0.55 : 0.85)) return 0;
    return i % 4 && Math.random() < 0.35 ? 0.5 : 1;
  }));
  const spread = (hits) => p.effectNode?.port?.postMessage({
    type: 'generateEuclidean', data: { steps: STEPS, pulses: hits, rotation: Math.ceil(STEPS / hits) - 1 },
  });

  const slice = <Dial label="Slice time" min={10} max={2000} curve="log" unit={U.ms} {...p.bind('bufferSize')} />;
  const sliceLength = (v.timing ? (
    <Dial label="Slice" min={0} max={SLICES.length - 1} step={1} defaultValue={0} unit={sliceUnit}
      value={Math.max(0, SLICES.findIndex(s => Math.abs(s.value - v.sliceBeats) < 0.0001))}
      onChange={index => p.set('sliceBeats', SLICES[index].value)} />
  ) : slice);
  const special = {
    0: <Dial label="Fade" min={1} max={50} curve="log" unit={U.ms} {...p.bind('fadeTime')} />,
    4: <Dial label="Amount" min={0} max={100} unit={U.pct100} {...p.bind('glitchAmount')} />,
    5: <Dial label="End speed" min={0} max={100} unit={U.pct100} {...p.bind('tapeSpeed')} />,
  }[v.mode] || sliceLength;

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen draw={draw} label="Sixteen step pattern with the resulting sound below">
          <Steps pattern={pattern} onChange={(next) => p.set('pattern', next)} />
        </Screen>
      )}
      pages={[
        {
          id: 'pattern', label: 'Pattern',
          content: (
            <>
              <Stack>
                <div role="group" aria-label="Pattern tools" style={{ display: 'flex', gap: 4 }}>
                  <Tool onClick={() => p.set('pattern', FULL.map(() => 0))}>Clear</Tool>
                  <Tool onClick={() => p.set('pattern', FULL)}>Fill</Tool>
                  <Tool title="Move one step earlier" aria-label="Move left" onClick={() => shift(-1)}>←</Tool>
                  <Tool title="Move one step later" aria-label="Move right" onClick={() => shift(1)}>→</Tool>
                  <Tool onClick={random}>Random</Tool>
                  {[3, 5, 7].map((n) => <Tool key={n} title={`${n} hits spread evenly`} onClick={() => spread(n)}>{n} hits</Tool>)}
                </div>
                <Segments label="Step length" value={LENGTHS.find((x) => Math.abs(x.value - beats) < 0.005)?.value} options={LENGTHS} onChange={setLength} />
                <Segments value={v.mode} options={MODES}
                  onChange={(mode) => p.set(mode === 5 && v.tapeSpeed >= 100 ? { mode, tapeSpeed: 0 } : { mode })} />
              </Stack>
              <Group>
                <Dial size="l" label={v.mode ? 'Effect length' : 'Gate length'} min={5} max={100} unit={U.pct100} {...p.bind('gateLength')} />
                {special}
              </Group>
              <Group end>
                <Dial label="Mix" min={0} max={100} unit={U.pct100} {...p.bind('intensity')} />
              </Group>
            </>
          ),
        },
        {
          id: 'feel', label: 'Feel', on: v.swing !== 50 || v.chance < 100 || !synced,
          content: (
            <>
              <Group>
                <Dial label="Swing" min={50} max={75} unit={U.pct100} {...p.bind('swing')} />
                <Dial label="Chance" min={0} max={100} unit={U.pct100} {...p.bind('chance')} />
                {v.timing === 1 && v.mode === 4 && sliceLength}
                {v.timing === 1 && v.mode >= 1 && v.mode <= 4 && !v.sliceBeats && slice}
                {v.mode !== 0 && <Dial label="Fade" min={1} max={50} curve="log" unit={U.ms} {...p.bind('fadeTime')} />}
              </Group>
              <Stack><Switch label="Follow the song tempo" {...p.bind('tempoSync')} /></Stack>
              <Group>
                <Dial label="Own tempo" min={40} max={240} step={1} unit={BPM} disabled={synced} {...p.bind('bpm')} />
              </Group>
            </>
          ),
        },
      ]}
    />
  );
}

const BPM = { show: (x) => `${Math.round(x)} BPM`, read: U.num.read };

/** Click a step to turn it on or off, drag up and down or across to paint levels. */
function Steps({ pattern, onChange }) {
  const box = useRef(null);
  const drag = useRef(null);
  const [hover, setHover] = useState(-1);

  const at = (e) => {
    const r = box.current.getBoundingClientRect();
    return {
      i: clamp(Math.floor(((e.clientX - r.left) / r.width) * STEPS), 0, STEPS - 1),
      level: clamp(1 - (e.clientY - r.top) / r.height, 0, 1),
    };
  };
  const tidy = (x) => (x < 0.05 ? 0 : x > 0.96 ? 1 : Math.round(x * 100) / 100);

  return (
    <div
      ref={box} role="group" aria-label="Pattern"
      style={{ position: 'absolute', left: PAD, right: PAD, top: 16, bottom: `calc(${SOUND * 100}% + 12px)`, display: 'flex', cursor: 'crosshair', touchAction: 'none' }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { ...at(e), x: e.clientX, y: e.clientY, next: [...pattern], moved: false };
      }}
      onPointerMove={(e) => {
        const now = at(e);
        setHover(now.i);
        const d = drag.current;
        if (!d) return;
        if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
        d.moved = true;
        // Fill the steps a fast drag jumped over
        const span = Math.abs(now.i - d.i);
        const dir = Math.sign(now.i - d.i);
        for (let k = 0; k <= span; k++) d.next[d.i + k * dir] = tidy(d.level + (now.level - d.level) * (span ? k / span : 1));
        d.i = now.i;
        d.level = now.level;
        onChange([...d.next]);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) onChange(pattern.map((x, i) => (i === d.i ? (x > 0 ? 0 : 1) : x)));
      }}
      onPointerCancel={() => { drag.current = null; }}
      onPointerLeave={() => setHover(-1)}
    >
      {pattern.map((level, i) => (
        <div
          key={i} role="slider" tabIndex={0} aria-label={`Step ${i + 1}`} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)} style={{ flex: 1, outlineOffset: -2, background: hover === i ? 'rgba(242, 239, 234, .07)' : undefined }}
          onKeyDown={(e) => {
            const by = { ArrowUp: 0.1, ArrowDown: -0.1 }[e.key];
            const toggle = e.key === ' ' || e.key === 'Enter';
            if (!by && !toggle) return;
            e.preventDefault();
            e.stopPropagation();
            const next = toggle ? (level > 0 ? 0 : 1) : tidy(clamp(level + by, 0, 1));
            onChange(pattern.map((x, k) => (k === i ? next : x)));
          }}
        />
      ))}
    </div>
  );
}
