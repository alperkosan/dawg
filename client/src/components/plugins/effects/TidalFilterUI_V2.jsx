import React, { useRef } from 'react';
import { D, Dial, Fader, Faceplate, Group, Pick, Screen, Segments, Stack, Switch, U, clamp, fromPos, toDb, toPos, useNodeMessages, useSignal } from '../kit';
import { sweptHz } from '../../../../public/worklets/motion.js';
import { useSongPlugin } from './songSync';

const TOP = 30;
const BOTTOM = -48;
const LADDER = 1;
const FFT = 8192;

const TYPES = [{ value: 0, label: 'Low pass' }, { value: 0.33, label: 'Band' }, { value: 0.66, label: 'High pass' }, { value: 1, label: 'Notch' }];
const MODELS = [
  { value: 0, label: 'Clean' },
  { value: LADDER, label: 'Ladder' },
  { value: 2, label: 'Gritty' },
  { value: 3, label: 'Smooth' },
];
const SHAPES = [{ value: 0, label: 'Sine' }, { value: 1, label: 'Triangle' }, { value: 2, label: 'Square' }, { value: 3, label: 'Saw' }];
const NOTES = [
  { value: 5, label: '1 bar' }, { value: 4, label: '1/2' }, { value: 7, label: '1/4 dotted' }, { value: 3, label: '1/4' }, { value: 9, label: '1/4 triplet' },
  { value: 6, label: '1/8 dotted' }, { value: 2, label: '1/8' }, { value: 8, label: '1/8 triplet' }, { value: 1, label: '1/16' }, { value: 0, label: '1/32' },
];

const mul = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c];
const inverse = ([a, b]) => { const m = a * a + b * b || 1e-30; return [a / m, -b / m]; };
const damping = (model, r) => (model === 2 ? 1.6 - 1.56 * r : model === 3 ? 1.6 - 1.2 * r : 1 - 0.9801 * r);

/** Output level: comes down a little as the resonance grows. */
const trim = (model, r, type = 0) => {
  const calm = model === LADDER ? 1 : Math.min(1, Math.cbrt(damping(model, r)));
  return model === 0 && type >= 0.66 ? calm + (1 - calm) * Math.min(1, (type - 0.66) * 3) : calm;
};

/** Level in dB at frequency hz: the same filters as tidal-filter-processor.js, for signals below its clipping. */
function level(hz, cutoff, { filterModel, filterType: t, resonance, wet }, rate) {
  const x = Math.tan((Math.PI * Math.min(hz, rate * 0.499)) / rate) / Math.tan((Math.PI * Math.min(cutoff, rate / 2.2)) / rate);
  let h;
  if (filterModel === LADDER) {
    const k = 3.9 * resonance;
    const two = mul([1, x], [1, x]);
    const [re, im] = mul(two, two);
    h = inverse([re + k, im]).map((n) => n * (1 + k / 2));
  } else {
    const d = damping(filterModel, resonance);
    let [low, band, high] = [1, 0, 0];
    if (filterModel === 0) {
      if (t < 0.33) { band = t * 3; low = 1 - band; }
      else if (t < 0.66) { high = (t - 0.33) * 3; band = 1 - high; low = 0; }
      else { low = Math.min(1, (t - 0.66) * 3); high = 1; }
    }
    h = mul([low - high * x * x, band * x], inverse([1 - x * x, d * x]));
  }
  const g = wet * trim(filterModel, resonance, t);
  return toDb(Math.hypot(1 - wet + g * h[0], g * h[1]));
}

/** Resonance <-> level of the peak, so the handle rides on the curve. The ladder peaks at (1 + k/2) / (4 - k). */
const peakDb = (model, r) => toDb(model === LADDER ? (1 + 1.95 * r) / (4 - 3.9 * r) : trim(model, r) / damping(model, r));
const peakToResonance = (model, db) => {
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (peakDb(model, mid) < db) lo = mid; else hi = mid; }
  return hi > 0.9999 ? 1 : lo < 0.0001 ? 0 : hi;
};

