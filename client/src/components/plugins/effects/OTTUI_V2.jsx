import React, { useRef, useState } from 'react';
import { D, Dial, Faceplate, Group, Screen, U, clamp, fromPos, toDb, toPos, useNodeMessages, usePlugin } from '../kit';

const TOP = 6;
const FLOOR = -60;
const STRIP = 44; // names and live figures under the blocks
const TARGET = -18; // every band is pulled towards this level (fixed in the processor)
const LIFT = 12; // most the processor will push up

const BANDS = [
  { id: 'low', name: 'Low' },
  { id: 'mid', name: 'Mid' },
  { id: 'high', name: 'High' },
];

// Time drives attack and release together; the release is the part you hear
const TIME = {
  show: (v) => U.ms.show(10 + v * 500),
  read: (text) => (U.ms.read(text) - 10) / 500,
};

const pos = (hz) => toPos(hz, D.FMIN, D.FMAX, 'log');
const hz = (x) => fromPos(x, D.FMIN, D.FMAX, 'log');

/** Where an input level settles in a band, before the band's own gain. */
const settle = (level, up, down, depth) => {
  const under = TARGET - level;
  return level + Math.min(LIFT, under * (1 - 1 / (under > 0 ? up : down)) * depth);
};

export default function OTTUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const meter = useRef({ low: { level: -100, gain: 0 }, mid: { level: -100, gain: 0 }, high: { level: -100, gain: 0 } });
  const [height, setHeight] = useState(240); // of the screen; changes only when the window is resized

  useNodeMessages(p.effectNode, (m) => {
    if (m.type !== 'metering') return;
    for (const { id } of BANDS) {
      const s = meter.current[id];
      s.level += (m.bands[id].level - s.level) * 0.5;
      s.gain += (m.bands[id].gain - s.gain) * 0.5;
    }
  });

  const edges = [0, pos(v.lowCrossover), pos(v.highCrossover), 1];

  const draw = (ctx, w, h) => {
    if (h !== height) setHeight(h);
    const bottom = h - STRIP;
    const y = (db) => clamp(D.dbY(db, bottom, TOP, FLOOR), 0, bottom);

    BANDS.forEach(({ id, name }, i) => {
      const left = edges[i] * w + (i ? 6 : 0);
      const right = edges[i + 1] * w - (i < 2 ? 6 : 0);
      const width = right - left;
      const trim = v[`${id}Gain`];
      const { level, gain } = meter.current[id];

      // The window every sound in this band is squeezed into; Depth closes it
      const ceiling = y(settle(0, v[`${id}UpRatio`], v[`${id}DownRatio`], v.depth) + trim);
      const floor = y(settle(FLOOR, v[`${id}UpRatio`], v[`${id}DownRatio`], v.depth) + trim);
      ctx.fillStyle = D.tone(0.13);
      ctx.fillRect(left, ceiling, width, floor - ceiling);

      // Live level, and how far it is pushed right now
      const push = toDb(10 ** (gain / 20) * v.wet + 1 - v.wet);
      const heard = level > FLOOR;
      const from = y(level + trim);
      const to = y(level + push + trim);
      const inset = Math.min(22, width * 0.12);
      ctx.fillStyle = D.tone(0.78);
      ctx.fillRect(left + inset, Math.max(from, to), width - inset * 2, bottom - Math.max(from, to));
      if (heard) {
        ctx.fillStyle = D.HIT;
        ctx.fillRect(left + inset, Math.min(from, to), width - inset * 2, Math.abs(from - to));
        ctx.fillStyle = D.BONE;
        ctx.fillRect(left + inset, to - 1, width - inset * 2, 3);
      }

      D.line(ctx, left, y(TARGET + trim), right, y(TARGET + trim), D.BONE, 2);

      D.text(ctx, name, left + 14, h - 16, { alpha: 0.9, size: 14, weight: 600 });
      if (heard) {
        const shown = Math.abs(push) < 0.05 ? '0.0' : `${push > 0 ? '+' : '-'}${Math.abs(push).toFixed(1)}`;
        D.text(ctx, shown, right - 14, h - 14, { align: 'right', size: 22, weight: 700, color: D.HIT });
      }
    });
    D.line(ctx, 0, bottom, w, bottom, D.tone(0.18));
  };

  const share = (height - STRIP) / height; // part of the screen used by the level scale
  const handles = [
    ...BANDS.map(({ id, name }, i) => ({
      id, label: `${name} gain`, text: U.db.show(v[`${id}Gain`]), axis: 'y',
      x: (edges[i] + edges[i + 1]) / 2,
      y: ((TOP - TARGET - v[`${id}Gain`]) / (TOP - FLOOR)) * share,
      onDrag: ({ y }) => p.set(`${id}Gain`, clamp(TOP - TARGET - (y / share) * (TOP - FLOOR), -24, 24)),
      onReset: () => p.set(`${id}Gain`, p.defaults[`${id}Gain`]),
      onWheel: (dir) => p.set(`${id}Gain`, clamp(v[`${id}Gain`] + dir * 0.5, -24, 24)),
    })),
    {
      id: 'lowCrossover', label: 'Low to mid', text: U.hz.show(v.lowCrossover), shape: 'line', axis: 'x', x: edges[1], y: 0,
      onDrag: ({ x }) => p.set('lowCrossover', clamp(hz(x), 80, Math.min(800, v.highCrossover / 3))),
      onReset: () => p.set('lowCrossover', Math.min(p.defaults.lowCrossover, v.highCrossover / 3)),
    },
    {
      id: 'highCrossover', label: 'Mid to high', text: U.hz.show(v.highCrossover), shape: 'line', axis: 'x', x: edges[2], y: 0,
      onDrag: ({ x }) => p.set('highCrossover', clamp(hz(x), Math.max(1000, v.lowCrossover * 3), 8000)),
      onReset: () => p.set('highCrossover', Math.max(p.defaults.highCrossover, v.lowCrossover * 3)),
    },
  ];

  const weapon = (
    <Group>
      <div style={{ zoom: 1.2 }}>
        <Dial size="l" label="Depth" min={0} max={1} unit={U.pct} {...p.bind('depth')} />
      </div>
      <Dial size="l" label="Time" min={0} max={1} unit={TIME} {...p.bind('time')} />
    </Group>
  );
  const mix = <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>;

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Level of the low, mid and high band, and how far each is pushed up or down" draw={draw} handles={handles} />}
      pages={[
        {
          id: 'main', label: 'Bands',
          content: (
            <>
              {weapon}
              <Group label="Band gain">
                {BANDS.map(({ id, name }) => (
                  <Dial key={id} label={name} min={-24} max={24} unit={U.db} {...p.bind(`${id}Gain`)} />
                ))}
              </Group>
              {mix}
            </>
          ),
        },
        {
          id: 'ratios', label: 'Ratios',
          content: (
            <>
              {weapon}
              {[['UpRatio', 'Lift quiet parts'], ['DownRatio', 'Hold loud parts']].map(([key, label]) => (
                <Group key={key} label={label}>
                  {BANDS.map(({ id, name }) => (
                    <Dial key={id} size="s" label={name} min={1} max={20} curve="log" unit={U.ratio} {...p.bind(id + key)} />
                  ))}
                </Group>
              ))}
              {mix}
            </>
          ),
        },
      ]}
    />
  );
}
