import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, U, clamp, fromPos, toPos, usePlugin, useSignal } from '../kit';
import { ScreenPad } from './ScreenPad';

const MAX_HOLD = 50;
const SAMPLES = 160; // samples across the screen, at any window size
const bits = { show: (v) => `${Math.floor(v)} bit`, read: U.num.read };

/** The sound the picture is made of: a note with some edge, peaking at 1. */
const source = (n) => (Math.sin(n * 0.0707) + 0.32 * Math.sin(n * 0.2121 + 0.6)) / 1.2;

export default function ArcadeCrusherUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p);
  const live = useRef({ level: 0, offset: 0 });
  const sr = p.effectNode?.context?.sampleRate || 48000;

  const hold = Math.max(1, Math.floor(v.sampleRateReduction));
  const rate = { show: (hz) => U.hz.show(sr / Math.floor(sr / hz + 1e-4)), read: U.hz.read };
  const setRate = (hz) => p.set('sampleRateReduction', clamp(sr / hz + 1e-6, 1, MAX_HOLD));

  // Same maths as arcade-crusher-processor.js
  const step = 2 / 2 ** Math.floor(v.bitDepth);
  const push = 1 + v.crush * 9;
  const crush = (x) => {
    const driven = v.crush > 0 ? Math.tanh(x * push) * (0.25 / Math.tanh(0.25 * push)) : x;
    return Math.round(driven / step) * step;
  };

  const draw = (ctx, w, h) => {
    const m = live.current;
    const peak = signal.peak();
    m.level += (peak - m.level) * (peak > m.level ? 0.5 : 0.08);
    m.offset += Math.min(1, m.level * 3) * 0.12;
    const amp = m.level > 0.01 ? 0.22 + 0.24 * clamp(m.level * 1.2, 0, 1) : 0.38;
    const mid = h / 2;
    const y = (x) => mid - x * h * 0.94; // half of full scale fills the screen
    const px = w / SAMPLES;
    const clean = (n) => source(n + m.offset) * amp;

    D.line(ctx, 0, mid, w, mid, D.tone(0.2));
    for (let n = 0; n < SAMPLES; n += hold) {
      const x0 = Math.round(n * px);
      const x1 = Math.round(Math.min(w, (n + hold) * px));
      const out = clean(n) * (1 - v.wet) + crush(clean(n)) * v.wet;
      const top = Math.round(y(out));
      ctx.fillStyle = D.tone();
      ctx.fillRect(x0, Math.min(top, mid), x1 - x0 - (hold * px > 6 ? 1 : 0), Math.max(2, Math.abs(top - mid)));

      // What crushing changed: from the held step to where the sound really was
      ctx.beginPath();
      ctx.moveTo(x0, top);
      for (let x = x0; x < x1; x += 2) ctx.lineTo(x, y(clean(x / px)));
      ctx.lineTo(x1, y(clean(x1 / px)));
      ctx.lineTo(x1, top);
      for (const paint of ['#110F0D', D.hit(0.4 + 0.6 * clamp(m.level * 2.2, 0, 1))]) {
        ctx.fillStyle = paint;
        ctx.fill();
      }
      ctx.fillStyle = D.tone(); // the held step itself
      ctx.fillRect(x0, top - 2, x1 - x0, 4);
    }
  };

  const x = 1 - toPos(hold, 1, MAX_HOLD, 'log');
  const yPos = (Math.floor(v.bitDepth) - 1) / 15;

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="The waveform after crushing, as held steps" draw={draw}>
          <ScreenPad
            dot label={bits.show(v.bitDepth)} text={rate.show(sr / v.sampleRateReduction)} x={x} y={yPos}
            tag={{ left: 4 + x * 92, top: 94 - yPos * 88 }}
            onMove={(at) => p.set({
              sampleRateReduction: Math.round(fromPos(1 - at.x, 1, MAX_HOLD, 'log')),
              bitDepth: Math.round(1 + at.y * 15),
            })}
            onNudge={(dx, dy) => p.set({
              sampleRateReduction: clamp(hold - dx, 1, MAX_HOLD),
              bitDepth: clamp(Math.floor(v.bitDepth) + dy, 1, 16),
            })}
            onReset={() => p.set({ bitDepth: p.defaults.bitDepth, sampleRateReduction: p.defaults.sampleRateReduction })}
          />
        </Screen>
      )}
    >
      <Group>
        <Dial size="l" label="Bits" min={1} max={16} step={1} unit={bits} {...p.bind('bitDepth')} />
        <Dial size="l" label="Rate" min={sr / MAX_HOLD} max={sr} curve="log" unit={rate}
          value={sr / v.sampleRateReduction} defaultValue={sr / p.defaults.sampleRateReduction} onChange={setRate} />
      </Group>
      <Group><Dial label="Drive" min={0} max={1} unit={U.pct} {...p.bind('crush')} /></Group>
      <Group>
        <Dial label="Low cut" min={20} max={2000} curve="log" unit={U.hz} {...p.bind('lowCut')} />
        <Dial label="High cut" min={1000} max={20000} curve="log" unit={U.hz} {...p.bind('highCut')} />
      </Group>
      <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
    </Faceplate>
  );
}
