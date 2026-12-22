import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Readout, Screen, Segments, Stack, U, clamp, toDb, useNodeMessages, usePlugin } from '../kit';

const SPAN = 0.4; // seconds across the screen
const BLOCK = 128;
const START = 0.07; // where the hit begins, share of the width
const PEAK = START + 0.018;
const TAIL = 0.42; // where the tail handle sits
const PER_DB = 0.03; // share of the half height per dB

const TARGETS = [
  { value: 0, label: 'Whole hit', attack: 'attack', sustain: 'sustain' },
  { value: 1, label: 'Low', attack: 'lowAttack', sustain: 'lowSustain' },
  { value: 2, label: 'Mid', attack: 'midAttack', sustain: 'midSustain' },
  { value: 3, label: 'High', attack: 'highAttack', sustain: 'highSustain' },
];

/** The drawn hit, 0..1 of the half height at x = 0..1. */
const hitShape = (x, attack = 0, sustain = 0) => {
  if (x < START) return 0;
  if (x < PEAK) return ((x - START) / (PEAK - START)) * (0.58 + attack * PER_DB);
  const t = x - PEAK;
  const spike = Math.exp(-t * 22); // attack hands over to sustain
  const tail = 0.4 * Math.exp(-t * 1.9) * (1 - (t / (1 - PEAK)) ** 3);
  return spike * (0.58 + attack * PER_DB) + (1 - spike) * tail * (1 + sustain * 0.075);
};

export default function TransientDesignerUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const target = TARGETS[Math.floor(v.frequencyTargeting)] || TARGETS[0];
  const attack = v[target.attack];
  const sustain = v[target.sustain];
  const live = useRef({ hits: [], floor: 0, gain: 0, strike: 0, ticks: 0, last: -1000 });
  const rate = p.effectNode?.context?.sampleRate || 48000;

  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'shape') return;
    const s = live.current;
    for (let i = 0; i < m.level.length; i++) {
      const level = m.level[i];
      s.ticks += 1;
      if (level > 0.02 && level > s.floor * 1.6 && (s.ticks - s.last) * BLOCK > rate * 0.08) {
        s.hits.push({ level: [], gain: [], top: level });
        if (s.hits.length > 3) s.hits.shift();
        s.last = s.ticks;
        s.strike = 1;
      }
      s.floor = Math.max(level, s.floor * 0.97);
      const hit = s.hits[s.hits.length - 1];
      if (hit && hit.level.length * BLOCK < rate * SPAN) {
        hit.level.push(level);
        hit.gain.push(m.gain[i]);
        hit.top = Math.max(hit.top, level);
      }
      const db = level > 0.001 ? toDb(m.gain[i]) : 0;
      s.gain += (db - s.gain) * 0.12;
    }
  });

  const draw = (ctx, w, h) => {
    const s = live.current;
    const half = h / 2;
    const y = (x, a, b) => half * 0.97 * hitShape(x / w, a, b);
    D.line(ctx, 0, half, w, half, D.tone(0.18));

    // The last few real hits, lined up with the drawn one
    const step = (w * BLOCK) / rate / SPAN;
    s.hits.forEach((hit, n) => {
      const age = s.hits.length - 1 - n;
      hit.level.forEach((level, i) => {
        const tall = Math.min(half, (level / hit.top) * Math.sqrt(hit.gain[i]) * 0.58 * half);
        ctx.fillStyle = D.tone([0.36, 0.18, 0.09][age]);
        ctx.fillRect(START * w + i * step, half - tall, Math.max(1, step - 2), tall * 2);
      });
    });

    // The hit itself, then what is added to it or taken away
    s.strike *= 0.9;
    const shade = 0.68 + s.strike * 0.27;
    const bone = `rgb(${Math.round(242 * shade)}, ${Math.round(239 * shade)}, ${Math.round(234 * shade)})`;
    for (let x = Math.floor(START * w); x < w; x += 2) {
      const dry = y(x + 1, 0, 0);
      const wet = y(x + 1, attack * v.mix, sustain * v.mix);
      const inner = Math.min(dry, wet);
      ctx.fillStyle = bone;
      ctx.fillRect(x, half - inner, 2, inner * 2);
      const change = Math.abs(dry - wet);
      if (change > 0.5) {
        ctx.fillStyle = D.HIT;
        ctx.fillRect(x, half - inner - change, 2, change);
        ctx.fillRect(x, half + inner, 2, change);
      }
    }
    D.curve(ctx, w, (x) => half - y(x, attack * v.mix, sustain * v.mix), D.BONE, 3, 1);
    D.curve(ctx, w, (x) => half + y(x, attack * v.mix, sustain * v.mix), D.BONE, 3, 1);
  };

  const at = (x) => 0.5 - 0.485 * hitShape(x, attack * v.mix, sustain * v.mix);
  // Drag distance for one dB, so the handle stays under the pointer
  const handle = (id, key, label, x, perDb) => ({
    id, label, text: U.db.show(v[key]), axis: 'y', x, y: at(x),
    onDrag: ({ y }) => p.set(key, clamp(v[key] + (at(x) - y) / (perDb * Math.max(0.25, v.mix)), -12, 12)),
    onReset: () => p.set(key, p.defaults[key]),
    onWheel: (dir) => p.set(key, clamp(v[key] + dir * 0.5, -12, 12)),
  });
  const slope = (x, a, b) => 0.485 * (hitShape(x, a, b) - hitShape(x));
  const handles = [
    handle('attack', target.attack, 'Attack', PEAK, slope(PEAK, 1, 0)),
    handle('sustain', target.sustain, 'Sustain', TAIL, slope(TAIL, 0, 1)),
  ];

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="A drum hit, with the attack and tail as they are being reshaped" draw={draw} handles={handles}>
          <Readout hot label="gain now" read={() => {
            const db = live.current.gain;
            return Math.abs(db) < 0.05 ? '0.0' : `${db > 0 ? '+' : '-'}${Math.abs(db).toFixed(1)}`;
          }} />
        </Screen>
      )}
    >
      <Group>
        <Dial size="l" label="Attack" min={-12} max={12} unit={U.db} {...p.bind(target.attack)} />
        <Dial size="l" label="Sustain" min={-12} max={12} unit={U.db} {...p.bind(target.sustain)} />
      </Group>
      <Stack>
        <Segments label="Works on" options={TARGETS} {...p.bind('frequencyTargeting')} value={target.value} />
      </Stack>
      <Group>
        <Dial label="Low split" min={50} max={1000} curve="log" unit={U.hz}
          disabled={target.value !== 1 && target.value !== 2} {...p.bind('lowCrossover')} />
        <Dial label="High split" min={2000} max={15000} curve="log" unit={U.hz}
          disabled={target.value < 2} {...p.bind('highCrossover')} />
      </Group>
      <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('mix')} /></Group>
    </Faceplate>
  );
}
