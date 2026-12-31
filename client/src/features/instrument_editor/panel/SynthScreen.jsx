import React, { useMemo } from 'react';
import { D, Screen, U, clamp, fromPos, toPos } from '@/components/plugins/kit';
import { useRecordings } from './useRecordings';
import { mixWave } from './waves';

// Three views on one screen: the wave, the filter, the loudness over time
const WAVE = [0.02, 0.3];
const FILTER = [0.35, 0.66];
const AMP = [0.71, 0.98];
const TOP = 26;
const BOTTOM = -44;
const FOOT = 0.88;
const HEAD = 0.14;

const inside = ([a, b], x) => a + (b - a) * x;
const outside = ([a, b], x) => clamp((x - a) / (b - a), 0, 1);
const dbToY = (db) => HEAD + ((TOP - db) / (TOP - BOTTOM)) * (FOOT - HEAD);
const yToDb = (y) => TOP - ((y - HEAD) / (FOOT - HEAD)) * (TOP - BOTTOM);

/** Level in dB of the filter at `r` = frequency / cutoff. Low and high pass read resonance in dB, the others as Q. */
function response(type, resonance, r) {
  const base = type.replace('24', '');
  const pass = base === 'lowpass' || base === 'highpass';
  const q = pass ? 10 ** (resonance / 20) : Math.max(0.05, resonance);
  const bottom = Math.hypot(1 - r * r, r / q);
  const top = { lowpass: 1, highpass: r * r, bandpass: r / q, notch: Math.abs(1 - r * r) }[base] ?? 1;
  const db = 20 * Math.log10(Math.max(1e-6, top / bottom));
  return type.includes('24') ? db + 20 * Math.log10(Math.max(1e-6, top / Math.hypot(1 - r * r, r / 0.707))) : db;
}

const LIMITS = { attack: 4, decay: 5, release: 6 };
const wide = (seconds, key) => Math.sqrt(clamp(seconds / LIMITS[key], 0, 1)) * 0.29;
const long = (x, key) => Math.max(0.001, clamp(x / 0.29, 0, 1) ** 2 * LIMITS[key]);

export function SynthScreen({ p }) {
  const { filter, amplitudeEnvelope: env } = p.v;
  // The curves show what you hear, macros included; the handles stay on the dials' own values
  const { oscillators, filter: heard } = p.heard;
  const loaded = useRecordings(oscillators);
  const wave = useMemo(() => mixWave(oscillators), [oscillators, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const flat = filter.type.startsWith('band') || filter.type === 'notch';

  const a = wide(env.attack, 'attack');
  const d = a + wide(env.decay, 'decay');
  const hold = d + 0.12;
  const r = hold + wide(env.release, 'release');
  const level = (y) => FOOT - y * (FOOT - HEAD);

  const draw = (ctx, w, h) => {
    const mid = h * ((HEAD + FOOT) / 2);
    const [x0, x1] = WAVE.map((x) => x * w);
    D.line(ctx, x0, mid, x1, mid);
    ctx.save();
    ctx.translate(x0, 0);
    D.curve(ctx, x1 - x0, (x) => mid - wave[Math.min(wave.length - 1, Math.floor((x / (x1 - x0)) * wave.length))] * h * 0.32, D.tone(), 2.5, 1);
    ctx.restore();

    for (const x of [0.325, 0.685]) D.line(ctx, x * w, 0, x * w, h, D.tone(0.12));

    const [f0, f1] = FILTER.map((x) => x * w);
    D.line(ctx, f0, dbToY(0) * h, f1, dbToY(0) * h);
    for (const hz of [100, 1000, 10000]) {
      const x = f0 + toPos(hz, 20, 20000, 'log') * (f1 - f0);
      D.line(ctx, x, h * HEAD * 0.5, x, h * FOOT, D.tone(0.08));
      D.text(ctx, hz >= 1000 ? `${hz / 1000}k` : String(hz), x, h - 9, { align: 'center', size: 12, alpha: 0.5 });
    }
    const y = (x) => clamp(dbToY(response(heard.type, heard.resonance, fromPos(x / (f1 - f0), 20, 20000, 'log') / heard.cutoff)), 0.02, FOOT) * h;
    ctx.save();
    ctx.translate(f0, 0);
    ctx.beginPath();
    ctx.moveTo(0, FOOT * h);
    for (let x = 0; x <= f1 - f0; x += 2) ctx.lineTo(x, y(x));
    ctx.lineTo(f1 - f0, FOOT * h);
    ctx.fillStyle = D.tone(0.12);
    ctx.fill();
    D.curve(ctx, f1 - f0, y, D.tone(), 2.5);
    ctx.restore();

    const at = (x) => inside(AMP, x) * w;
    ctx.beginPath();
    ctx.moveTo(at(0), FOOT * h);
    ctx.lineTo(at(a), HEAD * h);
    ctx.quadraticCurveTo(at(a + (d - a) * 0.3), level(env.sustain) * h, at(d), level(env.sustain) * h);
    ctx.lineTo(at(hold), level(env.sustain) * h);
    ctx.quadraticCurveTo(at(hold + (r - hold) * 0.3), FOOT * h, at(r), FOOT * h);
    ctx.fillStyle = D.tone(0.12);
    ctx.fill();
    ctx.strokeStyle = D.tone();
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  const reset = (...paths) => () => p.set(Object.fromEntries(paths.map((path) => [path, p.bind(path).defaultValue])));
  const handles = [
    {
      id: 'filter', label: 'Cutoff', text: U.hz.show(filter.cutoff),
      x: inside(FILTER, toPos(filter.cutoff, 20, 20000, 'log')),
      y: dbToY(flat ? 0 : clamp(filter.resonance, 0, 20)),
      axis: flat ? 'x' : undefined,
      onDrag: ({ x, y }) => p.set({
        'filter.cutoff': fromPos(outside(FILTER, x), 20, 20000, 'log'),
        ...(!flat && { 'filter.resonance': clamp(yToDb(y), 0.1, 20) }),
      }),
      onReset: reset('filter.cutoff', 'filter.resonance'),
      onWheel: (dir) => p.set('filter.resonance', clamp(filter.resonance + dir * 0.5, 0.1, 20)),
    },
    {
      id: 'attack', label: 'Attack', text: U.sec.show(env.attack), axis: 'x', x: inside(AMP, a), y: HEAD,
      onDrag: ({ x }) => p.set('amplitudeEnvelope.attack', long(outside(AMP, x), 'attack')),
      onReset: reset('amplitudeEnvelope.attack'),
    },
    {
      id: 'decay', label: 'Decay, sustain', text: `${U.sec.show(env.decay)}, ${U.pct.show(env.sustain)}`, x: inside(AMP, d), y: level(env.sustain),
      onDrag: ({ x, y }) => p.set({
        'amplitudeEnvelope.decay': long(outside(AMP, x) - a, 'decay'),
        'amplitudeEnvelope.sustain': clamp((FOOT - y) / (FOOT - HEAD), 0, 1),
      }),
      onReset: reset('amplitudeEnvelope.decay', 'amplitudeEnvelope.sustain'),
    },
    {
      id: 'release', label: 'Release', text: U.sec.show(env.release), axis: 'x', x: inside(AMP, r), y: FOOT,
      onDrag: ({ x }) => p.set('amplitudeEnvelope.release', long(outside(AMP, x) - hold, 'release')),
      onReset: reset('amplitudeEnvelope.release'),
    },
  ];
  return <Screen label="Wave, filter and loudness of this sound" draw={draw} handles={handles} />;
}
