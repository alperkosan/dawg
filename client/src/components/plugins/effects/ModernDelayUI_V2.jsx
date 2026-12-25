import React, { useMemo, useRef, useState } from 'react';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, useNodeMessages } from '../kit';
import { useSongPlugin } from './songSync';

const MODELS = [
  { value: 0, label: 'Digital', title: 'Clean repeats' },
  { value: 1, label: 'Tape', title: 'Each repeat gets darker and thicker' },
  { value: 2, label: 'Analog', title: 'A little soft and warm' },
  { value: 3, label: 'BBD', title: 'Bucket brigade: dark, with a trace of noise' },
];
const TOP_END = [20000, 5000, 8000, 6000]; // the model's own high cut

// Note values, short to long. `id` is the number the processor and saved projects use.
const NOTES = [
  { id: 0, label: '1/32', beats: 1 / 8 }, { id: 1, label: '1/16', beats: 1 / 4 }, { id: 8, label: '1/8 triplet', beats: 1 / 3 },
  { id: 2, label: '1/8', beats: 1 / 2 }, { id: 9, label: '1/4 triplet', beats: 2 / 3 }, { id: 6, label: '1/8 dotted', beats: 3 / 4 },
  { id: 3, label: '1/4', beats: 1 }, { id: 7, label: '1/4 dotted', beats: 1.5 }, { id: 4, label: '1/2', beats: 2 }, { id: 5, label: '1 bar', beats: 4 },
];
const noteUnit = {
  show: (i) => NOTES[clamp(Math.round(i), 0, NOTES.length - 1)].label,
  read: (text) => {
    const i = NOTES.findIndex((n) => n.label === text.trim().toLowerCase());
    return i < 0 ? NaN : i;
  },
};
const nearestNote = (seconds, bpm) => {
  const off = (n) => Math.abs(Math.log((n.beats * 60) / bpm / seconds));
  return NOTES.reduce((a, b) => (off(b) < off(a) ? b : a));
};

const WINDOWS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25]; // seconds across the screen
const LEFT = 0.06;
const SPAN = 0.92;
const BEND = 0.6; // bar height = level ^ BEND, so late repeats stay visible

/** Every audible repeat of one click: [{ t, l, r }], following the processor's two feedback lines. */
function echoes({ timeL, timeR, feedbackL, feedbackR, pingPong, width, until }) {
  const found = new Map();
  const stay = 1 - pingPong;
  const cross = pingPong * 0.9;
  const add = (t, side, level) => {
    if (level < 0.012 || t > until) return;
    const key = Math.round(t * 1e5);
    const e = found.get(key) || { t, l: 0, r: 0 };
    e[side] += level;
    found.set(key, e);
  };
  add(timeL, 'l', 1);
  add(timeR, 'r', 1 - pingPong);
  const out = [];
  while (found.size && out.length < 400) {
    const key = Math.min(...found.keys());
    const e = found.get(key);
    found.delete(key);
    const toL = Math.min(0.95, e.l * feedbackL * stay + e.r * feedbackR * cross);
    const toR = Math.min(0.95, e.r * feedbackR * stay + e.l * feedbackL * cross);
    add(e.t + timeL, 'l', toL);
    add(e.t + timeR, 'r', toR);
    out.push({
      t: e.t,
      l: Math.abs(e.l * (1 + width) + e.r * (1 - width)) / 2,
      r: Math.abs(e.r * (1 + width) + e.l * (1 - width)) / 2,
    });
  }
  return out;
}

