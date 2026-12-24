import { fetchSound } from '@/lib/audio/fetchSound';
import React, { useEffect, useMemo, useState } from 'react';
import { D, Dial, Group, Pick, Screen, Stack, Switch, U, clamp } from '@/components/plugins/kit';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useLocale } from '@/store/useLocaleStore';

const pan = { show: (x) => (Math.abs(x) < 0.01 ? 'C' : `${x < 0 ? 'L' : 'R'}${Math.round(Math.abs(x) * 100)}`), read: (t) => (/l/i.test(t) ? -1 : 1) * Math.abs(U.num.read(t)) / 100 };
const semitones = { show: (x) => `${x > 0 ? '+' : ''}${x.toFixed(Math.abs(x % 1) > 0.05 ? 1 : 0)} st`, read: U.semi.read };

/** The audio behind the instrument: the one already playing, else read from its file. */
function useBuffer(instrument) {
  const [buffer, setBuffer] = useState(null);
  const url = instrument.url;
  useEffect(() => {
    const engine = AudioEngineGlobal.get();
    const running = engine?.instruments?.get(instrument.id)?.sampleBuffer;
    if (running?.getChannelData) {
      setBuffer(running);
      return undefined;
    }
    if (!url || !engine?.audioContext) return undefined;
    let gone = false;
    fetchSound(url).then((r) => r.arrayBuffer()).then((b) => engine.audioContext.decodeAudioData(b))
      .then((b) => !gone && setBuffer(b)).catch((e) => console.warn('Sample could not be read:', e));
    return () => { gone = true; };
  }, [instrument.id, url]);
  return buffer;
}

function usePeaks(buffer, count = 480) {
  return useMemo(() => {
    if (!buffer) return null;
    const data = buffer.getChannelData(0);
    const size = data.length / count;
    const peaks = Array.from({ length: count }, (_, i) => {
      let max = 0;
      for (let j = Math.floor(i * size); j < (i + 1) * size; j++) max = Math.max(max, Math.abs(data[j] || 0));
      return max;
    });
    return { peaks, top: Math.max(1e-4, ...peaks) };
  }, [buffer, count]);
}

export function SampleScreen({ p, instrument }) {
  const { peaks, top } = usePeaks(useBuffer(instrument)) || {};
  const { sampleStart: from, sampleEnd: to, reverse } = p.v;
  const draw = (ctx, w, h) => {
    const mid = h / 2;
    D.line(ctx, 0, mid, w, mid);
    if (!peaks) return;
    const step = (w * (1 - 2 * EDGE)) / peaks.length;
    peaks.forEach((_, i) => {
      const x = i / peaks.length;
      const size = Math.max(1, (peaks[reverse ? peaks.length - 1 - i : i] / top) * h * 0.42);
      ctx.fillStyle = D.tone(x >= from && x <= to ? 0.9 : 0.22);
      ctx.fillRect(w * EDGE + i * step, mid - size, Math.max(1, step - 0.8), size * 2);
    });
  };
  const handles = [
    { id: 'from', shape: 'line', axis: 'x', label: 'Start', x: place(from), y: 0.5, onDrag: ({ x }) => p.set('sampleStart', clamp(read(x), 0, to - 0.01)), onReset: () => p.set('sampleStart', 0) },
    { id: 'to', shape: 'line', axis: 'x', label: 'End', x: place(to), y: 0.5, onDrag: ({ x }) => p.set('sampleEnd', clamp(read(x), from + 0.01, 1)), onReset: () => p.set('sampleEnd', 1) },
  ];
  return <Screen label="Waveform with the part that plays" draw={draw} handles={handles} />;
}

// Room at both ends, so the start and end lines can be grabbed without touching the window's edge
const EDGE = 0.018;
const place = (x) => EDGE + x * (1 - 2 * EDGE);
const read = (x) => (x - EDGE) / (1 - 2 * EDGE);

const FILTERS = [{ value: 'lowpass', label: 'Low pass' }, { value: 'bandpass', label: 'Band pass' }, { value: 'highpass', label: 'High pass' }, { value: 'notch', label: 'Notch' }];

function Envelope({ p }) {
  // Touching a time is asking for the envelope
  const at = (key) => ({ ...p.bind(key), onChange: (x) => p.set({ [key]: x, envelopeEnabled: true }) });
  return (
    <Group label={<Switch label="Envelope" on={true} off={false} {...p.bind('envelopeEnabled')} />}>
      <Dial size="s" label="Attack" min={0} max={2000} unit={U.ms} {...at('attack')} />
      <Dial size="s" label="Decay" min={0} max={3000} unit={U.ms} {...at('decay')} />
      <Dial size="s" label="Sustain" min={0} max={100} unit={U.pct100} {...at('sustain')} />
      <Dial size="s" label="Release" min={5} max={4000} curve="log" unit={U.ms} {...at('release')} />
    </Group>
  );
}