export default function TidalFilterUI(props) {
  const p = useSongPlugin(props, (s) => s.lfoTempoSync === 1);
  const { v } = p;
  const signal = useSignal(p, { fftSize: FFT, smoothing: 0.8 });
  const lfoOn = v.lfoEnabled === 1;
  const sweep = useRef({ cutoff: 0, at: 0 });
  useNodeMessages(p.effectNode, (m) => {
    if (m.type === 'lfo') sweep.current = { cutoff: m.cutoff, at: performance.now() };
  });

  const draw = (ctx, w, h) => {
    const rate = signal.binHz * FFT;
    const y = (db) => D.dbY(clamp(db, BOTTOM - 6, TOP + 6), h, TOP, BOTTOM);
    const curveAt = (cutoff) => (x) => y(level(D.xFreq(x, w), cutoff, v, rate));

    if (lfoOn && v.lfoDepth > 0) { // how far the sweep reaches
      const from = D.freqX(sweptHz(v.cutoff, -v.lfoDepth, v.sweep), w);
      ctx.fillStyle = D.tone(0.08);
      ctx.fillRect(from, 0, D.freqX(sweptHz(v.cutoff, v.lfoDepth, v.sweep), w) - from, h);
    }
    D.spectrum(ctx, w, h, signal.freq(), signal.binHz, { fill: D.tone(0.3) });
    D.freqGrid(ctx, w, h);
    D.dbGrid(ctx, w, h, [24, 12, 0, -12, -24, -36], TOP, BOTTOM);

    D.curve(ctx, w, curveAt(v.cutoff), D.tone(), 3);
    const { cutoff, at } = sweep.current;
    if (lfoOn && !p.bypass && performance.now() - at < 250) {
      const live = curveAt(cutoff);
      const x = D.freqX(cutoff, w);
      D.curve(ctx, w, live, D.HIT, 2);
      ctx.fillStyle = D.HIT;
      ctx.beginPath();
      ctx.arc(x, live(x), 6, 0, 2 * Math.PI);
      ctx.fill();
    }
  };

  const handles = [{
    id: 'cutoff', label: U.hz.show(v.cutoff), text: `Resonance ${U.pct.show(v.resonance)}`,
    x: toPos(v.cutoff, D.FMIN, D.FMAX, 'log'),
    y: clamp((TOP - peakDb(v.filterModel, v.resonance)) / (TOP - BOTTOM), 0.03, 0.97),
    onDrag: ({ x, y }) => p.set({
      cutoff: fromPos(x, D.FMIN, D.FMAX, 'log'),
      resonance: peakToResonance(v.filterModel, TOP - y * (TOP - BOTTOM)),
    }),
    onReset: () => p.set({ cutoff: p.defaults.cutoff, resonance: p.defaults.resonance }),
    onWheel: (dir) => p.set('resonance', clamp(v.resonance + dir * 0.02, 0, 1)),
  }];

  const synced = v.lfoTempoSync === 1;
  const fixed = v.filterModel !== 0;
  const reach = (
    <Group>
      <Dial size="l" label="Cutoff" min={20} max={20000} curve="log" unit={U.hz} {...p.bind('cutoff')} />
      <Dial size="l" label="Resonance" min={0} max={1} unit={U.pct} {...p.bind('resonance')} />
    </Group>
  );
  const mix = <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>;

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Filter curve over the output spectrum" draw={draw} handles={handles} />}
      pages={[
        {
          id: 'filter', label: 'Filter',
          content: (
            <>
              {reach}
              <Stack>
                <Segments label={fixed ? 'Type (Clean only)' : 'Type'} options={TYPES} disabled={fixed}
                  {...p.bind('filterType')} value={fixed ? 0 : v.filterType} />
                <Fader label="Morph" min={0} max={1} unit={U.pct} length={150} disabled={fixed} {...p.bind('filterType')} value={fixed ? 0 : v.filterType} />
              </Stack>
              <Stack><Pick label="Character" options={MODELS} {...p.bind('filterModel')} /></Stack>
              <Group end>
                <Dial label="Drive" min={1} max={10} curve="log" unit={U.x} {...p.bind('drive')} />
                <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
              </Group>
            </>
          ),
        },
        {
          id: 'sweep', label: 'Sweep', on: lfoOn,
          content: (
            <>
              {reach}
              <Stack>
                <Segments label="Shape" options={SHAPES} disabled={!lfoOn} {...p.bind('lfoShape')} />
                <Switch label="Sweep the cutoff" {...p.bind('lfoEnabled')} />
              </Stack>
              <Stack>
                {synced && <Pick label="Every" options={NOTES} disabled={!lfoOn} {...p.bind('lfoNoteDivision')} />}
                <Switch label="Sync" disabled={!lfoOn} {...p.bind('lfoTempoSync')} />
              </Stack>
              <Group>
                {!synced && <Dial label="Rate" min={0.1} max={20} curve="log" unit={U.hz} disabled={!lfoOn} {...p.bind('lfoRate')} />}
                <Dial label="Depth" min={0} max={1} unit={U.pct} disabled={!lfoOn} {...p.bind('lfoDepth')} />
              </Group>
              {mix}
            </>
          ),
        },
      ]}
    />
  );
}
