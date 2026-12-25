import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Readout, Screen, Segments, Stack, Switch, U, clamp, usePlugin, useSignal } from '../kit';

const METHODS = [
  { value: 1, label: 'Smooth', title: 'For vocals, chords and bass. 85 ms at 48 kHz' },
  { value: 2, label: 'Punchy', title: 'Shorter frames for drums. 43 ms at 48 kHz' },
  { value: 0, label: 'Fast', title: '21 ms for live playing. Not for drums. No formant control' },
];
const CENTS = { show: (v) => `${v > 0.5 ? '+' : ''}${Math.round(v)} ct`, read: U.semi.read };

const RANGE = 24;
const EDGE = 0.8; // slots left free at either side
const SLOTS = RANGE * 2 + 1 + EDGE * 2;
const toX = (semi) => (semi + RANGE + 0.5 + EDGE) / SLOTS;
const toSemi = (x) => clamp(x * SLOTS - RANGE - 0.5 - EDGE, -RANGE, RANGE);
const BLACK = [1, 3, 6, 8, 10];
const KEYS = 0.58; // top of the keyboard, share of the screen height
const LIFT = 0.07; // how far the chosen key stands out

const INTERVALS = ['', 'minor second', 'major second', 'minor third', 'major third', 'fourth', 'tritone', 'fifth', 'minor sixth', 'major sixth', 'minor seventh', 'major seventh'];
const nameOf = (pitch, cents) => {
  const n = Math.abs(Math.round(pitch));
  const fine = Math.round(cents) ? `, ${CENTS.show(cents)}` : '';
  if (!n) return fine ? `detuned${fine}` : 'original pitch';
  const octaves = Math.floor(n / 12);
  const parts = [octaves && (octaves > 1 ? 'two octaves' : 'octave'), INTERVALS[n % 12]].filter(Boolean);
  return `${parts.join(' and ')} ${pitch > 0 ? 'up' : 'down'}${fine}`;
};