export default function ModernDelayUI(props) {
  const p = useSongPlugin(props, (s) => s.tempoSync > 0.5);
  const { v, set } = p;
  const bpm = usePlaybackStore((s) => s.bpm) || 120;
  const synced = v.tempoSync > 0.5;

  const note = Math.max(0, NOTES.findIndex((n) => n.id === v.noteDivision));
  const noteTime = (NOTES[note].beats * 60) / bpm;
  const timeL = Math.min(6, synced ? noteTime : v.timeLeft);
  const timeR = Math.min(6, synced ? noteTime : v.timeRight);

  // Time and Feedback move both sides and keep the ratio between them
  const both = (a, b, min, max) => (x) => {
    const ratio = v[a] > 0 ? v[b] / v[a] : 1;
    const next = ratio > 0 ? clamp(x, Math.max(min, min / ratio), Math.min(max, max / ratio)) : x;
    set({ [a]: next, [b]: next * ratio });
  };
  const setTime = both('timeLeft', 'timeRight', 0.001, 4);
  const setFeedback = both('feedbackLeft', 'feedbackRight', 0, 1);
  const pairDefault = (a, b, apply) => () => (a in p.defaults ? set({ [a]: p.defaults[a], [b]: p.defaults[b] }) : apply(0));

  // The time scale stays put while an echo is being dragged
  const [held, setHeld] = useState(null);
  const fit = WINDOWS.find((s) => s >= 4.4 * Math.max(timeL, timeR)) || WINDOWS[WINDOWS.length - 1];
  const across = held || fit;
  const hold = () => {
    if (held) return;
    setHeld(across);
    window.addEventListener('pointerup', () => setHeld(null), { once: true });
  };
  const toX = (t) => LEFT + (t / across) * SPAN;

  const shape = { timeL, timeR, feedbackL: v.feedbackLeft, feedbackR: v.feedbackRight, pingPong: v.pingPong, width: v.width };
  const bars = useMemo(
    () => echoes({ ...shape, until: across }),
    [timeL, timeR, v.feedbackLeft, v.feedbackRight, v.pingPong, v.width, across] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const input = useRef([]);
  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'input') return;
    input.current.push({ at: performance.now(), level: Math.max(m.left, m.right) });
    if (input.current.length > 1400) input.current.splice(0, 200);
  });
  const levelAt = (time) => {
    const list = input.current;
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].at < time) lo = mid + 1; else hi = mid;
    }
    return list[lo] && Math.abs(list[lo].at - time) < 60 ? list[lo].level : 0;
  };

  const draw = (ctx, w, h, now) => {
    const mid = h / 2;
    const tall = h * 0.4;
    const x = (t) => toX(t) * w;

    // Beats when synced, otherwise plain time
    const beat = 60 / bpm;
    let step = synced ? beat : across / 5;
    if (synced) while ((step / across) * w * SPAN < 34) step *= 4;
    for (let i = 0; i * step <= across * 1.001; i++) {
      const bar = synced && Math.round((i * step) / beat) % 4 === 0;
      D.line(ctx, x(i * step), 0, x(i * step), h, D.tone(bar ? 0.22 : 0.09));
      if (i && x(i * step) < w - 50) D.text(ctx, synced ? String(Math.round((i * step) / beat) + 1) : U.sec.show(i * step), x(i * step) + 5, h - 8, { alpha: 0.45 });
    }
    D.text(ctx, 'Left', 12, 20, { size: 12 });
    D.text(ctx, 'Right', 12, h - 8, { size: 12 });

    const gap = (Math.min(timeL, timeR) / across) * SPAN * w;
    const thick = clamp(gap * 0.2, 3, 14);
    const column = (t, l, r, style, dx = 0, width = thick) => {
      ctx.fillStyle = style;
      const up = tall * l ** BEND;
      const down = tall * r ** BEND;
      ctx.fillRect(x(t) - width / 2 + dx, mid - up, width, up + down);
    };

    // The sound going in
    const direct = v.timing === 0
      ? (1 - v.wet) / Math.hypot(1 - v.wet, v.wet)
      : Math.min(1, 2 * (1 - v.wet));
    const now0 = clamp(levelAt(now - 25) * 1.2, 0, 1);
    column(0, direct, direct, D.tone(0.2));
    column(0, direct * now0, direct * now0, D.tone(0.9));

    const smear = Math.round(v.diffusion * 7);
    bars.forEach(({ t, l, r }) => {
      for (let k = 1; k <= smear; k++) column(t, l * 0.62 ** k, r * 0.62 ** k, D.tone(0.5), thick / 2 + k * 4, 2);
      column(t, l, r, D.tone(0.88));
      // Red: this repeat, sounding now
      const live = clamp(levelAt(now - t * 1000) * 1.2, 0, 1) * Math.min(1, v.wet * 4);
      const sway = Math.sin(now * 0.00628 * (0.5 + v.wobble * 2.5) + t * 9) * v.wobble * 4.4 + Math.sin(now * 0.061 + t * 40) * v.flutter * 3;
      column(t, l * live, r * live, D.HIT, sway);
    });
    D.line(ctx, 0, mid, w, mid, D.tone(0.35));
  };

  // Second repeat: its height is the feedback
  const full = (() => {
    const top = Math.max(v.feedbackLeft, v.feedbackRight, 0.001);
    const k = 1 / top;
    const list = echoes({ ...shape, feedbackL: v.feedbackLeft * k, feedbackR: v.feedbackRight * k, until: 12 });
    const at = v.pingPong > 0.5 ? timeL + timeR : 2 * timeL;
    const e = list.find((b) => Math.abs(b.t - at) < 2e-5) || { l: 1, r: 1 };
    const below = v.pingPong > 0.5;
    return { at, below, level: Math.max(0.05, (below ? e.r : e.l) * v.feedbackLeft * k) };
  })();
  const second = clamp(v.feedbackLeft * full.level, 0, 1) ** BEND * 0.4;

  const handles = [
    {
      id: 'time', label: 'Time', text: synced ? NOTES[note].label : U.sec.show(timeL), axis: 'x', x: toX(timeL), y: 0.5,
      onDrag: ({ x }, e) => {
        if (e.type === 'pointermove') hold();
        if (synced && e.type === 'keydown') {
          set('noteDivision', NOTES[clamp(note + (x > toX(timeL) ? 1 : -1), 0, NOTES.length - 1)].id);
          return;
        }
        const t = clamp(((x - LEFT) / SPAN) * across, 0.001, synced ? 6 : 4);
        if (synced) set('noteDivision', nearestNote(t, bpm).id); else setTime(t);
      },
      onReset: () => (synced ? set('noteDivision', p.defaults.noteDivision) : pairDefault('timeLeft', 'timeRight')()),
      onWheel: (dir) => (synced ? set('noteDivision', NOTES[clamp(note + dir, 0, NOTES.length - 1)].id) : setTime(v.timeLeft * 1.02 ** dir)),
    },
    {
      id: 'feedback', label: 'Feedback', text: U.pct.show(v.feedbackLeft), axis: 'y',
      x: clamp(toX(full.at), 0, 0.98), y: full.below ? 0.5 + second : 0.5 - second,
      onDrag: ({ y }) => setFeedback(clamp((Math.max(0, full.below ? y - 0.5 : 0.5 - y) / 0.4) ** (1 / BEND) / full.level, 0, 1)),
      onReset: pairDefault('feedbackLeft', 'feedbackRight'),
      onWheel: (dir) => setFeedback(v.feedbackLeft + dir * 0.02),
    },
  ];

  const mix = <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>;
  const topEnd = TOP_END[v.delayModel] || 20000;

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Repeats over time, left channel above the line, right channel below" draw={draw} handles={handles} />}
      pages={[
        {
          id: 'main', label: 'Echo',
          content: (
            <>
              <Group>
                {synced ? (
                  <Dial size="l" label="Time" min={0} max={NOTES.length - 1} step={1} unit={noteUnit} value={note}
                    defaultValue={NOTES.findIndex((n) => n.id === p.defaults.noteDivision)} onChange={(i) => set('noteDivision', NOTES[Math.round(i)].id)} />
                ) : (
                  <Dial size="l" label="Time" min={0.001} max={4} curve="log" unit={U.sec} value={v.timeLeft}
                    defaultValue={p.defaults.timeLeft} onChange={setTime} />
                )}
                <Dial size="l" label="Feedback" min={0} max={1} unit={U.pct} value={v.feedbackLeft}
                  defaultValue={p.defaults.feedbackLeft} onChange={setFeedback} />
              </Group>
              <Stack>
                <Switch label="Sync to tempo" value={synced ? 1 : 0}
                  onChange={(on) => set(on ? { tempoSync: 1, noteDivision: nearestNote(v.timeLeft, bpm).id } : { tempoSync: 0 })} />
                <Segments label="Character" options={MODELS} {...p.bind('delayModel')} />
              </Stack>
              <Group>
                <Dial label="Ping-pong" min={0} max={1} unit={U.pct} {...p.bind('pingPong')} />
                <Dial label="Width" min={0} max={2} unit={U.pct} {...p.bind('width')} />
              </Group>
              {mix}
            </>
          ),
        },
        {
          id: 'tone', label: 'Tone and movement',
          content: (
            <>
              <Group>
                <Dial label="High cut" min={100} max={topEnd} curve="log" unit={U.hz} {...p.bind('filterFreq')} value={Math.min(v.filterFreq, topEnd)} />
                <Dial label="Saturation" min={0} max={1} unit={U.pct} {...p.bind('saturation')} />
                <Dial label="Diffusion" min={0} max={1} unit={U.pct} {...p.bind('diffusion')} />
              </Group>
              <Group>
                <Dial label="Wobble" min={0} max={1} unit={U.pct} {...p.bind('wobble')} />
                <Dial label="Flutter" min={0} max={1} unit={U.pct} {...p.bind('flutter')} />
              </Group>
              {mix}
            </>
          ),
        },
        {
          id: 'sides', label: 'Left and right',
          content: (
            <>
              <Group label="Time">
                <Dial label="Left" min={0.001} max={4} curve="log" unit={U.sec} disabled={synced} {...p.bind('timeLeft')} />
                <Dial label="Right" min={0.001} max={4} curve="log" unit={U.sec} disabled={synced} {...p.bind('timeRight')} />
              </Group>
              <Group label="Feedback">
                <Dial label="Left" min={0} max={1} unit={U.pct} {...p.bind('feedbackLeft')} />
                <Dial label="Right" min={0} max={1} unit={U.pct} {...p.bind('feedbackRight')} />
              </Group>
              {mix}
            </>
          ),
        },
      ]}
    />
  );
}
