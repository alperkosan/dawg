import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EQCalculations } from '@/lib/audio/EQCalculations';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { D, Dial, Faceplate, Group, Pick, Readout, Screen, Stack, Switch, U, clamp, fromPos, toDb, toPos, useNodeMessages, usePlugin, useSignal } from '../kit';

const TYPES = [
  { value: 'highpass', label: 'Low cut' },
  { value: 'lowshelf', label: 'Low shelf' },
  { value: 'peaking', label: 'Bell' },
  { value: 'highshelf', label: 'High shelf' },
  { value: 'lowpass', label: 'High cut' },
  { value: 'notch', label: 'Notch' },
];
const DYNAMICS = { dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 };
const MAX_BANDS = 20;
const Q = { min: 0.1, max: 18 };
const FFT = 8192;

const hasGain = (band) => ['peaking', 'lowshelf', 'highshelf'].includes(band.type);
const isCut = (band) => ['highpass', 'lowpass'].includes(band.type);
const defaultQ = (type) => (type === 'peaking' || type === 'notch' ? 1 : 0.71);

/** Vertical scale: small moves around 0 dB get more room, and +-24 dB still fits. */
const EDGE = Math.asinh(27 / 8);
const dbToY = (db) => 0.5 - Math.asinh(db / 8) / EDGE / 2;
const yToDb = (y) => Math.sinh((0.5 - y) * 2 * EDGE) * 8;

/** Decibels at each frequency for the whole EQ, dry signal included. `reduction` is dB taken off per band id. */
export function response(bands, points, sampleRate, wet, reduction = {}) {
  const filters = bands
    .filter((b) => b.active && (!hasGain(b) || Math.abs(b.gain) >= 0.005 || reduction[b.id]))
    .map((b) => EQCalculations.calculateBiquadCoefficients(b.type, b.frequency, b.gain, b.q, sampleRate,
      b.dynamicEnabled ? reduction[b.id] : 0));
  return points.map(({ c1, s1, c2, s2 }) => {
    let re = 1;
    let im = 0;
    for (const { b0, b1, b2, a1, a2 } of filters) {
      const nr = b0 + b1 * c1 + b2 * c2;
      const ni = -b1 * s1 - b2 * s2;
      const dr = 1 + a1 * c1 + a2 * c2;
      const di = -a1 * s1 - a2 * s2;
      const m = dr * dr + di * di;
      const hr = (nr * dr + ni * di) / m;
      const hi = (ni * dr - nr * di) / m;
      [re, im] = [re * hr - im * hi, re * hi + im * hr];
    }
    return toDb(Math.hypot(1 - wet + wet * re, wet * im));
  });
}

const buttonStyle = { height: 28, padding: '0 11px', borderRadius: 5, background: 'var(--soft)', fontWeight: 600, whiteSpace: 'nowrap' };