export default function PitchShifterUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p);
  const level = useRef(0);

  const total = v.pitch + v.fineTune / 100;
  const canMoveFormants = v.pitchAlgorithm !== 0;
  const kept = canMoveFormants && v.formantPreservation > 0.5;
  // Formants ride along with the pitch unless they are kept in place
  const carried = kept ? 0 : total;
  const formant = clamp(carried + (canMoveFormants ? v.formantShift : 0), -RANGE, RANGE);

  const draw = (ctx, w, h) => {
    const heard = clamp(signal.peak() * 1.5, 0, 1);
    level.current = Math.max(heard, level.current * 0.9);
    const live = level.current;
    const top = h * KEYS;
    const foot = h - 24;
    const slot = w / SLOTS;
    const chosen = Math.round(total);

    for (let s = -RANGE; s <= RANGE; s++) {
      const note = ((s % 12) + 12) % 12;
      const black = BLACK.includes(note);
      const x = (s + RANGE + EDGE) * slot + 1;
      const bottom = black ? top + (foot - top) * 0.6 : foot;
      ctx.fillStyle = D.tone(s === 0 ? 0.55 : note === 0 ? 0.4 : black ? 0.09 : 0.2);
      ctx.fillRect(x, top, slot - 2, bottom - top);
      if (s === chosen) {
        ctx.fillStyle = D.tone();
        ctx.fillRect(x, top - h * LIFT, slot - 2, bottom - top + h * LIFT);
      }
      if (note === 0) {
        D.text(ctx, s > 0 ? `+${s}` : String(s), x + slot / 2 - 1, h - 8, {
          align: 'center', size: 12, weight: 600, alpha: s === chosen ? 1 : 0.6,
        });
      }
    }

    // Vocal tract: three formants, drawn where they land
    const cx = toX(formant) * w;
    const base = top - h * LIFT - 8;
    const hump = (x) => {
      const u = (x - cx) / (slot * 3.2);
      return Math.exp(-u * u * 1.6) + 0.55 * Math.exp(-((u - 2) ** 2) * 2.6) + 0.42 * Math.exp(-((u + 1.7) ** 2) * 3);
    };
    D.curve(ctx, w, (x) => base - hump(x) * h * (0.2 + 0.05 * live), D.tone(canMoveFormants ? 0.6 : 0.25), 1.5);

    const atLeft = formant > 6; // keep the word clear of the curve
    D.text(ctx, canMoveFormants ? 'Formants' : 'Fast is not for drums', atLeft ? 12 : w - 12, base - 7, { align: atLeft ? 'left' : 'right', alpha: canMoveFormants ? 0.55 : 0.9, size: 12 });

    // Red: the sound being carried from its own key to the new one
    const x0 = toX(0) * w;
    const x1 = toX(total) * w;
    const y = top - h * LIFT;
    if (Math.abs(x1 - x0) > 1 && live * v.wet > 0.01) {
      ctx.strokeStyle = D.HIT;
      ctx.lineCap = 'butt';
      ctx.lineWidth = 1 + 9 * live * v.wet;
      ctx.beginPath();
      ctx.moveTo(x0, top);
      ctx.bezierCurveTo(x0, y - h * 0.22, x1, y - h * 0.22, x1, y);
      ctx.stroke();
    }
    ctx.fillStyle = D.tone();
    ctx.beginPath();
    ctx.arc(x1, y, 15, 0, 7);
    ctx.fill();
  };

  const setTotal = (semi, fine) => {
    const pitch = Math.round(semi);
    p.set({ pitch, fineTune: fine ? Math.round((semi - pitch) * 100) : 0 });
  };
  const handles = [
    {
      id: 'pitch', label: 'Pitch', axis: 'x', x: toX(clamp(total, -RANGE, RANGE)), y: KEYS - LIFT,
      text: `${U.semi.show(v.pitch)}${v.fineTune ? ` ${CENTS.show(v.fineTune)}` : ''}`,
      onDrag: ({ x }, e) => {
        if (e.type === 'keydown') {
          const dir = x > toX(total) ? 1 : -1;
          if (e.shiftKey) p.set('fineTune', clamp(v.fineTune + dir, -100, 100));
          else p.set('pitch', clamp(Math.round(v.pitch) + dir, -RANGE, RANGE));
        } else setTotal(toSemi(x), e.shiftKey);
      },
      onReset: () => p.set({ pitch: 0, fineTune: 0 }),
      onWheel: (dir, e) => (e.shiftKey ? p.set('fineTune', clamp(v.fineTune + dir, -100, 100)) : p.set('pitch', clamp(Math.round(v.pitch) + dir, -RANGE, RANGE))),
    },
    canMoveFormants && {
      id: 'formant', label: 'Formant', text: U.semi.show(v.formantShift), axis: 'x',
      x: toX(formant), y: KEYS - LIFT - 0.23,
      onDrag: ({ x }, e) => {
        const next = e.type === 'keydown' ? v.formantShift + (x > toX(formant) ? 1 : -1) : toSemi(x) - carried;
        p.set('formantShift', clamp(e.shiftKey ? next : Math.round(next), -RANGE, RANGE));
      },
      onReset: () => p.set('formantShift', 0),
      onWheel: (dir) => p.set('formantShift', clamp(Math.round(v.formantShift) + dir, -RANGE, RANGE)),
    },
  ].filter(Boolean);

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="Semitone ladder with the pitch and formant shift" draw={draw} handles={handles}>
          <Readout align={formant < -10 ? 'right' : 'left'} label={nameOf(v.pitch, v.fineTune)} read={() => U.semi.show(v.pitch)} />
        </Screen>
      )}
    >
      <Group>
        <Dial size="l" label="Pitch" min={-24} max={24} step={1} unit={U.semi} {...p.bind('pitch')} />
        <Dial label="Fine" min={-100} max={100} unit={CENTS} {...p.bind('fineTune')} />
      </Group>
      <Group>
        <Dial label="Formant" min={-24} max={24} step={1} unit={U.semi} disabled={!canMoveFormants} {...p.bind('formantShift')} />
      </Group>
      <Stack>
        <Switch label="Keep formants in place" title="The voice keeps its character when the pitch moves" disabled={!canMoveFormants} {...p.bind('formantPreservation')} />
        <Segments label="Method" options={v.timing ? METHODS : METHODS.map(({ value, label }) => ({ value, label }))} {...p.bind('pitchAlgorithm')} />
      </Stack>
      <Group end>
        <Dial label="Output" min={-24} max={24} unit={U.db} {...p.bind('outputGain')} />
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </Faceplate>
  );
}