export function SampleDeck({ p }) {
  return (
    <>
      <Group>
        <Dial size="l" label="Pitch" min={-24} max={24} step={0.1} unit={semitones} {...p.bind('pitch')} />
        <Dial label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial label="Pan" min={-1} max={1} unit={pan} {...p.bind('pan')} />
        <Stack>
          <Switch label="Reverse" on={true} off={false} {...p.bind('reverse')} />
          <Switch label="Loop" on={true} off={false} {...p.bind('loop')} />
          <Switch label="Cut itself" on={true} off={false} {...p.bind('cutItself')} />
        </Stack>
      </Group>
      <Envelope p={p} />
      <Group label="Filter">
        <Pick label="Type" options={FILTERS} {...p.bind('filterType')} />
        <Dial size="s" label="Cutoff" min={20} max={20000} curve="log" unit={U.hz} {...p.bind('filterCutoff')} />
        <Dial size="s" label="Resonance" min={0.1} max={20} unit={U.num} {...p.bind('filterResonance')} />
      </Group>
    </>
  );
}

const CURVES = { linear: (x) => x, exponential: (x) => x ** 2, logarithmic: (x) => Math.log1p(x * 9) / Math.log(10), 's-curve': (x) => x * x * (3 - 2 * x) };
const LOW = 21;
const HIGH = 108;

/** Which recording plays on which keys, and how the touch is read. */
export function KeymapScreen({ p, instrument }) {
  const zones = useMemo(() => {
    const notes = (instrument.multiSamples || []).map((s) => s.midiNote ?? s.baseNote).filter(Number.isFinite).sort((a, b) => a - b);
    return notes.map((note, i) => ({
      note,
      from: i ? (notes[i - 1] + note) / 2 : LOW,
      to: i < notes.length - 1 ? (note + notes[i + 1]) / 2 : HIGH + 1,
    }));
  }, [instrument.multiSamples]);
  const draw = (ctx, w, h) => {
    const wide = w * 0.7;
    const x = (n) => 16 + ((n - LOW) / (HIGH + 1 - LOW)) * (wide - 32);
    zones.forEach((z) => {
      ctx.fillStyle = D.tone(0.16);
      ctx.fillRect(x(z.from) + 1, h * 0.14, x(z.to) - x(z.from) - 2, h * 0.68);
      ctx.fillStyle = D.tone();
      ctx.fillRect(x(z.note), h * 0.14, Math.max(2, x(1) - x(0)), h * 0.68);
    });
    for (let n = 24; n <= HIGH; n += 12) D.text(ctx, `C${n / 12 - 1}`, x(n), h - 9, { size: 12, alpha: 0.55 });
    D.line(ctx, wide, 0, wide, h);
    const curve = CURVES[p.v.velocityCurveType] || CURVES.linear;
    ctx.save();
    ctx.translate(wide + 24, 0);
    const span = w - wide - 48;
    D.line(ctx, 0, h * 0.82, span, h * 0.14, D.tone(0.16));
    D.curve(ctx, span, (at) => h * (0.82 - 0.68 * curve(at / span)), D.tone(), 2.5);
    D.text(ctx, 'Touch', 0, h - 9, { size: 12, alpha: 0.55 });
    ctx.restore();
  };
  return <Screen label="Recordings across the keyboard, and the touch curve" draw={draw} />;
}

export function KeymapDeck({ p }) {
  const { locale } = useLocale();
  return (
    <>
      <Group>
        <Dial size="l" label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial label="Start" min={0} max={0.5} unit={U.pct} {...p.bind('sampleStart')} />
      </Group>
      <Envelope p={p} />
      <Group>
        <Stack>
          <Pick label="Touch" options={[{ value: 'linear', label: 'Even' }, { value: 'exponential', label: 'Heavy' }, { value: 'logarithmic', label: 'Light' }, { value: 's-curve', label: 'Middle' }]} {...p.bind('velocityCurveType')} />
          <Switch label="Keep length" on={true} off={false} title={locale === 'tr' ? 'Her nota aynı uzunlukta çalar' : 'Every note lasts equally long'} {...p.bind('timeStretchEnabled')} />
        </Stack>
      </Group>
    </>
  );
}