export default function MultiBandEQUI(props) {
  const p = usePlugin(props);
  const { v, set, effectNode, effect } = p;
  const signal = useSignal(p, { fftSize: FFT, smoothing: 0.82 });
  const bands = useMemo(() => (v.bands || []).map((b) => ({ ...DYNAMICS, ...b })), [v.bands]);
  const latest = useRef(bands);
  latest.current = bands;

  const [selectedId, select] = useState(null);
  const band = bands.find((b) => b.id === selectedId) || bands.find(hasGain) || bands[0];
  const change = useCallback((id, values) => {
    latest.current = latest.current.map((b) => (b.id === id ? { ...b, ...values } : b));
    set('bands', latest.current);
  }, [set]);
  const add = useCallback((frequency = 1000, gain = 0) => {
    if (latest.current.length >= MAX_BANDS) return;
    const id = `band-${Date.now()}`;
    latest.current = [...latest.current, { ...DYNAMICS, id, type: 'peaking', frequency, gain: clamp(gain, -24, 24), q: 1, active: true }];
    set('bands', latest.current);
    select(id);
  }, [set]);
  const remove = useCallback((id) => {
    const i = latest.current.findIndex((b) => b.id === id);
    if (i < 0) return;
    latest.current = latest.current.filter((b) => b.id !== id);
    set('bands', latest.current);
    select((latest.current[i] || latest.current[i - 1])?.id ?? null);
  }, [set]);

  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'updateBands', bands: v.bands || [] });
  }, [effectNode, v.bands]);

  const reduction = useRef({});
  useNodeMessages(effectNode, (m) => { if (m.type === 'dynamics') reduction.current = m.reduction; });

  // What the kit's Screen has no props for: click to select, double-click to add, delete with the keyboard
  const inside = useRef(null);
  const actions = useRef({});
  actions.current = { remove: () => band && remove(band.id), undo: p.undo, redo: p.redo };
  useEffect(() => {
    const screen = inside.current.parentElement;
    const plate = screen.closest('.fp');
    const pick = (e) => {
      const handle = e.target.closest('.fp-handle');
      if (!handle) return;
      if (e.type === 'pointerdown') {
        document.activeElement?.blur(); // a value being typed belongs to the band that was selected
        handle.focus({ preventScroll: true });
      }
      select(latest.current[[...screen.querySelectorAll('.fp-handle')].indexOf(handle)]?.id);
    };
    const doubleClick = (e) => {
      if (e.target.closest('.fp-handle')) return;
      const r = screen.getBoundingClientRect();
      add(D.xFreq(e.clientX - r.left, r.width), yToDb((e.clientY - r.top) / r.height));
    };
    // The arrangement takes Delete and undo before any window sees them, so claim them for keys pressed in here
    const onKeyDown = (e) => {
      if (!plate.contains(e.target) || /INPUT|SELECT/.test(e.target.tagName)) return false;
      const undo = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z';
      if (undo) actions.current[e.shiftKey ? 'redo' : 'undo']();
      else if (e.key === 'Delete' || e.key === 'Backspace') { actions.current.remove(); plate.focus({ preventScroll: true }); }
      else return false;
      e.preventDefault();
      e.stopPropagation();
      return true;
    };
    const context = `EQ_${effect.id}`;
    ShortcutManager.registerContext(context, SHORTCUT_PRIORITY.SYSTEM, { onKeyDown });
    screen.addEventListener('pointerdown', pick, true);
    screen.addEventListener('focusin', pick);
    screen.addEventListener('dblclick', doubleClick);
    plate.addEventListener('keydown', onKeyDown);
    return () => {
      ShortcutManager.unregisterContext(context);
      screen.removeEventListener('pointerdown', pick, true);
      screen.removeEventListener('focusin', pick);
      screen.removeEventListener('dblclick', doubleClick);
      plate.removeEventListener('keydown', onKeyDown);
    };
  }, [add, effect.id]);
  useEffect(() => {
    inside.current.parentElement.querySelectorAll('.fp-handle').forEach((el, i) => {
      el.style.background = bands[i]?.id === band?.id ? 'var(--bone)' : '';
      el.style.opacity = bands[i]?.active ? '' : 0.45;
    });
  });

  const cache = useRef({});
  const draw = (ctx, w, h) => {
    D.spectrum(ctx, w, h, signal.freq(), signal.binHz, { fill: D.tone(0.2) });
    D.freqGrid(ctx, w, h);
    const y = (db) => clamp(dbToY(db), -0.1, 1.1) * h;
    for (const db of [24, 12, 6, 0, -6, -12, -24]) {
      D.line(ctx, 0, y(db), w, y(db), D.tone(db ? 0.09 : 0.28));
      D.text(ctx, db > 0 ? `+${db}` : String(db), 8, y(db) + (db === 24 ? 13 : -4), { alpha: 0.4 });
    }

    const rate = effectNode?.context?.sampleRate ?? AudioEngineGlobal.get()?.audioContext?.sampleRate ?? signal.binHz * FFT;
    let c = cache.current;
    if (c.w !== w || c.rate !== rate || c.bands !== bands || c.wet !== v.wet || c.band !== band) {
      const points = c.w === w && c.rate === rate ? c.points : Array.from({ length: Math.ceil(w / 2) + 1 }, (_, i) => {
        const a = (2 * Math.PI * Math.min(D.xFreq(i * 2, w), rate / 2)) / rate;
        return { c1: Math.cos(a), s1: Math.sin(a), c2: Math.cos(2 * a), s2: Math.sin(2 * a) };
      });
      c = {
        w, rate, bands, band, wet: v.wet, points,
        curve: response(bands, points, rate, v.wet),
        own: band?.active ? response([band], points, rate, 1) : null,
      };
      cache.current = c;
    }
    const area = (from, to, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      from.forEach((db, i) => ctx.lineTo(i * 2, y(db)));
      for (let i = to.length - 1; i >= 0; i--) ctx.lineTo(i * 2, y(to[i]));
      ctx.fill();
    };

    if (c.own) area(c.own, c.own.map(() => 0), D.tone(0.16));
    if (bands.some((b) => b.active && b.dynamicEnabled && reduction.current[b.id] > 0.1)) {
      area(c.curve, response(bands, c.points, rate, v.wet, reduction.current), D.HIT);
    }
    D.curve(ctx, w, (x) => y(c.curve[Math.round(x / 2)]), D.tone(), 3);
    if (!bands.length) D.text(ctx, 'Double-click to add a band', w / 2, h / 2 - 14, { align: 'center', size: 14, alpha: 0.8 });
  };

  const handles = bands.map((b) => ({
    id: b.id,
    label: TYPES.find((t) => t.value === b.type)?.label,
    text: `${U.hz.show(b.frequency)}  ${hasGain(b) ? U.db.show(b.gain) : `Q ${U.num.show(b.q)}`}`,
    axis: b.type === 'notch' ? 'x' : undefined,
    x: toPos(b.frequency, D.FMIN, D.FMAX, 'log'),
    // A cut passes its own frequency at a level of exactly Q, so its handle moves Q and stays on the curve
    y: dbToY(hasGain(b) ? b.gain : isCut(b) ? toDb(b.q) : 0),
    onDrag: ({ x, y }) => change(b.id, {
      frequency: fromPos(x, D.FMIN, D.FMAX, 'log'),
      ...(hasGain(b) && { gain: clamp(yToDb(y), -24, 24) }),
      ...(isCut(b) && { q: clamp(10 ** (yToDb(y) / 20), Q.min, Q.max) }),
    }),
    onReset: () => change(b.id, hasGain(b) ? { gain: 0 } : { q: defaultQ(b.type) }),
    onWheel: (dir, e) => {
      const now = latest.current.find((x) => x.id === b.id);
      select(b.id);
      change(b.id, { q: clamp(now.q * Math.exp(dir * Math.min(0.12, Math.abs(e.deltaY) * 0.003)), Q.min, Q.max) });
    },
  }));

  const bind = (key, defaultValue) => ({ value: band?.[key], defaultValue, disabled: !band, onChange: (x) => change(band.id, { [key]: x }), automate: band && p.place(`bands.${band.id}.${key}`) });
  const dynamic = Boolean(band && hasGain(band) && band.dynamicEnabled);
  const end = (
    <Group end>
      <Dial label="Output" min={0} max={2} unit={U.gainDb} {...p.bind('output')} />
      <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
    </Group>
  );

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="Equaliser curve over the output spectrum" draw={draw} handles={handles}>
          <span ref={inside} hidden />
          {dynamic && band.active && (
            <Readout hot label="ducking now" read={() => {
              const cut = reduction.current[band.id] || 0;
              return cut < 0.05 ? '0.0' : `-${cut.toFixed(1)}`;
            }} />
          )}
        </Screen>
      )}
      pages={[
        {
          id: 'band', label: 'Band',
          content: (
            <React.Fragment key={band?.id}>
              <Group>
                <Dial size="l" label="Frequency" min={20} max={20000} curve="log" unit={U.hz} {...bind('frequency', 1000)} />
                <Dial size="l" label="Gain" min={-24} max={24} unit={U.db} {...bind('gain', 0)} disabled={!band || !hasGain(band)} />
                <Dial label="Q" min={Q.min} max={Q.max} curve="log" unit={U.num} {...bind('q', defaultQ(band?.type))} />
              </Group>
              <Stack>
                <Pick label="Type" options={TYPES} {...bind('type')} />
                <Switch label="Band on" on={true} off={false} {...bind('active')} />
              </Stack>
              <Stack>
                <button type="button" style={buttonStyle} disabled={bands.length >= MAX_BANDS} title="Or double-click the screen" onClick={() => add()}>Add band</button>
                <button type="button" style={buttonStyle} disabled={!band} title="Or press Delete" onClick={() => remove(band.id)}>Remove</button>
              </Stack>
              {end}
            </React.Fragment>
          ),
        },
        {
          id: 'dynamics', label: 'Dynamics', on: dynamic,
          content: (
            <React.Fragment key={band?.id}>
              <Stack>
                <Switch label="Duck when loud" on={true} off={false} {...bind('dynamicEnabled')} disabled={!band || !hasGain(band)}
                  title={band && !hasGain(band) ? 'For bells and shelves' : 'Turns this band down while its range is loud'} />
              </Stack>
              <Group>
                <Dial size="l" label="Threshold" min={-60} max={0} unit={U.db} {...bind('threshold', -12)} disabled={!dynamic} />
                <Dial size="l" label="Ratio" min={1} max={20} curve="log" unit={U.ratio} {...bind('ratio', 2)} disabled={!dynamic} />
              </Group>
              <Group>
                <Dial label="Attack" min={0.1} max={100} curve="log" unit={U.ms} {...bind('attack', 10)} disabled={!dynamic} />
                <Dial label="Release" min={1} max={500} curve="log" unit={U.ms} {...bind('release', 100)} disabled={!dynamic} />
              </Group>
              {end}
            </React.Fragment>
          ),
        },
      ]}
    />
  );
}
