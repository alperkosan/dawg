import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, Stack, Switch, U, clamp, toDb, useNodeMessages, usePlugin } from '../kit';
import { showCut, showLufs, useShortTerm } from './loudness';

const LOW = -36;
const HIGH = 12;
const pos = (db) => clamp((db - LOW) / (HIGH - LOW), 0, 1);
const at = (x) => LOW + x * (HIGH - LOW);

/** Where people deliver. Loudness in LUFS. */
const TARGETS = [
  { lufs: -23, name: 'TV', align: 'left' },
  { lufs: -16, name: 'Apple Music', align: 'right' },
  { lufs: -14, name: 'Spotify', align: 'left' },
  { lufs: -9, name: 'Club', align: 'left' },
];

function figure(ctx, str, x, y, size, color) {
  ctx.save();
  if ('fontStretch' in ctx) ctx.fontStretch = 'expanded';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${-size * 0.045}px`;
  D.text(ctx, str, x, y, { size, weight: 750, color });
  ctx.restore();
}

export default function MaximizerUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const loudness = useShortTerm();
  const m = useRef({ now: -70, shown: -70, cut: 0, shownCut: 0, out: -100, text: '–', cutText: '0.0', textAt: 0 });

  useNodeMessages(p.effectNode, (data) => {
    if (data.type !== 'meters') return;
    const s = m.current;
    loudness.add(data.lufs);
    s.now = data.lufs;
    s.cut = -toDb(1 - data.gr);
    s.out = Math.max(toDb(data.out), s.out - 1.2);
  });

  const draw = (ctx, w, h, now) => {
    const s = m.current;
    const x = (db) => pos(db) * w;
    const ceiling = x(v.ceiling);
    const [top, tall] = [h * 0.66, h * 0.17];
    s.shown += (s.now - s.shown) * 0.2;
    s.shownCut += (s.cut - s.shownCut) * (s.cut > s.shownCut ? 0.6 : 0.12);
    const average = loudness.value();
    if (now - s.textAt > 200) {
      s.textAt = now;
      s.text = showLufs(average);
      s.cutText = showCut(s.shownCut);
    }

    figure(ctx, s.text, 16, h * 0.43, h * 0.44, D.BONE);
    D.text(ctx, 'LUFS, last 3 seconds', 20, h * 0.43 + 20, { size: 12, alpha: 0.6 });
    figure(ctx, s.cutText, ceiling + 16, h * 0.43, Math.min(44, h * 0.2), D.HIT);
    D.text(ctx, 'dB reduction', ceiling + 18, h * 0.43 + 20, { size: 12, alpha: 0.6 });

    // Track, peaks, loudness, and what the ceiling pushed back
    ctx.fillStyle = D.tone(0.08);
    ctx.fillRect(0, top, w, tall);
    ctx.fillStyle = D.tone(0.26);
    ctx.fillRect(0, top, Math.min(ceiling, x(s.out)), tall);
    ctx.fillStyle = D.tone(0.85);
    ctx.fillRect(0, top, Math.min(ceiling, x(s.shown)), tall);
    if (s.shownCut > 0.05) {
      ctx.fillStyle = D.HIT;
      ctx.fillRect(ceiling, top, x(v.ceiling + s.shownCut) - ceiling, tall);
    }

    for (const db of [-30, -24, -18, -12, -6, 0]) {
      D.text(ctx, String(db), x(db), top + tall + 18, { align: 'center', size: 12, alpha: 0.5 });
    }
    for (const { lufs, name, align } of TARGETS) {
      const hitIt = Math.abs(average - lufs) <= 1;
      D.line(ctx, x(lufs), top - 20, x(lufs), top + tall, D.tone(hitIt ? 1 : 0.45), hitIt ? 3 : 1);
      D.text(ctx, name, x(lufs) + (align === 'left' ? 6 : -6), top - 9, { align, size: 12, weight: hitIt ? 700 : 500, alpha: hitIt ? 1 : 0.6 });
    }
  };

  const handles = [
    {
      id: 'ceiling', label: 'Ceiling', text: U.db.show(v.ceiling), shape: 'line', axis: 'x', x: pos(v.ceiling), y: 0,
      onDrag: ({ x }) => p.set('ceiling', clamp(at(x), -6, 0)),
      onReset: () => p.set('ceiling', p.defaults.ceiling),
      onWheel: (dir) => p.set('ceiling', clamp(v.ceiling + dir * 0.1, -6, 0)),
    },
    { // sits where a 0 dB peak ends up before the ceiling pushes it back
      id: 'drive', label: 'Drive', text: U.db.show(v.inputGain), axis: 'x', x: pos(v.inputGain), y: 0.745,
      onDrag: ({ x }) => p.set('inputGain', clamp(at(x), -12, 12)),
      onReset: () => p.set('inputGain', p.defaults.inputGain),
      onWheel: (dir) => p.set('inputGain', clamp(v.inputGain + dir * 0.1, -12, 12)),
    },
  ];

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Loudness on a scale with delivery targets, and the gain reduction past the ceiling" draw={draw} handles={handles} />}
    >
      <Group>
        <Dial size="l" label="Drive" min={-12} max={12} unit={U.db} {...p.bind('inputGain')} />
        <Dial size="l" label="Ceiling" min={-6} max={0} unit={U.db} {...p.bind('ceiling')} />
      </Group>
      <Group>
        <Dial label="Saturation" min={0} max={1} unit={U.pct} {...p.bind('saturation')} />
        <Dial label="Release" min={0.01} max={1} curve="log" unit={U.sec} {...p.bind('release')} />
        <Dial label="Lookahead" min={0} max={10} unit={U.ms} {...p.bind('lookahead')} />
      </Group>
      <Stack>
        <Switch label="True peak" title="Also catch peaks between samples" {...p.bind('truePeak')} />
      </Stack>
      <Group end>
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </Faceplate>
  );
}
