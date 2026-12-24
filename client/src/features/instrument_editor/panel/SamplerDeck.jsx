import { fetchSound } from '@/lib/audio/fetchSound';
import React, { useEffect, useMemo, useState } from 'react';
import { D, Dial, Group, Pick, Screen, Stack, Switch, U, clamp } from '@/components/plugins/kit';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { envelopeAt, recordingFor } from './recording';

const pan = { show: (x) => (Math.abs(x) < 0.01 ? 'C' : `${x < 0 ? 'L' : 'R'}${Math.round(Math.abs(x) * 100)}`), read: (t) => (/l/i.test(t) ? -1 : 1) * Math.abs(U.num.read(t)) / 100 };
const semitones = { show: (x) => `${x > 0 ? '+' : ''}${x.toFixed(Math.abs(x % 1) > 0.05 ? 1 : 0)} st`, read: U.semi.read };

/** The audio behind the instrument: the one already playing, else read from its file. */
function useBuffer(instrument, url = instrument.url) {
  const [buffer, setBuffer] = useState(null);
  useEffect(() => {
    const engine = AudioEngineGlobal.get();
    const instance = engine?.instruments?.get(instrument.id);
    const running = instance?.sampleBuffers?.get(url) || instance?.sampleBuffer;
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

function usePeaks(buffer, count = 480, seconds = Infinity) {
  return useMemo(() => {
    if (!buffer) return null;
    const data = buffer.getChannelData(0);
    const size = Math.min(data.length, seconds * buffer.sampleRate) / count;
    const peaks = Array.from({ length: count }, (_, i) => {
      let max = 0;
      for (let j = Math.floor(i * size); j < (i + 1) * size; j++) max = Math.max(max, Math.abs(data[j] || 0));
      return max;
    });
    return { peaks, top: Math.max(1e-4, ...peaks) };
  }, [buffer, count, seconds]);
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

function Envelope({ p, size = 's' }) {
  // Touching a time is asking for the envelope
  const at = (key) => ({ ...p.bind(key), onChange: (x) => p.set({ [key]: x, envelopeEnabled: true }) });
  return (
    <Group label={<Switch label="Envelope" on={true} off={false} {...p.bind('envelopeEnabled')} />}>
      <Dial size={size} label="Attack" min={0} max={2000} unit={U.ms} {...at('attack')} />
      <Dial size={size} label="Decay" min={0} max={3000} unit={U.ms} {...at('decay')} />
      <Dial size={size} label="Sustain" min={0} max={100} unit={U.pct100} {...at('sustain')} />
      <Dial size={size} label="Release" min={5} max={4000} curve="log" unit={U.ms} {...at('release')} />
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

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

/** The recording behind the last key you played, in the shape the dials give it. */
export function KeymapScreen({ p, instrument, played }) {
  const note = played?.note ?? 60;
  const recording = useMemo(() => recordingFor(instrument.multiSamples, note, played?.velocity), [instrument.multiSamples, note, played?.velocity]);
  const buffer = useBuffer(instrument, recording?.url);
  // A piano rings for a quarter of a minute; the part that matters is at the front
  const length = buffer?.duration || 1;
  const seconds = Math.min(length, Math.max(4, Math.ceil(p.v.sampleStart * length) + 1));
  const { peaks, top } = usePeaks(buffer, 480, seconds) || {};
  const from = (p.v.sampleStart * length) / seconds;
  const rate = 2 ** ((note + (p.v.pitch || 0) - (recording?.midiNote ?? note)) / 12);

  const draw = (ctx, w, h, now) => {
    const mid = h * 0.47;
    D.line(ctx, 0, mid, w, mid);
    if (!peaks) return;
    const x = (at) => w * place(at);
    const off = played?.off ? (played.off - played.on) / 1000 : Infinity;
    const step = (w * (1 - 2 * EDGE)) / peaks.length;
    peaks.forEach((peak, i) => {
      const at = i / peaks.length;
      const size = Math.sqrt(peak / top) * h * 0.38; // closer to how loud it seems
      const heard = size * envelopeAt(p.v, ((at - from) * seconds) / rate, off);
      ctx.fillStyle = D.tone(0.2);
      ctx.fillRect(x(at), mid - Math.max(0.5, size), Math.max(1, step - 0.8), Math.max(1, size * 2));
      if (heard < 0.5) return;
      ctx.fillStyle = D.tone(0.9);
      ctx.fillRect(x(at), mid - heard, Math.max(1, step - 0.8), heard * 2);
    });
    for (let s = 1; s < seconds; s++) D.text(ctx, `${s} s`, x(s / seconds), h - 10, { size: 12, align: 'center' });
    D.text(ctx, noteName(note), x(0) + 8, h - 10, { size: 12, alpha: 0.9 });

    // Where the note is now
    const gone = played ? (now - played.on) / 1000 : Infinity;
    if (gone < 0 || envelopeAt(p.v, gone, off) <= 0) return;
    let at = from + (gone * rate) / seconds;
    const loop = recording.sustainLoop;
    if (loop && at > loop.end / seconds) at = (loop.start + ((at * seconds - loop.start) % (loop.end - loop.start))) / seconds;
    if (at < 1) D.line(ctx, x(at), 0, x(at), h - 28, D.tone(0.7), 1);
  };
  const handles = [
    { id: 'from', shape: 'line', axis: 'x', label: 'Start', text: U.ms.show(from * seconds * 1000), x: place(from), y: 0.5, onDrag: ({ x }) => p.set('sampleStart', clamp((read(x) * seconds) / length, 0, 0.5)), onReset: () => p.set('sampleStart', 0) },
  ];
  return <Screen label="The recording behind the last note, with the part that plays" draw={draw} handles={handles} />;
}

export function KeymapDeck({ p }) {
  return (
    <>
      <Group>
        <Dial size="l" label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial label="Pitch" min={-24} max={24} step={1} unit={semitones} {...p.bind('pitch')} />
        <Dial label="Tone" min={200} max={20000} curve="log" unit={U.hz} {...p.bind('filterCutoff')} />
      </Group>
      <Envelope p={p} size="m" />
    </>
  );
}
